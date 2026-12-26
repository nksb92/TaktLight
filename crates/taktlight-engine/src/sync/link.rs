use std::collections::HashMap;
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use arc_swap::ArcSwap;
use serde::{Deserialize, Serialize};
use socket2::{Domain, Protocol, Socket, Type};

/// Standard Ableton Link discovery multicast group ("LNK" = 76, 78, 75) and port.
pub const ABLETON_LINK_MULTICAST_IP: Ipv4Addr = Ipv4Addr::new(224, 76, 78, 75);
pub const ABLETON_LINK_PORT: u16 = 20808;
pub const LINK_HEADER: &[u8; 8] = b"_asdp_v1";
const MSG_ALIVE: u8 = 1;
const MSG_RESPONSE: u8 = 2;
const MSG_BYEBYE: u8 = 3;
const PAYLOAD_TAG_TIMELINE: &[u8; 4] = b"tmln";
const PEER_TIMEOUT_SEC: f64 = 5.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LinkTimelinePayload {
    pub bpm: f64,
    pub beat_origin: f64,
    pub time_origin_us: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LinkBeaconPacket {
    pub msg_type: u8,
    pub ttl_sec: u8,
    pub ident: [u8; 8],
    pub timeline: Option<LinkTimelinePayload>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AbletonLinkState {
    pub enabled: bool,
    pub peer_count: usize,
    pub bpm: f32,
    pub quantum: f64,
    pub beat_phase: f64,
    pub last_error: Option<String>,
}

impl Default for AbletonLinkState {
    fn default() -> Self {
        Self {
            enabled: false,
            peer_count: 0,
            bpm: 120.0,
            quantum: 4.0,
            beat_phase: 0.0,
            last_error: None,
        }
    }
}

/// Encodes a Link-compatible `_asdp_v1` UDP beacon containing an optional `tmln` timeline payload.
pub fn encode_link_beacon(packet: &LinkBeaconPacket) -> Vec<u8> {
    let mut out = Vec::with_capacity(64);
    out.extend_from_slice(LINK_HEADER);
    out.push(packet.msg_type);
    out.push(packet.ttl_sec);
    out.extend_from_slice(&0u16.to_be_bytes()); // group id
    out.extend_from_slice(&packet.ident);

    if let Some(ref tl) = packet.timeline {
        let tempo_us_per_beat = (60_000_000.0 / tl.bpm.clamp(20.0, 300.0)).round() as i64;
        let beat_micros = (tl.beat_origin * 1_000_000.0).round() as i64;
        out.extend_from_slice(PAYLOAD_TAG_TIMELINE);
        out.extend_from_slice(&24u32.to_be_bytes());
        out.extend_from_slice(&tempo_us_per_beat.to_be_bytes());
        out.extend_from_slice(&beat_micros.to_be_bytes());
        out.extend_from_slice(&tl.time_origin_us.to_be_bytes());
    }
    out
}

/// Decodes a Link-compatible `_asdp_v1` UDP beacon and extracts its `tmln` timeline if present.
pub fn decode_link_beacon(bytes: &[u8]) -> Option<LinkBeaconPacket> {
    if bytes.len() < 20 || &bytes[0..8] != LINK_HEADER {
        return None;
    }
    let msg_type = bytes[8];
    let ttl_sec = bytes[9];
    let mut ident = [0u8; 8];
    ident.copy_from_slice(&bytes[12..20]);

    let mut timeline = None;
    let mut cursor = 20usize;
    while cursor + 8 <= bytes.len() {
        let tag = &bytes[cursor..cursor + 4];
        let len = u32::from_be_bytes([
            bytes[cursor + 4],
            bytes[cursor + 5],
            bytes[cursor + 6],
            bytes[cursor + 7],
        ]) as usize;
        cursor += 8;
        if cursor + len > bytes.len() {
            break;
        }
        if tag == PAYLOAD_TAG_TIMELINE && len >= 24 {
            let tempo_us = i64::from_be_bytes(bytes[cursor..cursor + 8].try_into().ok()?);
            let beat_micros = i64::from_be_bytes(bytes[cursor + 8..cursor + 16].try_into().ok()?);
            let time_origin_us =
                i64::from_be_bytes(bytes[cursor + 16..cursor + 24].try_into().ok()?);
            if tempo_us > 0 {
                let bpm = (60_000_000.0 / (tempo_us as f64)).clamp(20.0, 300.0);
                timeline = Some(LinkTimelinePayload {
                    bpm,
                    beat_origin: (beat_micros as f64) / 1_000_000.0,
                    time_origin_us,
                });
            }
        }
        cursor += len;
    }

    Some(LinkBeaconPacket {
        msg_type,
        ttl_sec,
        ident,
        timeline,
    })
}

/// Tracks active Ableton Link peers and computes current session tempo & beat phase.
pub struct LinkSessionTracker {
    local_ident: [u8; 8],
    peers: HashMap<[u8; 8], (f64, Option<LinkTimelinePayload>)>,
    pub bpm: f64,
    pub quantum: f64,
    pub beat_origin: f64,
    pub time_origin_us: i64,
}

impl LinkSessionTracker {
    pub fn new(local_ident: [u8; 8], initial_bpm: f64, now_us: i64) -> Self {
        Self {
            local_ident,
            peers: HashMap::new(),
            bpm: initial_bpm.clamp(20.0, 300.0),
            quantum: 4.0,
            beat_origin: 0.0,
            time_origin_us: now_us,
        }
    }

    pub fn beat_at_us(&self, now_us: i64) -> f64 {
        let dt_sec = ((now_us - self.time_origin_us) as f64) / 1_000_000.0;
        self.beat_origin + dt_sec * (self.bpm / 60.0)
    }

    pub fn beat_phase_at_us(&self, now_us: i64) -> f64 {
        self.beat_at_us(now_us).rem_euclid(1.0)
    }

    pub fn peer_count(&self) -> usize {
        self.peers.len()
    }

    pub fn build_local_alive_beacon(&self) -> LinkBeaconPacket {
        LinkBeaconPacket {
            msg_type: MSG_ALIVE,
            ttl_sec: 5,
            ident: self.local_ident,
            timeline: Some(LinkTimelinePayload {
                bpm: self.bpm,
                beat_origin: self.beat_origin,
                time_origin_us: self.time_origin_us,
            }),
        }
    }

    /// Handles a received beacon packet; returns `true` if session tempo/timeline was updated.
    pub fn handle_beacon(&mut self, pkt: LinkBeaconPacket, now_sec: f64) -> bool {
        if pkt.ident == self.local_ident {
            return false;
        }
        if pkt.msg_type == MSG_BYEBYE {
            self.peers.remove(&pkt.ident);
            return false;
        }
        let mut updated = false;
        if pkt.msg_type == MSG_ALIVE || pkt.msg_type == MSG_RESPONSE {
            if let Some(ref tl) = pkt.timeline {
                self.bpm = tl.bpm.clamp(20.0, 300.0);
                self.beat_origin = tl.beat_origin;
                self.time_origin_us = tl.time_origin_us;
                updated = true;
            }
            self.peers.insert(pkt.ident, (now_sec, pkt.timeline));
        }
        updated
    }

    pub fn prune_stale_peers(&mut self, now_sec: f64) {
        self.peers
            .retain(|_, (last_seen, _)| (now_sec - *last_seen) <= PEER_TIMEOUT_SEC);
    }
}

fn unix_now_us() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_micros() as i64)
        .unwrap_or(0)
}

