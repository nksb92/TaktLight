use std::collections::{BTreeMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use socket2::{Domain, Protocol, Socket, Type};

use crate::protocol::artnet::{ARTNET_HEADER, ARTNET_PORT, OPCODE_ARTDMX};
use crate::protocol::nic::enumerate_ipv4_interfaces;
use crate::protocol::sacn::SACN_PORT;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum DmxInputProtocol {
    #[default]
    ArtNet,
    Sacn,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum DmxMergeMode {
    #[default]
    Htp,
    Ltp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct DmxInputUniverseRoute {
    pub universe_id: u16,
    #[serde(default)]
    pub protocol: DmxInputProtocol,
    #[serde(default)]
    pub merge_mode: DmxMergeMode,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_true() -> bool {
    true
}

fn default_threshold() -> u8 {
    128
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DmxInputTriggerTarget {
    Blackout,
    GrandMaster,
    CueGo,
    CueBack,
    Scene { scene_id: String },
    LiveFader { fader_id: String },
    GroupDimmer { group_id: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct DmxInputTriggerRule {
    pub id: String,
    pub universe_id: u16,
    pub channel: u16,
    pub target: DmxInputTriggerTarget,
    #[serde(default = "default_threshold")]
    pub threshold: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct DmxInputConfig {
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub listen_artnet: bool,
    #[serde(default = "default_artnet_port")]
    pub artnet_port: u16,
    #[serde(default = "default_true")]
    pub listen_sacn: bool,
    #[serde(default = "default_sacn_port")]
    pub sacn_port: u16,
    #[serde(default)]
    pub universe_routes: Vec<DmxInputUniverseRoute>,
    #[serde(default)]
    pub triggers: Vec<DmxInputTriggerRule>,
    /// Disabled in production to prevent Art-Net/sACN self-feedback loops; enabled in loopback unit tests.
    #[serde(default)]
    pub allow_loopback_sources: bool,
}

fn default_artnet_port() -> u16 {
    ARTNET_PORT
}

fn default_sacn_port() -> u16 {
    SACN_PORT
}

impl Default for DmxInputConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            listen_artnet: true,
            artnet_port: ARTNET_PORT,
            listen_sacn: true,
            sacn_port: SACN_PORT,
            universe_routes: vec![DmxInputUniverseRoute {
                universe_id: 1,
                protocol: DmxInputProtocol::ArtNet,
                merge_mode: DmxMergeMode::Htp,
                enabled: true,
            }],
            triggers: Vec::new(),
            allow_loopback_sources: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct DmxInputStatus {
    pub enabled: bool,
    pub running: bool,
    pub artnet_listening: bool,
    pub sacn_listening: bool,
    pub artnet_port: u16,
    pub sacn_port: u16,
    #[ts(type = "number")]
    pub rx_packets: u64,
    pub active_universes: Vec<u16>,
    pub last_source_ip: Option<String>,
    pub last_error: Option<String>,
}

impl Default for DmxInputStatus {
    fn default() -> Self {
        Self {
            enabled: false,
            running: false,
            artnet_listening: false,
            sacn_listening: false,
            artnet_port: ARTNET_PORT,
            sacn_port: SACN_PORT,
            rx_packets: 0,
            active_universes: Vec::new(),
            last_source_ip: None,
            last_error: None,
        }
    }
}

/// Snapshot of an incoming external DMX universe merged in Stage 4 of `Engine::evaluate_frame`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DmxInputMergeFrame {
    pub merge_mode: DmxMergeMode,
    pub dmx: Vec<u8>,
}

impl DmxInputMergeFrame {
    pub fn from_slice(merge_mode: DmxMergeMode, dmx: &[u8; 512]) -> Self {
        Self {
            merge_mode,
            dmx: dmx.to_vec(),
        }
    }
}

/// Parses an Art-Net 4 `ArtDmx` (`OpCode 0x5000`) packet into `(1-based universe_id, [u8; 512])`.
pub fn parse_artdmx_packet(pkt: &[u8]) -> Option<(u16, [u8; 512])> {
    if pkt.len() < 18 || &pkt[0..8] != ARTNET_HEADER {
        return None;
    }
    let opcode = u16::from_le_bytes([pkt[8], pkt[9]]);
    if opcode != OPCODE_ARTDMX {
        return None;
    }
    let sub_uni = pkt[14] as u16;
    let net = (pkt[15] & 0x7F) as u16;
    let port_address = (net << 8) | sub_uni;
    let universe_id = port_address.saturating_add(1);
    let data_len = u16::from_be_bytes([pkt[16], pkt[17]]) as usize;
    let avail = (pkt.len() - 18).min(data_len).min(512);
    let mut dmx = [0u8; 512];
    dmx[..avail].copy_from_slice(&pkt[18..18 + avail]);
    Some((universe_id, dmx))
}

/// Parses an ANSI E1.31 sACN Data packet into `(source_cid, universe_id, [u8; 512])`.
/// Ignores non-zero DMX start codes (e.g. RDM/DD) and stream-terminated packets.
pub fn parse_sacn_data_packet(pkt: &[u8]) -> Option<([u8; 16], u16, [u8; 512])> {
    if pkt.len() < 126 {
        return None;
    }
    if &pkt[4..16] != b"ASC-E1.17\0\0\0" {
        return None;
    }
    let root_vec = u32::from_be_bytes([pkt[18], pkt[19], pkt[20], pkt[21]]);
    if root_vec != 0x0000_0004 {
        return None;
    }
    let framing_vec = u32::from_be_bytes([pkt[40], pkt[41], pkt[42], pkt[43]]);
    if framing_vec != 0x0000_0002 {
        return None;
    }
    let options = pkt[112];
    if (options & 0x40) != 0 {
        // Stream Terminated flag
        return None;
    }
    let start_code = pkt[125];
    if start_code != 0x00 {
        return None;
    }
    let mut cid = [0u8; 16];
    cid.copy_from_slice(&pkt[22..38]);
    let universe = u16::from_be_bytes([pkt[113], pkt[114]]);
    if !(1..=63999).contains(&universe) {
        return None;
    }
    let prop_count = u16::from_be_bytes([pkt[123], pkt[124]]) as usize;
    let slot_count = prop_count.saturating_sub(1).min(512).min(pkt.len() - 126);
    let mut dmx = [0u8; 512];
    dmx[..slot_count].copy_from_slice(&pkt[126..126 + slot_count]);
    Some((cid, universe, dmx))
}

#[derive(Debug, Clone, PartialEq)]
pub enum DmxInputEvent {
    UniverseFrame {
        universe_id: u16,
        merge_mode: DmxMergeMode,
        dmx: [u8; 512],
    },
    TriggerFired {
        target: DmxInputTriggerTarget,
        value: u8,
        active: bool,
    },
}

pub type DmxInputCallback = Arc<dyn Fn(DmxInputEvent) + Send + Sync>;

fn bind_reusable_udp(port: u16) -> Result<UdpSocket, String> {
    let sock = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))
        .map_err(|e| format!("Failed to create UDP socket: {e}"))?;
    let _ = sock.set_reuse_address(true);
    let addr = SocketAddr::from((Ipv4Addr::UNSPECIFIED, port));
    sock.bind(&addr.into())
        .map_err(|e| format!("Failed to bind UDP port {port}: {e}"))?;
    let std_sock: UdpSocket = sock.into();
    let _ = std_sock.set_read_timeout(Some(Duration::from_millis(40)));
    Ok(std_sock)
}

/// Non-blocking Art-Net + sACN DMX Input listener running on dedicated background
/// thread(s) with automatic loop-prevention so external fader wings / consoles can
/// merge HTP/LTP or drive triggers without blocking `taktlight-44hz`.
pub struct DmxInputManager {
    config: DmxInputConfig,
    local_sacn_cid: [u8; 16],
    stop_flag: Arc<AtomicBool>,
    rx_packets: Arc<AtomicU64>,
    active_universes: Arc<Mutex<BTreeMap<u16, u64>>>,
    last_source_ip: Arc<Mutex<Option<String>>>,
    last_error: Arc<Mutex<Option<String>>>,
    bound_artnet_port: u16,
    bound_sacn_port: u16,
    artnet_listening: bool,
    sacn_listening: bool,
    workers: Vec<JoinHandle<()>>,
}

impl DmxInputManager {
    pub fn new(local_sacn_cid: [u8; 16]) -> Self {
        Self {
            config: DmxInputConfig::default(),
            local_sacn_cid,
            stop_flag: Arc::new(AtomicBool::new(false)),
            rx_packets: Arc::new(AtomicU64::new(0)),
            active_universes: Arc::new(Mutex::new(BTreeMap::new())),
            last_source_ip: Arc::new(Mutex::new(None)),
            last_error: Arc::new(Mutex::new(None)),
            bound_artnet_port: ARTNET_PORT,
            bound_sacn_port: SACN_PORT,
            artnet_listening: false,
            sacn_listening: false,
            workers: Vec::new(),
        }
    }

    pub fn config(&self) -> DmxInputConfig {
        self.config.clone()
    }

    pub fn status(&self) -> DmxInputStatus {
        DmxInputStatus {
            enabled: self.config.enabled,
            running: !self.workers.is_empty(),
            artnet_listening: self.artnet_listening,
            sacn_listening: self.sacn_listening,
            artnet_port: if self.artnet_listening {
                self.bound_artnet_port
            } else {
                self.config.artnet_port
            },
            sacn_port: if self.sacn_listening {
                self.bound_sacn_port
            } else {
                self.config.sacn_port
            },
            rx_packets: self.rx_packets.load(Ordering::Acquire),
            active_universes: self.active_universes.lock().keys().copied().collect(),
            last_source_ip: self.last_source_ip.lock().clone(),
            last_error: self.last_error.lock().clone(),
        }
    }

    pub fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::Release);
        for h in self.workers.drain(..) {
            let _ = h.join();
        }
        self.artnet_listening = false;
        self.sacn_listening = false;
        self.active_universes.lock().clear();
    }

    pub fn configure(
        &mut self,
        next_cfg: DmxInputConfig,
        on_event: DmxInputCallback,
    ) -> Result<DmxInputStatus, String> {
        self.stop();
        self.config = next_cfg.clone();
        *self.last_error.lock() = None;

        if !next_cfg.enabled {
            return Ok(self.status());
        }

        let local_ips: HashSet<Ipv4Addr> = enumerate_ipv4_interfaces()
            .into_iter()
            .map(|i| i.ipv4)
            .chain(std::iter::once(Ipv4Addr::LOCALHOST))
            .collect();
        let stop_flag = Arc::new(AtomicBool::new(false));
        self.stop_flag = Arc::clone(&stop_flag);

        let mut errors = Vec::new();
        let prev_trigger_values: Arc<Mutex<BTreeMap<String, u8>>> =
            Arc::new(Mutex::new(BTreeMap::new()));

        if next_cfg.listen_artnet {
            match bind_reusable_udp(next_cfg.artnet_port) {
                Ok(sock) => {
                    self.bound_artnet_port = sock
                        .local_addr()
                        .map(|a| a.port())
                        .unwrap_or(next_cfg.artnet_port);
                    self.artnet_listening = true;
                    let cfg_c = next_cfg.clone();
                    let stop_c = Arc::clone(&stop_flag);
                    let rx_c = Arc::clone(&self.rx_packets);
                    let uni_c = Arc::clone(&self.active_universes);
                    let ip_c = Arc::clone(&self.last_source_ip);
                    let trig_c = Arc::clone(&prev_trigger_values);
                    let local_ips_c = local_ips.clone();
                    let cb_c = Arc::clone(&on_event);
                    if let Ok(h) = std::thread::Builder::new()
                        .name("taktlight-dmxin-artnet".to_string())
                        .spawn(move || {
                            let mut buf = [0u8; 1024];
                            while !stop_c.load(Ordering::Acquire) {
                                match sock.recv_from(&mut buf) {
                                    Ok((len, peer)) if len >= 18 => {
                                        if !cfg_c.allow_loopback_sources {
                                            if let IpAddr::V4(v4) = peer.ip() {
                                                if local_ips_c.contains(&v4) {
                                                    continue;
                                                }
                                            }
                                        }
                                        if let Some((uni, dmx)) = parse_artdmx_packet(&buf[..len]) {
                                            handle_incoming_dmx(
                                                DmxInputProtocol::ArtNet,
                                                uni,
                                                dmx,
                                                peer.ip(),
                                                &cfg_c,
                                                &rx_c,
                                                &uni_c,
                                                &ip_c,
                                                &trig_c,
                                                &cb_c,
                                            );
                                        }
                                    }
                                    Ok(_) => {}
                                    Err(e)
                                        if e.kind() == std::io::ErrorKind::WouldBlock
                                            || e.kind() == std::io::ErrorKind::TimedOut => {}
                                    Err(_) => std::thread::sleep(Duration::from_millis(20)),
                                }
                            }
                        })
                    {
                        self.workers.push(h);
                    }
                }
                Err(e) => errors.push(format!("Art-Net In: {e}")),
            }
        }

        if next_cfg.listen_sacn {
            match bind_reusable_udp(next_cfg.sacn_port) {
                Ok(sock) => {
                    self.bound_sacn_port = sock
                        .local_addr()
                        .map(|a| a.port())
                        .unwrap_or(next_cfg.sacn_port);
                    self.sacn_listening = true;
                    let cfg_c = next_cfg.clone();
                    let stop_c = Arc::clone(&stop_flag);
                    let rx_c = Arc::clone(&self.rx_packets);
                    let uni_c = Arc::clone(&self.active_universes);
                    let ip_c = Arc::clone(&self.last_source_ip);
                    let trig_c = Arc::clone(&prev_trigger_values);
                    let local_cid = self.local_sacn_cid;
                    let cb_c = Arc::clone(&on_event);
                    if let Ok(h) = std::thread::Builder::new()
                        .name("taktlight-dmxin-sacn".to_string())
                        .spawn(move || {
                            let mut buf = [0u8; 1024];
                            while !stop_c.load(Ordering::Acquire) {
                                match sock.recv_from(&mut buf) {
                                    Ok((len, peer)) if len >= 126 => {
                                        if let Some((cid, uni, dmx)) =
                                            parse_sacn_data_packet(&buf[..len])
                                        {
                                            // Always ignore our own sACN CID to prevent feedback loops
                                            if !cfg_c.allow_loopback_sources && cid == local_cid {
                                                continue;
                                            }
                                            handle_incoming_dmx(
                                                DmxInputProtocol::Sacn,
                                                uni,
                                                dmx,
                                                peer.ip(),
                                                &cfg_c,
                                                &rx_c,
                                                &uni_c,
                                                &ip_c,
                                                &trig_c,
                                                &cb_c,
                                            );
                                        }
                                    }
                                    Ok(_) => {}
                                    Err(e)
                                        if e.kind() == std::io::ErrorKind::WouldBlock
                                            || e.kind() == std::io::ErrorKind::TimedOut => {}
                                    Err(_) => std::thread::sleep(Duration::from_millis(20)),
                                }
                            }
                        })
                    {
                        self.workers.push(h);
                    }
                }
                Err(e) => errors.push(format!("sACN In: {e}")),
            }
        }

        if !errors.is_empty() {
            let joined = errors.join(" | ");
            *self.last_error.lock() = Some(joined.clone());
            if self.workers.is_empty() {
                self.config.enabled = false;
                return Err(joined);
            }
        }

        Ok(self.status())
    }
}

impl Drop for DmxInputManager {
    fn drop(&mut self) {
        self.stop();
    }
}

#[allow(clippy::too_many_arguments)]
fn handle_incoming_dmx(
    protocol: DmxInputProtocol,
    universe_id: u16,
    dmx: [u8; 512],
    peer_ip: IpAddr,
    cfg: &DmxInputConfig,
    rx_packets: &AtomicU64,
    active_universes: &Mutex<BTreeMap<u16, u64>>,
    last_source_ip: &Mutex<Option<String>>,
    prev_triggers: &Mutex<BTreeMap<String, u8>>,
    on_event: &DmxInputCallback,
) {
    let seq = rx_packets.fetch_add(1, Ordering::AcqRel) + 1;
    active_universes.lock().insert(universe_id, seq);
    *last_source_ip.lock() = Some(peer_ip.to_string());

    if let Some(route) = cfg
        .universe_routes
        .iter()
        .find(|r| r.enabled && r.universe_id == universe_id && r.protocol == protocol)
    {
        on_event(DmxInputEvent::UniverseFrame {
            universe_id,
            merge_mode: route.merge_mode,
            dmx,
        });
    }

    let mut prev_map = prev_triggers.lock();
    for rule in &cfg.triggers {
        if rule.universe_id != universe_id || !(1..=512).contains(&rule.channel) {
            continue;
        }
        let val = dmx[(rule.channel - 1) as usize];
        let prev = prev_map.get(&rule.id).copied();
        if prev == Some(val) {
            continue;
        }
        prev_map.insert(rule.id.clone(), val);

        let is_continuous = matches!(
            rule.target,
            DmxInputTriggerTarget::GrandMaster
                | DmxInputTriggerTarget::LiveFader { .. }
                | DmxInputTriggerTarget::GroupDimmer { .. }
        );
        if is_continuous {
            on_event(DmxInputEvent::TriggerFired {
                target: rule.target.clone(),
                value: val,
                active: val > 0,
            });
        } else {
            let was_active = prev.unwrap_or(0) >= rule.threshold;
            let now_active = val >= rule.threshold;
            if now_active != was_active {
                on_event(DmxInputEvent::TriggerFired {
                    target: rule.target.clone(),
                    value: val,
                    active: now_active,
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::artnet::build_artdmx_packet;
    use crate::protocol::sacn::build_sacn_data_packet;

    #[test]
    fn parses_artdmx_and_sacn_packets_and_rejects_terminated_sacn() {
        let mut dmx = [0u8; 512];
        dmx[0] = 200;
        dmx[10] = 77;
        let art = build_artdmx_packet(1, 0, 0, 0, 0, &dmx);
        let (u, parsed) = parse_artdmx_packet(&art).unwrap();
        assert_eq!(u, 1);
        assert_eq!(parsed[0], 200);
        assert_eq!(parsed[10], 77);

        let cid = [0x42u8; 16];
        let sacn = build_sacn_data_packet(&cid, "TestWing", 100, 1, 0, 2, &dmx).unwrap();
        let (pcid, su, sdmx) = parse_sacn_data_packet(&sacn).unwrap();
        assert_eq!(pcid, cid);
        assert_eq!(su, 2);
        assert_eq!(sdmx[0], 200);

        let term = build_sacn_data_packet(&cid, "TestWing", 100, 2, 0x40, 2, &dmx).unwrap();
        assert!(parse_sacn_data_packet(&term).is_none());
    }

    #[test]
    fn receives_artnet_and_sacn_loopback_and_fires_merge_and_triggers() {
        let events = Arc::new(Mutex::new(Vec::new()));
        let cb_events = Arc::clone(&events);
        let mut mgr = DmxInputManager::new([0x11u8; 16]);
        let st = mgr
            .configure(
                DmxInputConfig {
                    enabled: true,
                    listen_artnet: true,
                    artnet_port: 0,
                    listen_sacn: true,
                    sacn_port: 0,
                    universe_routes: vec![
                        DmxInputUniverseRoute {
                            universe_id: 1,
                            protocol: DmxInputProtocol::ArtNet,
                            merge_mode: DmxMergeMode::Htp,
                            enabled: true,
                        },
                        DmxInputUniverseRoute {
                            universe_id: 2,
                            protocol: DmxInputProtocol::Sacn,
                            merge_mode: DmxMergeMode::Ltp,
                            enabled: true,
                        },
                    ],
                    triggers: vec![DmxInputTriggerRule {
                        id: "t_gm".to_string(),
                        universe_id: 1,
                        channel: 1,
                        target: DmxInputTriggerTarget::GrandMaster,
                        threshold: 128,
                    }],
                    allow_loopback_sources: true,
                },
                Arc::new(move |ev| cb_events.lock().push(ev)),
            )
            .unwrap();
        assert!(st.running);
        assert!(st.artnet_listening);
        assert!(st.sacn_listening);

        let sender = UdpSocket::bind("127.0.0.1:0").unwrap();
        let mut dmx1 = [0u8; 512];
        dmx1[0] = 180;
        let art = build_artdmx_packet(1, 0, 0, 0, 0, &dmx1);
        sender
            .send_to(&art, format!("127.0.0.1:{}", st.artnet_port))
            .unwrap();

        let mut dmx2 = [0u8; 512];
        dmx2[5] = 244;
        let sacn = build_sacn_data_packet(&[0x22u8; 16], "ExtWing", 100, 1, 0, 2, &dmx2).unwrap();
        sender
            .send_to(&sacn, format!("127.0.0.1:{}", st.sacn_port))
            .unwrap();

        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while events.lock().len() < 3 && std::time::Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(15));
        }

        mgr.stop();
        let evs = events.lock().clone();
        assert!(evs.iter().any(|e| matches!(
            e,
            DmxInputEvent::UniverseFrame {
                universe_id: 1,
                merge_mode: DmxMergeMode::Htp,
                dmx
            } if dmx[0] == 180
        )));
        assert!(evs.iter().any(|e| matches!(
            e,
            DmxInputEvent::TriggerFired {
                target: DmxInputTriggerTarget::GrandMaster,
                value: 180,
                active: true
            }
        )));
        assert!(evs.iter().any(|e| matches!(
            e,
            DmxInputEvent::UniverseFrame {
                universe_id: 2,
                merge_mode: DmxMergeMode::Ltp,
                dmx
            } if dmx[5] == 244
        )));
    }

    #[test]
    fn evaluator_merges_external_dmx_htp_and_ltp_below_blackout_and_park() {
        use crate::engine::evaluator::{ClockInput, Engine, QuantizerState};
        use crate::state::plan::{ArtNetOutputMode, ProtocolKind, RenderPlan, UniverseConfig};
        use crate::state::runtime::RuntimeControl;

        let mut plan = RenderPlan::default();
        plan.universes = vec![UniverseConfig::new(
            1,
            ProtocolKind::ArtNet {
                mode: ArtNetOutputMode::Broadcast,
                net: 0,
                subnet: 0,
                uni: 0,
            },
        )];
        let mut base = [0u8; 512];
        base[0] = 100;
        base[1] = 200;
        plan.base_dmx = vec![base];

        let mut ext = [0u8; 512];
        ext[0] = 150;
        ext[1] = 50;

        // HTP merge: ch1 = max(100, 150)=150, ch2 = max(200, 50)=200
        let mut rt = RuntimeControl::default();
        rt.dmx_input_frames
            .insert(1, DmxInputMergeFrame::from_slice(DmxMergeMode::Htp, &ext));
        let mut qs = QuantizerState::default();
        let clock = ClockInput {
            t_sec: 1.0,
            frame_index: 44,
        };
        let f_htp = Engine::evaluate_frame(&plan, &clock, &rt, &mut qs);
        assert_eq!(f_htp.universes[0].dmx[0], 150);
        assert_eq!(f_htp.universes[0].dmx[1], 200);

        // LTP merge: external overwrites ch1=150, ch2=50
        rt.dmx_input_frames
            .insert(1, DmxInputMergeFrame::from_slice(DmxMergeMode::Ltp, &ext));
        let f_ltp = Engine::evaluate_frame(&plan, &clock, &rt, &mut qs);
        assert_eq!(f_ltp.universes[0].dmx[0], 150);
        assert_eq!(f_ltp.universes[0].dmx[1], 50);

        // Blackout zeroes merged external output, while Channel Park stays strictly above
        rt.blackout = true;
        rt.parked_channels.insert((1, 2), 233);
        let f_bo = Engine::evaluate_frame(&plan, &clock, &rt, &mut qs);
        assert_eq!(f_bo.universes[0].dmx[0], 0);
        assert_eq!(f_bo.universes[0].dmx[1], 233);
    }
}
