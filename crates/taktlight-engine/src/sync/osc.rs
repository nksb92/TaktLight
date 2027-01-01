use std::net::{Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

pub const DEFAULT_OSC_LISTEN_PORT: u16 = 9000;
pub const DEFAULT_OSC_FEEDBACK_PORT: u16 = 9001;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct OscConfig {
    pub enabled: bool,
    pub listen_port: u16,
    pub feedback_enabled: bool,
    pub feedback_host: String,
    pub feedback_port: u16,
}

impl Default for OscConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            listen_port: DEFAULT_OSC_LISTEN_PORT,
            feedback_enabled: false,
            feedback_host: "127.0.0.1".to_string(),
            feedback_port: DEFAULT_OSC_FEEDBACK_PORT,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct OscStatus {
    pub enabled: bool,
    pub running: bool,
    pub listen_port: u16,
    pub feedback_enabled: bool,
    pub feedback_target: String,
    #[ts(type = "number")]
    pub rx_packets: u64,
    #[ts(type = "number")]
    pub tx_packets: u64,
    pub last_message: Option<String>,
    pub last_error: Option<String>,
}

impl Default for OscStatus {
    fn default() -> Self {
        Self {
            enabled: false,
            running: false,
            listen_port: DEFAULT_OSC_LISTEN_PORT,
            feedback_enabled: false,
            feedback_target: format!("127.0.0.1:{DEFAULT_OSC_FEEDBACK_PORT}"),
            rx_packets: 0,
            tx_packets: 0,
            last_message: None,
            last_error: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum OscArg {
    Int(i32),
    Float(f32),
    Str(String),
    Bool(bool),
}

impl OscArg {
    pub fn as_f32(&self) -> Option<f32> {
        match self {
            Self::Float(v) => Some(*v),
            Self::Int(v) => Some(*v as f32),
            Self::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
            Self::Str(s) => s.trim().parse::<f32>().ok(),
        }
    }

    pub fn as_bool(&self) -> bool {
        match self {
            Self::Bool(b) => *b,
            Self::Int(v) => *v != 0,
            Self::Float(v) => *v > 0.5,
            Self::Str(s) => matches!(s.trim().to_ascii_lowercase().as_str(), "1" | "true" | "on"),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct OscMessage {
    pub address: String,
    pub args: Vec<OscArg>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum OscAction {
    GrandMaster(f32),
    Blackout(bool),
    TapTempo,
    SetBpm(f32),
    AutoPilot(bool),
    FlashStrobe(bool),
    TriggerScene {
        scene_id: String,
    },
    ReleaseScene {
        scene_id: String,
    },
    SetLiveFader {
        fader_id: String,
        level: f32,
    },
    CueGo,
    CueBack,
    CueStop,
    SetLiveColorVar {
        slot: String,
        hex: String,
    },
    SetColorMixOverride {
        group_id: String,
        hex: Option<String>,
    },
}

fn pad4(len: usize) -> usize {
    (len + 4) & !3
}

fn write_osc_string(buf: &mut Vec<u8>, s: &str) {
    buf.extend_from_slice(s.as_bytes());
    buf.push(0);
    while buf.len() % 4 != 0 {
        buf.push(0);
    }
}

fn read_osc_string(bytes: &[u8], offset: &mut usize) -> Option<String> {
    if *offset >= bytes.len() {
        return None;
    }
    let slice = &bytes[*offset..];
    let nul_pos = slice.iter().position(|&b| b == 0)?;
    let s = String::from_utf8_lossy(&slice[..nul_pos]).into_owned();
    *offset += pad4(nul_pos);
    Some(s)
}

/// Encodes a single OSC 1.0 message packet.
pub fn encode_osc_message(msg: &OscMessage) -> Vec<u8> {
    let mut out = Vec::with_capacity(64);
    write_osc_string(&mut out, &msg.address);

    let mut tags = String::with_capacity(msg.args.len() + 1);
    tags.push(',');
    for arg in &msg.args {
        match arg {
            OscArg::Int(_) => tags.push('i'),
            OscArg::Float(_) => tags.push('f'),
            OscArg::Str(_) => tags.push('s'),
            OscArg::Bool(true) => tags.push('T'),
            OscArg::Bool(false) => tags.push('F'),
        }
    }
    write_osc_string(&mut out, &tags);

    for arg in &msg.args {
        match arg {
            OscArg::Int(v) => out.extend_from_slice(&v.to_be_bytes()),
            OscArg::Float(v) => out.extend_from_slice(&v.to_be_bytes()),
            OscArg::Str(s) => write_osc_string(&mut out, s),
            OscArg::Bool(_) => {}
        }
    }
    out
}

/// Decodes an OSC 1.0 message or `#bundle` packet into one or more `OscMessage`s.
pub fn decode_osc_packet(bytes: &[u8]) -> Vec<OscMessage> {
    if bytes.starts_with(b"#bundle\0") {
        let mut out = Vec::new();
        let mut offset = 16; // 8-byte "#bundle\0" + 8-byte NTP timetag
        while offset + 4 <= bytes.len() {
            let elem_len = u32::from_be_bytes([
                bytes[offset],
                bytes[offset + 1],
                bytes[offset + 2],
                bytes[offset + 3],
            ]) as usize;
            offset += 4;
            if elem_len == 0 || offset + elem_len > bytes.len() {
                break;
            }
            out.extend(decode_osc_packet(&bytes[offset..offset + elem_len]));
            offset += elem_len;
        }
        return out;
    }

    let mut offset = 0;
    let Some(address) = read_osc_string(bytes, &mut offset) else {
        return Vec::new();
    };
    if !address.starts_with('/') {
        return Vec::new();
    }
    let Some(tags) = read_osc_string(bytes, &mut offset) else {
        return vec![OscMessage {
            address,
            args: Vec::new(),
        }];
    };
    let mut args = Vec::new();
    for ch in tags.chars().skip(1) {
        match ch {
            'i' => {
                if offset + 4 > bytes.len() {
                    break;
                }
                let v = i32::from_be_bytes([
                    bytes[offset],
                    bytes[offset + 1],
                    bytes[offset + 2],
                    bytes[offset + 3],
                ]);
                offset += 4;
                args.push(OscArg::Int(v));
            }
            'f' => {
                if offset + 4 > bytes.len() {
                    break;
                }
                let v = f32::from_be_bytes([
                    bytes[offset],
                    bytes[offset + 1],
                    bytes[offset + 2],
                    bytes[offset + 3],
                ]);
                offset += 4;
                args.push(OscArg::Float(v));
            }
            's' => {
                if let Some(s) = read_osc_string(bytes, &mut offset) {
                    args.push(OscArg::Str(s));
                } else {
                    break;
                }
            }
            'T' => args.push(OscArg::Bool(true)),
            'F' => args.push(OscArg::Bool(false)),
            _ => {}
        }
    }

    vec![OscMessage { address, args }]
}

/// Maps a canonical `/taktlight/...` OSC message to a strongly typed runtime action.
pub fn parse_osc_action(msg: &OscMessage) -> Option<OscAction> {
    let addr = msg.address.trim_end_matches('/');
    match addr {
        "/taktlight/gm" => {
            let v = msg.args.first()?.as_f32()?.clamp(0.0, 1.0);
            Some(OscAction::GrandMaster(v))
        }
        "/taktlight/blackout" => {
            let on = msg.args.first().map(OscArg::as_bool).unwrap_or(true);
            Some(OscAction::Blackout(on))
        }
        "/taktlight/tap" => {
            let fire = msg.args.first().map(OscArg::as_bool).unwrap_or(true);
            if fire {
                Some(OscAction::TapTempo)
            } else {
                None
            }
        }
        "/taktlight/bpm" => {
            let bpm = msg.args.first()?.as_f32()?.clamp(20.0, 300.0);
            Some(OscAction::SetBpm(bpm))
        }
        "/taktlight/autopilot" => {
            let on = msg.args.first().map(OscArg::as_bool).unwrap_or(true);
            Some(OscAction::AutoPilot(on))
        }
        "/taktlight/flash" => {
            let on = msg.args.first().map(OscArg::as_bool).unwrap_or(true);
            Some(OscAction::FlashStrobe(on))
        }
        "/taktlight/cue/go" => {
            let fire = msg.args.first().map(OscArg::as_bool).unwrap_or(true);
            if fire {
                Some(OscAction::CueGo)
            } else {
                None
            }
        }
        "/taktlight/cue/back" => {
            let fire = msg.args.first().map(OscArg::as_bool).unwrap_or(true);
            if fire {
                Some(OscAction::CueBack)
            } else {
                None
            }
        }
        "/taktlight/cue/stop" => {
            let fire = msg.args.first().map(OscArg::as_bool).unwrap_or(true);
            if fire {
                Some(OscAction::CueStop)
            } else {
                None
            }
        }
        "/taktlight/colormix/main" => {
            if let Some(OscArg::Str(hex)) = msg.args.first() {
                Some(OscAction::SetLiveColorVar {
                    slot: "main".to_string(),
                    hex: hex.clone(),
                })
            } else {
                None
            }
        }
        "/taktlight/colormix/accent" => {
            if let Some(OscArg::Str(hex)) = msg.args.first() {
                Some(OscAction::SetLiveColorVar {
                    slot: "accent".to_string(),
                    hex: hex.clone(),
                })
            } else {
                None
            }
        }
        _ => {
            if let Some(scene_id) = addr.strip_prefix("/taktlight/scene/") {
                if scene_id.is_empty() {
                    return None;
                }
                let trigger = msg.args.first().map(OscArg::as_bool).unwrap_or(true);
                return Some(if trigger {
                    OscAction::TriggerScene {
                        scene_id: scene_id.to_string(),
                    }
                } else {
                    OscAction::ReleaseScene {
                        scene_id: scene_id.to_string(),
                    }
                });
            }
            if let Some(fader_id) = addr.strip_prefix("/taktlight/fader/") {
                if fader_id.is_empty() {
                    return None;
                }
                let lvl = msg.args.first()?.as_f32()?.clamp(0.0, 1.0);
                return Some(OscAction::SetLiveFader {
                    fader_id: fader_id.to_string(),
                    level: lvl,
                });
            }
            if let Some(group_id) = addr.strip_prefix("/taktlight/colormix/group/") {
                if group_id.is_empty() {
                    return None;
                }
                let hex = match msg.args.first() {
                    Some(OscArg::Str(s)) if !s.trim().is_empty() => Some(s.trim().to_string()),
                    _ => None,
                };
                return Some(OscAction::SetColorMixOverride {
                    group_id: group_id.to_string(),
                    hex,
                });
            }
            None
        }
    }
}

pub type OscActionCallback = Arc<dyn Fn(OscAction) + Send + Sync>;

/// Non-blocking UDP OSC In/Out bridge running on its own background thread
/// (`taktlight-osc`) so external OSC traffic never blocks the 44 Hz DMX engine.
pub struct OscBridge {
    config: OscConfig,
    stop_flag: Arc<AtomicBool>,
    rx_packets: Arc<AtomicU64>,
    tx_packets: Arc<AtomicU64>,
    last_message: Arc<Mutex<Option<String>>>,
    last_error: Arc<Mutex<Option<String>>>,
    tx_socket: Option<UdpSocket>,
    bound_port: u16,
    worker: Option<JoinHandle<()>>,
}

impl Default for OscBridge {
    fn default() -> Self {
        Self::new()
    }
}

impl OscBridge {
    pub fn new() -> Self {
        Self {
            config: OscConfig::default(),
            stop_flag: Arc::new(AtomicBool::new(false)),
            rx_packets: Arc::new(AtomicU64::new(0)),
            tx_packets: Arc::new(AtomicU64::new(0)),
            last_message: Arc::new(Mutex::new(None)),
            last_error: Arc::new(Mutex::new(None)),
            tx_socket: None,
            bound_port: DEFAULT_OSC_LISTEN_PORT,
            worker: None,
        }
    }

    pub fn config(&self) -> OscConfig {
        self.config.clone()
    }

    pub fn status(&self) -> OscStatus {
        OscStatus {
            enabled: self.config.enabled,
            running: self.worker.is_some(),
            listen_port: if self.worker.is_some() {
                self.bound_port
            } else {
                self.config.listen_port
            },
            feedback_enabled: self.config.feedback_enabled,
            feedback_target: format!(
                "{}:{}",
                self.config.feedback_host, self.config.feedback_port
            ),
            rx_packets: self.rx_packets.load(Ordering::Acquire),
            tx_packets: self.tx_packets.load(Ordering::Acquire),
            last_message: self.last_message.lock().clone(),
            last_error: self.last_error.lock().clone(),
        }
    }

    pub fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::Release);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
        self.tx_socket = None;
    }

    pub fn configure(
        &mut self,
        next_cfg: OscConfig,
        on_action: OscActionCallback,
    ) -> Result<OscStatus, String> {
        if next_cfg.listen_port != 0 && next_cfg.listen_port < 1024 {
            let err = format!(
                "Invalid OSC listen port {}: choose 1024..=65535 (or 0 for ephemeral).",
                next_cfg.listen_port
            );
            *self.last_error.lock() = Some(err.clone());
            return Err(err);
        }

        self.stop();
        self.config = next_cfg.clone();
        *self.last_error.lock() = None;

        if !next_cfg.enabled {
            return Ok(self.status());
        }

        let bind_addr = SocketAddr::from((Ipv4Addr::UNSPECIFIED, next_cfg.listen_port));
        let rx_sock = UdpSocket::bind(bind_addr).map_err(|e| {
            let msg = format!("Failed to bind OSC UDP listener on {bind_addr}: {e}");
            *self.last_error.lock() = Some(msg.clone());
            self.config.enabled = false;
            msg
        })?;
        let _ = rx_sock.set_read_timeout(Some(Duration::from_millis(50)));
        self.bound_port = rx_sock
            .local_addr()
            .map(|a| a.port())
            .unwrap_or(next_cfg.listen_port);

        if next_cfg.feedback_enabled {
            self.tx_socket = UdpSocket::bind(SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0))).ok();
        }

        let stop_flag = Arc::new(AtomicBool::new(false));
        self.stop_flag = Arc::clone(&stop_flag);
        let rx_packets = Arc::clone(&self.rx_packets);
        let last_message = Arc::clone(&self.last_message);

        let worker = std::thread::Builder::new()
            .name(format!("taktlight-osc-{}", self.bound_port))
            .spawn(move || {
                let mut buf = [0u8; 4096];
                while !stop_flag.load(Ordering::Acquire) {
                    match rx_sock.recv_from(&mut buf) {
                        Ok((len, _peer)) if len > 0 => {
                            let msgs = decode_osc_packet(&buf[..len]);
                            for m in msgs {
                                rx_packets.fetch_add(1, Ordering::AcqRel);
                                *last_message.lock() = Some(m.address.clone());
                                if let Some(action) = parse_osc_action(&m) {
                                    on_action(action);
                                }
                            }
                        }
                        Ok(_) => {}
                        Err(e)
                            if e.kind() == std::io::ErrorKind::WouldBlock
                                || e.kind() == std::io::ErrorKind::TimedOut => {}
                        Err(_) => {
                            std::thread::sleep(Duration::from_millis(20));
                        }
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn OSC thread: {e}"))?;

        self.worker = Some(worker);
        Ok(self.status())
    }

    /// Sends an OSC feedback message to the configured feedback target if enabled.
    pub fn send_feedback(&self, address: &str, args: Vec<OscArg>) {
        if !self.config.enabled || !self.config.feedback_enabled {
            return;
        }
        let Some(ref sock) = self.tx_socket else {
            return;
        };
        let target = format!(
            "{}:{}",
            self.config.feedback_host, self.config.feedback_port
        );
        let payload = encode_osc_message(&OscMessage {
            address: address.to_string(),
            args,
        });
        if sock.send_to(&payload, &target).is_ok() {
            self.tx_packets.fetch_add(1, Ordering::AcqRel);
        }
    }
}

impl Drop for OscBridge {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_and_decodes_osc_messages_and_actions() {
        let msg = OscMessage {
            address: "/taktlight/gm".to_string(),
            args: vec![OscArg::Float(0.75)],
        };
        let wire = encode_osc_message(&msg);
        let decoded = decode_osc_packet(&wire);
        assert_eq!(decoded, vec![msg.clone()]);
        assert_eq!(
            parse_osc_action(&decoded[0]),
            Some(OscAction::GrandMaster(0.75))
        );

        let scene_msg = OscMessage {
            address: "/taktlight/scene/sc_drop".to_string(),
            args: vec![OscArg::Int(1)],
        };
        assert_eq!(
            parse_osc_action(&scene_msg),
            Some(OscAction::TriggerScene {
                scene_id: "sc_drop".to_string()
            })
        );

        let cm_msg = OscMessage {
            address: "/taktlight/colormix/group/grp_back".to_string(),
            args: vec![OscArg::Str("#0088FF".to_string())],
        };
        let cm_wire = encode_osc_message(&cm_msg);
        let cm_dec = decode_osc_packet(&cm_wire);
        assert_eq!(
            parse_osc_action(&cm_dec[0]),
            Some(OscAction::SetColorMixOverride {
                group_id: "grp_back".to_string(),
                hex: Some("#0088FF".to_string())
            })
        );
    }

    #[test]
    fn decodes_osc_bundle_and_receives_and_sends_over_udp_loopback() {
        // Bind feedback receiver on ephemeral port
        let fb_rx = UdpSocket::bind("127.0.0.1:0").unwrap();
        let fb_port = fb_rx.local_addr().unwrap().port();
        fb_rx
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();

        let actions = Arc::new(Mutex::new(Vec::new()));
        let cb_actions = Arc::clone(&actions);
        let mut bridge = OscBridge::new();
        let status = bridge
            .configure(
                OscConfig {
                    enabled: true,
                    listen_port: 0,
                    feedback_enabled: true,
                    feedback_host: "127.0.0.1".to_string(),
                    feedback_port: fb_port,
                },
                Arc::new(move |act| cb_actions.lock().push(act)),
            )
            .unwrap();
        assert!(status.running);
        assert!(status.listen_port > 0);

        // Send a 2-message OSC bundle to the bridge
        let m1 = encode_osc_message(&OscMessage {
            address: "/taktlight/cue/go".to_string(),
            args: vec![OscArg::Int(1)],
        });
        let m2 = encode_osc_message(&OscMessage {
            address: "/taktlight/fader/fad_1".to_string(),
            args: vec![OscArg::Float(0.6)],
        });
        let mut bundle = Vec::new();
        bundle.extend_from_slice(b"#bundle\0");
        bundle.extend_from_slice(&[0u8; 8]);
        bundle.extend_from_slice(&(m1.len() as u32).to_be_bytes());
        bundle.extend_from_slice(&m1);
        bundle.extend_from_slice(&(m2.len() as u32).to_be_bytes());
        bundle.extend_from_slice(&m2);

        let sender = UdpSocket::bind("127.0.0.1:0").unwrap();
        sender
            .send_to(&bundle, format!("127.0.0.1:{}", status.listen_port))
            .unwrap();

        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while actions.lock().len() < 2 && std::time::Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(15));
        }
        assert_eq!(
            *actions.lock(),
            vec![
                OscAction::CueGo,
                OscAction::SetLiveFader {
                    fader_id: "fad_1".to_string(),
                    level: 0.6
                }
            ]
        );

        // Verify OSC feedback transmit
        bridge.send_feedback("/taktlight/blackout", vec![OscArg::Int(1)]);
        let mut buf = [0u8; 256];
        let (n, _) = fb_rx.recv_from(&mut buf).unwrap();
        let fb_msgs = decode_osc_packet(&buf[..n]);
        assert_eq!(fb_msgs.len(), 1);
        assert_eq!(fb_msgs[0].address, "/taktlight/blackout");
        assert_eq!(fb_msgs[0].args, vec![OscArg::Int(1)]);

        bridge.stop();
    }
}