pub type LinkSyncCallback = Arc<dyn Fn(f32, f64) + Send + Sync>;

pub struct AbletonLinkService {
    stop_flag: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
    state: Arc<ArcSwap<AbletonLinkState>>,
}

impl Default for AbletonLinkService {
    fn default() -> Self {
        Self::new()
    }
}

impl AbletonLinkService {
    pub fn new() -> Self {
        Self {
            stop_flag: Arc::new(AtomicBool::new(false)),
            worker: None,
            state: Arc::new(ArcSwap::from_pointee(AbletonLinkState::default())),
        }
    }

    pub fn state(&self) -> AbletonLinkState {
        (**self.state.load()).clone()
    }

    pub fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
        let mut st = self.state();
        st.enabled = false;
        st.peer_count = 0;
        self.state.store(Arc::new(st));
    }

    pub fn start(
        &mut self,
        initial_bpm: f32,
        on_sync: LinkSyncCallback,
    ) -> Result<(), String> {
        self.stop();
        let stop_flag = Arc::new(AtomicBool::new(false));
        self.stop_flag = Arc::clone(&stop_flag);
        let shared_state = Arc::clone(&self.state);

        let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))
            .map_err(|e| format!("Ableton Link UDP socket init failed: {e}"))?;
        let _ = socket.set_reuse_address(true);
        #[cfg(unix)]
        let _ = socket.set_reuse_port(true);
        let bind_addr = SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, ABLETON_LINK_PORT);
        if socket.bind(&bind_addr.into()).is_err() {
            // Fallback to ephemeral port if another Link process exclusively holds 20808
            let fallback = SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, 0);
            socket
                .bind(&fallback.into())
                .map_err(|e| format!("Ableton Link bind failed: {e}"))?;
        }
        let _ = socket.join_multicast_v4(&ABLETON_LINK_MULTICAST_IP, &Ipv4Addr::UNSPECIFIED);
        let _ = socket.set_multicast_loop_v4(true);
        let _ = socket.set_nonblocking(true);
        let udp: UdpSocket = socket.into();
        let multicast_dest = SocketAddr::V4(SocketAddrV4::new(
            ABLETON_LINK_MULTICAST_IP,
            ABLETON_LINK_PORT,
        ));

        let mut local_ident = [0u8; 8];
        let id_bytes = uuid::Uuid::new_v4();
        local_ident.copy_from_slice(&id_bytes.as_bytes()[0..8]);

        shared_state.store(Arc::new(AbletonLinkState {
            enabled: true,
            peer_count: 0,
            bpm: initial_bpm.clamp(20.0, 300.0),
            quantum: 4.0,
            beat_phase: 0.0,
            last_error: None,
        }));

        let handle = std::thread::Builder::new()
            .name("taktlight-ableton-link".into())
            .spawn(move || {
                let mut tracker = LinkSessionTracker::new(
                    local_ident,
                    initial_bpm as f64,
                    unix_now_us(),
                );
                let epoch = Instant::now();
                let mut last_announce = Instant::now()
                    .checked_sub(Duration::from_secs(10))
                    .unwrap_or(epoch);
                let mut first_announce_sent = false;
                let mut recv_buf = [0u8; 1024];

                while !stop_flag.load(Ordering::Relaxed) {
                    let now_sec = epoch.elapsed().as_secs_f64();
                    let now_us = unix_now_us();

                    if !first_announce_sent || last_announce.elapsed() >= Duration::from_secs(1) {
                        let beacon = encode_link_beacon(&tracker.build_local_alive_beacon());
                        let _ = udp.send_to(&beacon, multicast_dest);
                        last_announce = Instant::now();
                        first_announce_sent = true;
                    }

                    loop {
                        match udp.recv_from(&mut recv_buf) {
                            Ok((n, _src)) => {
                                if let Some(pkt) = decode_link_beacon(&recv_buf[..n]) {
                                    if tracker.handle_beacon(pkt, now_sec) {
                                        let phase = tracker.beat_phase_at_us(now_us);
                                        on_sync(tracker.bpm as f32, phase);
                                    }
                                }
                            }
                            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => break,
                            Err(_) => break,
                        }
                    }

                    tracker.prune_stale_peers(now_sec);
                    shared_state.store(Arc::new(AbletonLinkState {
                        enabled: true,
                        peer_count: tracker.peer_count(),
                        bpm: tracker.bpm as f32,
                        quantum: tracker.quantum,
                        beat_phase: tracker.beat_phase_at_us(now_us),
                        last_error: None,
                    }));

                    std::thread::sleep(Duration::from_millis(20));
                }

                // Send ByeBye on clean shutdown
                let bye = encode_link_beacon(&LinkBeaconPacket {
                    msg_type: MSG_BYEBYE,
                    ttl_sec: 0,
                    ident: local_ident,
                    timeline: None,
                });
                let _ = udp.send_to(&bye, multicast_dest);
            })
            .map_err(|e| format!("Failed to spawn Ableton Link thread: {e}"))?;

        self.worker = Some(handle);
        Ok(())
    }
}

impl Drop for AbletonLinkService {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_and_decodes_link_beacon_roundtrip() {
        let pkt = LinkBeaconPacket {
            msg_type: MSG_ALIVE,
            ttl_sec: 5,
            ident: *b"TAKT1234",
            timeline: Some(LinkTimelinePayload {
                bpm: 128.0,
                beat_origin: 16.5,
                time_origin_us: 1_700_000_000_000_000,
            }),
        };
        let encoded = encode_link_beacon(&pkt);
        let decoded = decode_link_beacon(&encoded).expect("valid link beacon");
        assert_eq!(decoded.msg_type, MSG_ALIVE);
        assert_eq!(decoded.ident, *b"TAKT1234");
        let tl = decoded.timeline.expect("timeline payload");
        assert!((tl.bpm - 128.0).abs() < 0.01);
        assert!((tl.beat_origin - 16.5).abs() < 1e-4);
        assert_eq!(tl.time_origin_us, 1_700_000_000_000_000);
    }

    #[test]
    fn tracker_syncs_peer_tempo_and_prunes_stale_peers() {
        let mut tracker = LinkSessionTracker::new(*b"LOCAL001", 120.0, 1_000_000);
        let peer_pkt = LinkBeaconPacket {
            msg_type: MSG_ALIVE,
            ttl_sec: 5,
            ident: *b"PEER0002",
            timeline: Some(LinkTimelinePayload {
                bpm: 132.0,
                beat_origin: 4.0,
                time_origin_us: 1_000_000,
            }),
        };
        assert!(tracker.handle_beacon(peer_pkt, 1.0));
        assert_eq!(tracker.peer_count(), 1);
        assert!((tracker.bpm - 132.0).abs() < 0.01);

        // Self-beacon is ignored
        let self_pkt = tracker.build_local_alive_beacon();
        assert!(!tracker.handle_beacon(self_pkt, 1.1));
        assert_eq!(tracker.peer_count(), 1);

        // Prune after timeout
        tracker.prune_stale_peers(7.0);
        assert_eq!(tracker.peer_count(), 0);
    }
}
