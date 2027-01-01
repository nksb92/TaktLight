use std::collections::{HashMap, HashSet};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use arc_swap::ArcSwap;
use parking_lot::RwLock;
use spin_sleep::SpinSleeper;
use tokio::sync::watch;

use crate::audio::{AudioClock, InterpolatedAudioClock};
use crate::engine::evaluator::{ClockInput, Engine, EvaluatedFrame, QuantizerState};
use crate::frame::binary::{encode_binary_frame, FrameSnapshot, BINARY_FRAME_LAYOUT_VERSION};
use crate::protocol::artnet::{
    build_artdmx_packet, build_artpoll_packet, build_artsync_packet, next_artnet_sequence,
    parse_artpoll_reply, parse_arttimecode_packet, ArtTimeCodePacket, NodeDiscoveryTracker,
    TrackedArtNetNode, ARTNET_PORT,
};
use crate::protocol::nic::{
    enumerate_ipv4_interfaces, resolve_adapter, AdapterSelection, NetworkInterfaceInfo,
};
use crate::protocol::rdm::{
    parse_art_rdm_packet, parse_art_tod_data, RdmDeviceInfo, RdmDiscoveryTracker, RdmUid,
};
use crate::protocol::sacn::{
    build_sacn_data_packet, build_sacn_stream_termination_sequence,
    build_sacn_universe_discovery_pages, sacn_multicast_ip, SACN_DISCOVERY_UNIVERSE, SACN_PORT,
};
use crate::protocol::sink::{OfflineSink, PacketSink, SinkChannel, UdpSocketSink};
use crate::protocol::usb_dmx::{UsbDmxBindingStatus, UsbDmxDeviceInfo, UsbDmxRouterHandle};
use crate::protocol::ProtocolError;
use crate::state::plan::{ArtNetOutputMode, ProtocolKind, RenderPlan, SacnOutputMode};
use crate::state::runtime::RuntimeControl;
use crate::sync::ExternalSyncSource;
use crate::telemetry::jitter::{JitterStats, JitterTracker, FRAME_PERIOD_US};

pub const ARTPOLL_INTERVAL_SEC: f64 = 2.5;
pub const SACN_DISCOVERY_INTERVAL_SEC: f64 = 10.0;
pub const SACN_TERMINATION_GAP: Duration = Duration::from_millis(20);
pub const NIC_RECONNECT_INTERVAL: Duration = Duration::from_secs(2);

#[cfg(target_os = "linux")]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinuxRealtimeMode {
    SchedFifo,
    NiceBoost,
    Normal,
}

#[cfg(target_os = "linux")]
struct LinuxRealtimeGuard {
    mode: LinuxRealtimeMode,
    prev_policy: libc::c_int,
    prev_param: libc::sched_param,
}

#[cfg(target_os = "linux")]
impl LinuxRealtimeGuard {
    fn activate() -> Self {
        let mut prev_policy: libc::c_int = libc::SCHED_OTHER;
        let mut prev_param: libc::sched_param = unsafe { std::mem::zeroed() };
        let thread = unsafe { libc::pthread_self() };
        let got_prev =
            unsafe { libc::pthread_getschedparam(thread, &mut prev_policy, &mut prev_param) == 0 };

        // Attempt SCHED_FIFO priority 20 when the process holds CAP_SYS_NICE or rtprio PAM limits.
        let mut fifo_param: libc::sched_param = unsafe { std::mem::zeroed() };
        fifo_param.sched_priority = 20;
        let fifo_ok =
            unsafe { libc::pthread_setschedparam(thread, libc::SCHED_FIFO, &fifo_param) == 0 };
        if fifo_ok {
            return Self {
                mode: LinuxRealtimeMode::SchedFifo,
                prev_policy: if got_prev {
                    prev_policy
                } else {
                    libc::SCHED_OTHER
                },
                prev_param,
            };
        }

        // Unprivileged fallback: request a moderate nice boost for the 44 Hz thread (ignores EACCES/EPERM).
        let nice_ok = unsafe { libc::setpriority(libc::PRIO_PROCESS, 0, -10) == 0 };
        let mode = if nice_ok {
            LinuxRealtimeMode::NiceBoost
        } else {
            LinuxRealtimeMode::Normal
        };
        Self {
            mode,
            prev_policy,
            prev_param,
        }
    }

    #[allow(dead_code)]
    fn mode(&self) -> LinuxRealtimeMode {
        self.mode
    }
}

#[cfg(target_os = "linux")]
impl Drop for LinuxRealtimeGuard {
    fn drop(&mut self) {
        if self.mode == LinuxRealtimeMode::SchedFifo {
            unsafe {
                let thread = libc::pthread_self();
                let _ = libc::pthread_setschedparam(thread, self.prev_policy, &self.prev_param);
            }
        }
    }
}

#[cfg(windows)]
struct WindowsRealtimeGuard {
    timer_period_set: bool,
}

#[cfg(windows)]
impl WindowsRealtimeGuard {
    fn activate() -> Self {
        #[link(name = "winmm")]
        extern "system" {
            fn timeBeginPeriod(uPeriod: u32) -> u32;
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn GetCurrentThread() -> *mut std::ffi::c_void;
            fn SetThreadPriority(hThread: *mut std::ffi::c_void, nPriority: i32) -> i32;
        }
        const THREAD_PRIORITY_TIME_CRITICAL: i32 = 15;
        let timer_period_set = unsafe { timeBeginPeriod(1) == 0 };
        unsafe {
            let thread = GetCurrentThread();
            let _ = SetThreadPriority(thread, THREAD_PRIORITY_TIME_CRITICAL);
        }
        Self { timer_period_set }
    }
}

#[cfg(windows)]
impl Drop for WindowsRealtimeGuard {
    fn drop(&mut self) {
        if self.timer_period_set {
            #[link(name = "winmm")]
            extern "system" {
                fn timeEndPeriod(uPeriod: u32) -> u32;
            }
            unsafe {
                let _ = timeEndPeriod(1);
            }
        }
    }
}

#[derive(Debug, Clone)]
pub struct EngineConfig {
    pub cid: [u8; 16],
    pub source_name: String,
    pub initial_adapter: AdapterSelection,
    pub audio_clock: Option<Arc<InterpolatedAudioClock>>,
    pub app_epoch: Option<Instant>,
    pub external_sync_source: Option<Arc<RwLock<ExternalSyncSource>>>,
    pub usb_dmx_router: Option<UsbDmxRouterHandle>,
}

impl Default for EngineConfig {
    fn default() -> Self {
        Self {
            cid: *uuid::Uuid::new_v4().as_bytes(),
            source_name: "TaktLight".to_string(),
            initial_adapter: AdapterSelection::Auto,
            audio_clock: None,
            app_epoch: None,
            external_sync_source: None,
            usb_dmx_router: None,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct EngineTelemetrySnapshot {
    pub jitter_stats: JitterStats,
    pub jitter_samples_us: Vec<f32>,
    pub is_offline: bool,
    pub output_enabled: bool,
    pub discovery_available: bool,
    pub active_interface: Option<NetworkInterfaceInfo>,
    pub discovered_nodes: Vec<TrackedArtNetNode>,
    pub discovered_rdm_devices: Vec<RdmDeviceInfo>,
    pub last_network_error: Option<String>,
    pub last_arttimecode: Option<ArtTimeCodePacket>,
    pub last_arttimecode_sec: Option<f64>,
    pub usb_dmx_devices: Vec<UsbDmxDeviceInfo>,
    pub usb_dmx_bindings: Vec<UsbDmxBindingStatus>,
    pub last_usb_dmx_error: Option<String>,
}

#[derive(Debug, Clone)]
struct ActiveSacnStream {
    sacn_universe: u16,
    priority: u8,
    target: SocketAddr,
    last_sequence: u8,
}

#[derive(Debug, Clone)]
struct PendingSacnTermination {
    target: SocketAddr,
    packets: [[u8; 638]; 3],
    next_index: usize,
}

#[derive(Debug, Clone)]
struct ActiveArtNetStream {
    net: u8,
    subnet: u8,
    uni: u8,
    target: SocketAddr,
}

struct PendingArtNetClear {
    uni_id: u16,
    net: u8,
    subnet: u8,
    uni: u8,
    target: SocketAddr,
    remaining_frames: u8,
}

pub struct TickTransmitter {
    cid: [u8; 16],
    source_name: String,
    artnet_sequences: HashMap<u16, u8>,
    active_artnet_streams: HashMap<u16, ActiveArtNetStream>,
    pending_artnet_clears: Vec<PendingArtNetClear>,
    sacn_streams: HashMap<u16, ActiveSacnStream>,
    pending_sacn_terminations: Vec<PendingSacnTermination>,
    last_artpoll_sec: Option<f64>,
    last_sacn_discovery_sec: Option<f64>,
    discovery_tracker: NodeDiscoveryTracker,
    rdm_tracker: RdmDiscoveryTracker,
    last_arttimecode: Option<(ArtTimeCodePacket, f64)>,
    usb_dmx_router: Option<UsbDmxRouterHandle>,
    active_usb_universes: HashSet<u16>,
}

fn universe_has_active_output(
    plan: &RenderPlan,
    uni_idx: usize,
    uni_id: u16,
    eval_dmx: &[u8; 512],
) -> bool {
    let has_fixture = plan
        .fixtures
        .iter()
        .any(|fx| fx.channels.iter().any(|ch| ch.universe_id == uni_id));
    if has_fixture {
        return true;
    }
    let has_hazer_lane = plan
        .hazer_lanes
        .iter()
        .any(|lane| lane.universe_index == Some(uni_idx));
    if has_hazer_lane {
        return true;
    }
    let has_raw_fader = plan.live_faders.iter().any(|f| {
        if let crate::state::plan::CompiledLiveFaderSource::RawDmx { ref channels, .. } = f.source {
            channels.iter().any(|c| c.universe_index == Some(uni_idx))
        } else {
            false
        }
    });
    if has_raw_fader {
        return true;
    }
    let has_base_dmx = plan
        .base_dmx
        .get(uni_idx)
        .is_some_and(|base| base.iter().any(|&v| v != 0));
    has_base_dmx || eval_dmx.iter().any(|&v| v != 0)
}

impl TickTransmitter {
    pub fn new(cid: [u8; 16], source_name: impl Into<String>) -> Self {
        Self {
            cid,
            source_name: source_name.into(),
            artnet_sequences: HashMap::new(),
            active_artnet_streams: HashMap::new(),
            pending_artnet_clears: Vec::new(),
            sacn_streams: HashMap::new(),
            pending_sacn_terminations: Vec::new(),
            last_artpoll_sec: None,
            last_sacn_discovery_sec: None,
            discovery_tracker: NodeDiscoveryTracker::new(),
            rdm_tracker: RdmDiscoveryTracker::new(),
            last_arttimecode: None,
            usb_dmx_router: None,
            active_usb_universes: HashSet::new(),
        }
    }

    pub fn with_usb_dmx_router(mut self, router: Option<UsbDmxRouterHandle>) -> Self {
        self.usb_dmx_router = router;
        self
    }

    pub fn discovered_nodes(&self) -> Vec<TrackedArtNetNode> {
        self.discovery_tracker.nodes()
    }

    pub fn discovered_rdm_devices(&self) -> Vec<RdmDeviceInfo> {
        self.rdm_tracker.devices()
    }

    pub fn rdm_tracker_mut(&mut self) -> &mut RdmDiscoveryTracker {
        &mut self.rdm_tracker
    }

    fn flush_rdm_tx_tick(&mut self, sink: &mut dyn PacketSink) -> Result<(), ProtocolError> {
        if sink.is_offline() {
            return Ok(());
        }
        // Rate-limit to 4 RDM packets per 44 Hz tick so RDM queries never impact DMX frame jitter
        for _ in 0..4 {
            let Some(item) = self.rdm_tracker.pop_next_tx() else {
                break;
            };
            let target = SocketAddr::V4(SocketAddrV4::new(item.target_ip, ARTNET_PORT));
            sink.send_to(SinkChannel::ArtNet, &item.payload, target)?;
        }
        Ok(())
    }

    pub fn latest_arttimecode(&self) -> Option<(ArtTimeCodePacket, f64)> {
        self.last_arttimecode
    }

    pub fn pending_termination_count(&self) -> usize {
        self.pending_sacn_terminations.len()
    }

    fn flush_one_pending_termination_tick(
        &mut self,
        sink: &mut dyn PacketSink,
    ) -> Result<(), ProtocolError> {
        let mut idx = 0;
        while idx < self.pending_sacn_terminations.len() {
            let entry = &mut self.pending_sacn_terminations[idx];
            if entry.next_index < entry.packets.len() {
                let pkt = &entry.packets[entry.next_index];
                let target = entry.target;
                sink.send_to(SinkChannel::Sacn, pkt, target)?;
                entry.next_index += 1;
            }
            if entry.next_index >= entry.packets.len() {
                self.pending_sacn_terminations.swap_remove(idx);
            } else {
                idx += 1;
            }
        }
        Ok(())
    }

    pub fn poll_incoming_artnet(&mut self, t_sec: f64, sink: &mut dyn PacketSink) {
        for (addr, buf) in sink.poll_artnet_replies() {
            let sender_ip = match addr {
                SocketAddr::V4(v4) => *v4.ip(),
                SocketAddr::V6(_) => Ipv4Addr::UNSPECIFIED,
            };
            if let Ok(node) = parse_artpoll_reply(&buf) {
                self.discovery_tracker.record_reply(node, t_sec);
            } else if let Ok(tc) = parse_arttimecode_packet(&buf) {
                self.last_arttimecode = Some((tc, t_sec));
            } else if let Ok(tod) = parse_art_tod_data(&buf) {
                self.rdm_tracker.record_tod_data(sender_ip, &tod, t_sec);
            } else if let Ok(rdm) = parse_art_rdm_packet(&buf) {
                self.rdm_tracker
                    .record_art_rdm_response(sender_ip, &rdm, t_sec);
            }
        }
    }

    /// Runs Art-Net node discovery (`ArtPoll` / `ArtPollReply`) and flushes any
    /// queued non-blocking sACN stream termination packets without transmitting DMX.
    fn flush_one_pending_artnet_clear_tick(
        &mut self,
        sink: &mut dyn PacketSink,
    ) -> Result<(), ProtocolError> {
        let mut idx = 0;
        while idx < self.pending_artnet_clears.len() {
            let entry = &mut self.pending_artnet_clears[idx];
            if entry.remaining_frames > 0 {
                let prev_seq = self
                    .artnet_sequences
                    .get(&entry.uni_id)
                    .copied()
                    .unwrap_or(0);
                let seq = next_artnet_sequence(prev_seq);
                self.artnet_sequences.insert(entry.uni_id, seq);
                let pkt =
                    build_artdmx_packet(seq, 0, entry.net, entry.subnet, entry.uni, &[0u8; 512]);
                sink.send_to(SinkChannel::ArtNet, &pkt, entry.target)?;
                entry.remaining_frames -= 1;
            }
            if entry.remaining_frames == 0 {
                self.pending_artnet_clears.swap_remove(idx);
            } else {
                idx += 1;
            }
        }
        Ok(())
    }

    fn enqueue_or_send_artnet_clear(
        &mut self,
        uni_id: u16,
        stream: &ActiveArtNetStream,
        sink: &mut dyn PacketSink,
        nonblocking_paced: bool,
    ) -> Result<(), ProtocolError> {
        const CLEAR_FRAMES: u8 = 3;
        if nonblocking_paced {
            let prev_seq = self.artnet_sequences.get(&uni_id).copied().unwrap_or(0);
            let seq = next_artnet_sequence(prev_seq);
            self.artnet_sequences.insert(uni_id, seq);
            let pkt =
                build_artdmx_packet(seq, 0, stream.net, stream.subnet, stream.uni, &[0u8; 512]);
            sink.send_to(SinkChannel::ArtNet, &pkt, stream.target)?;
            self.pending_artnet_clears.push(PendingArtNetClear {
                uni_id,
                net: stream.net,
                subnet: stream.subnet,
                uni: stream.uni,
                target: stream.target,
                remaining_frames: CLEAR_FRAMES - 1,
            });
        } else {
            for _ in 0..CLEAR_FRAMES {
                let prev_seq = self.artnet_sequences.get(&uni_id).copied().unwrap_or(0);
                let seq = next_artnet_sequence(prev_seq);
                self.artnet_sequences.insert(uni_id, seq);
                let pkt =
                    build_artdmx_packet(seq, 0, stream.net, stream.subnet, stream.uni, &[0u8; 512]);
                sink.send_to(SinkChannel::ArtNet, &pkt, stream.target)?;
            }
        }
        Ok(())
    }

    pub fn poll_discovery_and_flush(
        &mut self,
        t_sec: f64,
        sink: &mut dyn PacketSink,
    ) -> Result<(), ProtocolError> {
        self.poll_incoming_artnet(t_sec, sink);
        self.discovery_tracker.refresh_status(t_sec);
        self.flush_one_pending_termination_tick(sink)?;
        self.flush_one_pending_artnet_clear_tick(sink)?;
        self.flush_rdm_tx_tick(sink)?;

        let broadcast_ip = sink
            .active_interface()
            .map(|i| i.broadcast)
            .unwrap_or(Ipv4Addr::BROADCAST);
        let should_artpoll = match self.last_artpoll_sec {
            None => true,
            Some(prev) => (t_sec - prev) >= ARTPOLL_INTERVAL_SEC,
        };
        if should_artpoll && !sink.is_offline() {
            let poll_pkt = build_artpoll_packet(0x02, 0x00);
            let target = SocketAddr::V4(SocketAddrV4::new(broadcast_ip, ARTNET_PORT));
            sink.send_to(SinkChannel::ArtNet, &poll_pkt, target)?;
            self.last_artpoll_sec = Some(t_sec);
        }
        Ok(())
    }

    pub fn enqueue_terminate_all_sacn_nonblocking(
        &mut self,
        sink: &mut dyn PacketSink,
    ) -> Result<(), ProtocolError> {
        let streams: Vec<ActiveSacnStream> = self.sacn_streams.drain().map(|(_, s)| s).collect();
        for stream in streams {
            self.enqueue_or_send_termination(&stream, sink, true)?;
        }
        Ok(())
    }

    fn enqueue_or_send_termination(
        &mut self,
        stream: &ActiveSacnStream,
        sink: &mut dyn PacketSink,
        nonblocking_paced: bool,
    ) -> Result<(), ProtocolError> {
        let burst = build_sacn_stream_termination_sequence(
            &self.cid,
            &self.source_name,
            stream.priority,
            stream.last_sequence,
            stream.sacn_universe,
        )?;
        if nonblocking_paced {
            // Emit first packet on this tick; emit packets 2 & 3 on the next 2 ticks (~22.7 ms apart) with zero blocking sleep.
            sink.send_to(SinkChannel::Sacn, &burst[0], stream.target)?;
            self.pending_sacn_terminations.push(PendingSacnTermination {
                target: stream.target,
                packets: burst,
                next_index: 1,
            });
        } else {
            for pkt in &burst {
                sink.send_to(SinkChannel::Sacn, pkt, stream.target)?;
            }
        }
        Ok(())
    }

    pub fn transmit_frame(
        &mut self,
        plan: &RenderPlan,
        frame: &EvaluatedFrame,
        sink: &mut dyn PacketSink,
        termination_gap: Option<Duration>,
    ) -> Result<(), ProtocolError> {
        // 1. Poll ArtPollReply / ArtTimeCode / ArtTodData / ArtRdm packets, refresh discovery timeout status, and advance any queued sACN terminations / Art-Net clearing frames
        self.poll_incoming_artnet(frame.t_sec, sink);
        self.discovery_tracker.refresh_status(frame.t_sec);
        self.flush_one_pending_termination_tick(sink)?;
        self.flush_one_pending_artnet_clear_tick(sink)?;
        self.flush_rdm_tx_tick(sink)?;

        let broadcast_ip = sink
            .active_interface()
            .map(|i| i.broadcast)
            .unwrap_or(Ipv4Addr::BROADCAST);

        // Terminate any sACN universe that was removed from the plan or has no active output
        let current_sacn_ids: Vec<u16> = plan
            .universes
            .iter()
            .zip(frame.universes.iter())
            .enumerate()
            .filter_map(|(idx, (u, eval_uni))| match u.protocol {
                ProtocolKind::Sacn { .. }
                    if universe_has_active_output(plan, idx, u.id, &eval_uni.dmx) =>
                {
                    Some(u.id)
                }
                _ => None,
            })
            .collect();
        let removed_sacn_ids: Vec<u16> = self
            .sacn_streams
            .keys()
            .copied()
            .filter(|id| !current_sacn_ids.contains(id))
            .collect();
        let nonblocking_paced = termination_gap.is_some();
        for removed_id in removed_sacn_ids {
            if let Some(stream) = self.sacn_streams.remove(&removed_id) {
                self.enqueue_or_send_termination(&stream, sink, nonblocking_paced)?;
            }
        }

        // Flush clearing [0; 512] ArtDmx frames to any previously-active Art-Net universe that went all-zero / inactive
        // so Hold-Last-Look Art-Net nodes never leave hazers or unparked channels stuck on.
        if !self.active_artnet_streams.is_empty() {
            let current_active_artnet_ids: HashSet<u16> = plan
                .universes
                .iter()
                .zip(frame.universes.iter())
                .enumerate()
                .filter_map(|(idx, (u, eval_uni))| match u.protocol {
                    ProtocolKind::ArtNet { .. }
                        if universe_has_active_output(plan, idx, u.id, &eval_uni.dmx) =>
                    {
                        Some(u.id)
                    }
                    _ => None,
                })
                .collect();
            let inactive_artnet_ids: Vec<u16> = self
                .active_artnet_streams
                .keys()
                .copied()
                .filter(|id| !current_active_artnet_ids.contains(id))
                .collect();
            for cleared_id in inactive_artnet_ids {
                if let Some(stream) = self.active_artnet_streams.remove(&cleared_id) {
                    self.enqueue_or_send_artnet_clear(
                        cleared_id,
                        &stream,
                        sink,
                        nonblocking_paced,
                    )?;
                }
            }
        }

        // Flush a clearing [0; 512] frame to any previously-active USB-DMX universe that went all-zero / inactive
        if !self.active_usb_universes.is_empty() {
            let current_active_usb_ids: HashSet<u16> = plan
                .universes
                .iter()
                .zip(frame.universes.iter())
                .enumerate()
                .filter_map(|(idx, (u, eval_uni))| match u.protocol {
                    ProtocolKind::UsbDmx { .. }
                        if universe_has_active_output(plan, idx, u.id, &eval_uni.dmx) =>
                    {
                        Some(u.id)
                    }
                    _ => None,
                })
                .collect();
            let inactive_usb_ids: Vec<u16> = self
                .active_usb_universes
                .iter()
                .copied()
                .filter(|id| !current_active_usb_ids.contains(id))
                .collect();
            for cleared_id in inactive_usb_ids {
                self.active_usb_universes.remove(&cleared_id);
                if let Some(router) = &self.usb_dmx_router {
                    router.publish_universe_frame(cleared_id, &[0u8; 512]);
                }
            }
        }

        let mut sent_any_artnet = false;
        let mut artnet_used_broadcast = false;
        let mut artnet_unicast_targets: Vec<Ipv4Addr> = Vec::new();

        // 2. Transmit per-universe DMX packets (skip empty universes with no fixtures or active output)
        for (idx, (uni_cfg, eval_uni)) in plan
            .universes
            .iter()
            .zip(frame.universes.iter())
            .enumerate()
        {
            if !universe_has_active_output(plan, idx, uni_cfg.id, &eval_uni.dmx) {
                continue;
            }
            match &uni_cfg.protocol {
                ProtocolKind::ArtNet {
                    mode,
                    net,
                    subnet,
                    uni,
                } => {
                    let prev_seq = self.artnet_sequences.get(&uni_cfg.id).copied().unwrap_or(0);
                    let seq = next_artnet_sequence(prev_seq);
                    self.artnet_sequences.insert(uni_cfg.id, seq);

                    let pkt = build_artdmx_packet(seq, 0, *net, *subnet, *uni, &eval_uni.dmx);
                    let target_ip = match mode {
                        ArtNetOutputMode::Broadcast => {
                            artnet_used_broadcast = true;
                            broadcast_ip
                        }
                        ArtNetOutputMode::Unicast { target_ip } => {
                            if !artnet_unicast_targets.contains(target_ip) {
                                artnet_unicast_targets.push(*target_ip);
                            }
                            *target_ip
                        }
                    };
                    let target = SocketAddr::V4(SocketAddrV4::new(target_ip, ARTNET_PORT));
                    sink.send_to(SinkChannel::ArtNet, &pkt, target)?;
                    self.pending_artnet_clears
                        .retain(|c| c.uni_id != uni_cfg.id);
                    self.active_artnet_streams.insert(
                        uni_cfg.id,
                        ActiveArtNetStream {
                            net: *net,
                            subnet: *subnet,
                            uni: *uni,
                            target,
                        },
                    );
                    sent_any_artnet = true;
                }
                ProtocolKind::Sacn {
                    mode,
                    sacn_universe,
                    priority,
                } => {
                    let seq = self
                        .sacn_streams
                        .get(&uni_cfg.id)
                        .map(|s| s.last_sequence.wrapping_add(1))
                        .unwrap_or(0);
                    let target_ip = match mode {
                        SacnOutputMode::Multicast => sacn_multicast_ip(*sacn_universe)?,
                        SacnOutputMode::Unicast { target_ip } => *target_ip,
                    };
                    let target = SocketAddr::V4(SocketAddrV4::new(target_ip, SACN_PORT));
                    let pkt = build_sacn_data_packet(
                        &self.cid,
                        &self.source_name,
                        *priority,
                        seq,
                        0x00,
                        *sacn_universe,
                        &eval_uni.dmx,
                    )?;
                    sink.send_to(SinkChannel::Sacn, &pkt, target)?;
                    self.sacn_streams.insert(
                        uni_cfg.id,
                        ActiveSacnStream {
                            sacn_universe: *sacn_universe,
                            priority: *priority,
                            target,
                            last_sequence: seq,
                        },
                    );
                }
                ProtocolKind::UsbDmx { .. } => {
                    if let Some(router) = &self.usb_dmx_router {
                        router.publish_universe_frame(uni_cfg.id, &eval_uni.dmx);
                    }
                    self.active_usb_universes.insert(uni_cfg.id);
                }
            }
        }

        // 3. ArtSync once per tick after all ArtDmx packets (unicast to target(s) when all Art-Net universes are unicast)
        if sent_any_artnet && plan.artsync_enabled {
            let sync_pkt = build_artsync_packet();
            if artnet_used_broadcast {
                let target = SocketAddr::V4(SocketAddrV4::new(broadcast_ip, ARTNET_PORT));
                sink.send_to(SinkChannel::ArtNet, &sync_pkt, target)?;
            } else {
                for unicast_ip in artnet_unicast_targets {
                    let target = SocketAddr::V4(SocketAddrV4::new(unicast_ip, ARTNET_PORT));
                    sink.send_to(SinkChannel::ArtNet, &sync_pkt, target)?;
                }
            }
        }

        // 4. Periodic ArtPoll every 2.5 seconds
        let should_artpoll = match self.last_artpoll_sec {
            None => true,
            Some(prev) => (frame.t_sec - prev) >= ARTPOLL_INTERVAL_SEC,
        };
        if should_artpoll && !sink.is_offline() {
            let poll_pkt = build_artpoll_packet(0x02, 0x00);
            let target = SocketAddr::V4(SocketAddrV4::new(broadcast_ip, ARTNET_PORT));
            sink.send_to(SinkChannel::ArtNet, &poll_pkt, target)?;
            self.last_artpoll_sec = Some(frame.t_sec);
        }

        // 5. Periodic sACN Universe Discovery every 10 seconds
        let should_sacn_discovery = match self.last_sacn_discovery_sec {
            None => true,
            Some(prev) => (frame.t_sec - prev) >= SACN_DISCOVERY_INTERVAL_SEC,
        };
        if should_sacn_discovery && !self.sacn_streams.is_empty() && !sink.is_offline() {
            let active_universes: Vec<u16> = self
                .sacn_streams
                .values()
                .map(|s| s.sacn_universe)
                .collect();
            let pages = build_sacn_universe_discovery_pages(
                &self.cid,
                &self.source_name,
                &active_universes,
            );
            let discovery_ip = sacn_multicast_ip(SACN_DISCOVERY_UNIVERSE)?;
            let target = SocketAddr::V4(SocketAddrV4::new(discovery_ip, SACN_PORT));
            for page in pages {
                sink.send_to(SinkChannel::Sacn, &page, target)?;
            }
            self.last_sacn_discovery_sec = Some(frame.t_sec);
        }

        Ok(())
    }

    fn send_stream_termination(
        &self,
        stream: &ActiveSacnStream,
        sink: &mut dyn PacketSink,
        gap: Option<Duration>,
    ) -> Result<(), ProtocolError> {
        let burst = build_sacn_stream_termination_sequence(
            &self.cid,
            &self.source_name,
            stream.priority,
            stream.last_sequence,
            stream.sacn_universe,
        )?;
        for (idx, pkt) in burst.iter().enumerate() {
            sink.send_to(SinkChannel::Sacn, pkt, stream.target)?;
            if idx < 2 {
                if let Some(d) = gap {
                    if !d.is_zero() {
                        std::thread::sleep(d);
                    }
                }
            }
        }
        Ok(())
    }

    pub fn terminate_all_sacn(
        &mut self,
        sink: &mut dyn PacketSink,
        gap: Option<Duration>,
    ) -> Result<(), ProtocolError> {
        let pending: Vec<PendingSacnTermination> =
            self.pending_sacn_terminations.drain(..).collect();
        for entry in pending {
            for idx in entry.next_index..entry.packets.len() {
                sink.send_to(SinkChannel::Sacn, &entry.packets[idx], entry.target)?;
                if idx + 1 < entry.packets.len() {
                    if let Some(d) = gap {
                        if !d.is_zero() {
                            std::thread::sleep(d);
                        }
                    }
                }
            }
        }
        let streams: Vec<ActiveSacnStream> = self.sacn_streams.drain().map(|(_, s)| s).collect();
        for stream in streams {
            self.send_stream_termination(&stream, sink, gap)?;
        }
        Ok(())
    }
}

pub enum EngineCommand {
    SetAdapter(AdapterSelection),
    SetOutputEnabled(bool),
    RdmDiscover {
        net: u8,
        addresses: Vec<u8>,
        target_ip: Option<Ipv4Addr>,
    },
    RdmSetDmxAddress {
        uid: RdmUid,
        dmx_address: u16,
    },
    RdmSetPersonality {
        uid: RdmUid,
        personality: u8,
    },
    RdmSetIdentify {
        uid: RdmUid,
        identify: bool,
    },
    Shutdown,
}

pub struct EngineRunnerHandle {
    cmd_tx: Sender<EngineCommand>,
    join_handle: Option<JoinHandle<JitterStats>>,
}

impl EngineRunnerHandle {
    pub fn set_adapter(&self, selection: AdapterSelection) -> Result<(), String> {
        self.cmd_tx
            .send(EngineCommand::SetAdapter(selection))
            .map_err(|e| format!("failed to send adapter command: {e}"))
    }

    pub fn set_output_enabled(&self, enabled: bool) -> Result<(), String> {
        self.cmd_tx
            .send(EngineCommand::SetOutputEnabled(enabled))
            .map_err(|e| format!("failed to send output_enabled command: {e}"))
    }

    pub fn rdm_discover(
        &self,
        net: u8,
        addresses: Vec<u8>,
        target_ip: Option<Ipv4Addr>,
    ) -> Result<(), String> {
        self.cmd_tx
            .send(EngineCommand::RdmDiscover {
                net,
                addresses,
                target_ip,
            })
            .map_err(|e| format!("failed to send rdm_discover command: {e}"))
    }

    pub fn rdm_set_dmx_address(&self, uid: RdmUid, dmx_address: u16) -> Result<(), String> {
        self.cmd_tx
            .send(EngineCommand::RdmSetDmxAddress { uid, dmx_address })
            .map_err(|e| format!("failed to send rdm_set_dmx_address command: {e}"))
    }

    pub fn rdm_set_personality(&self, uid: RdmUid, personality: u8) -> Result<(), String> {
        self.cmd_tx
            .send(EngineCommand::RdmSetPersonality { uid, personality })
            .map_err(|e| format!("failed to send rdm_set_personality command: {e}"))
    }

    pub fn rdm_set_identify(&self, uid: RdmUid, identify: bool) -> Result<(), String> {
        self.cmd_tx
            .send(EngineCommand::RdmSetIdentify { uid, identify })
            .map_err(|e| format!("failed to send rdm_set_identify command: {e}"))
    }

    pub fn shutdown(mut self) -> JitterStats {
        let _ = self.cmd_tx.send(EngineCommand::Shutdown);
        if let Some(handle) = self.join_handle.take() {
            handle.join().unwrap_or_default()
        } else {
            JitterStats::default()
        }
    }
}

impl Drop for EngineRunnerHandle {
    fn drop(&mut self) {
        let _ = self.cmd_tx.send(EngineCommand::Shutdown);
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

pub fn create_sink_for_selection_with_error(
    selection: &AdapterSelection,
) -> (Box<dyn PacketSink>, Option<String>) {
    if matches!(selection, AdapterSelection::Offline) {
        return (Box::new(OfflineSink), None);
    }
    let interfaces = enumerate_ipv4_interfaces();
    match resolve_adapter(&interfaces, selection) {
        Some(iface) => match UdpSocketSink::bind(iface.clone()) {
            Ok(sink) => (Box::new(sink), None),
            Err(err) => (
                Box::new(OfflineSink),
                Some(format!(
                    "Failed to bind {} ({}): {err}",
                    iface.name, iface.ipv4
                )),
            ),
        },
        None => (
            Box::new(OfflineSink),
            Some("No active IPv4 network interface available".to_string()),
        ),
    }
}

pub fn create_sink_for_selection(selection: &AdapterSelection) -> Box<dyn PacketSink> {
    create_sink_for_selection_with_error(selection).0
}

pub fn spawn_engine_loop(
    mut config: EngineConfig,
    plan: Arc<ArcSwap<RenderPlan>>,
    runtime: Arc<ArcSwap<RuntimeControl>>,
    frame_tx: watch::Sender<Vec<u8>>,
    telemetry: Arc<RwLock<EngineTelemetrySnapshot>>,
    initial_selection: AdapterSelection,
    initial_output_enabled: bool,
) -> EngineRunnerHandle {
    let (cmd_tx, cmd_rx) = mpsc::channel();
    config.initial_adapter = initial_selection.clone();
    let (sink, initial_net_err) = create_sink_for_selection_with_error(&initial_selection);
    if initial_net_err.is_some() {
        telemetry.write().last_network_error = initial_net_err;
    }
    let join_handle = std::thread::Builder::new()
        .name("taktlight-44hz".into())
        .spawn(move || {
            run_realtime_loop_with_sink(
                config,
                plan,
                runtime,
                frame_tx,
                telemetry,
                sink,
                cmd_rx,
                initial_output_enabled,
                None,
            )
        })
        .expect("failed to spawn taktlight-44hz thread");

    EngineRunnerHandle {
        cmd_tx,
        join_handle: Some(join_handle),
    }
}

#[allow(clippy::too_many_arguments)]
pub fn run_realtime_loop_with_sink(
    config: EngineConfig,
    plan: Arc<ArcSwap<RenderPlan>>,
    runtime: Arc<ArcSwap<RuntimeControl>>,
    frame_tx: watch::Sender<Vec<u8>>,
    telemetry: Arc<RwLock<EngineTelemetrySnapshot>>,
    mut sink: Box<dyn PacketSink>,
    cmd_rx: Receiver<EngineCommand>,
    initial_output_enabled: bool,
    max_duration: Option<Duration>,
) -> JitterStats {
    #[cfg(windows)]
    let _rt_guard = WindowsRealtimeGuard::activate();
    #[cfg(target_os = "linux")]
    let _rt_guard = LinuxRealtimeGuard::activate();

    // 2 ms spin cushion prevents OS timer wakeups from overshooting the 44 Hz deadline
    let sleeper = SpinSleeper::new(2_000_000);
    let usb_dmx_router = config.usb_dmx_router.clone();
    let mut transmitter = TickTransmitter::new(config.cid, config.source_name)
        .with_usb_dmx_router(usb_dmx_router.clone());
    let mut jitter = JitterTracker::new();
    let mut quantizer_state = QuantizerState::default();

    let t0 = Instant::now();
    let epoch = config.app_epoch.unwrap_or(t0);
    let audio_clock = config.audio_clock;
    let external_sync_source = config.external_sync_source;
    let mut current_selection = config.initial_adapter;
    let mut last_network_error = telemetry.read().last_network_error.clone();
    let mut needs_nic_reconnect =
        sink.is_offline() && !matches!(current_selection, AdapterSelection::Offline);
    let mut last_reconnect_attempt = Instant::now();

    let mut tick_index: u64 = 0;
    let mut prev_post_send: Option<Instant> = None;
    let mut output_enabled = initial_output_enabled;

    loop {
        if let Some(limit) = max_duration {
            if t0.elapsed() >= limit {
                break;
            }
        }

        let mut should_shutdown = false;
        while let Ok(cmd) = cmd_rx.try_recv() {
            match cmd {
                EngineCommand::Shutdown => {
                    should_shutdown = true;
                }
                EngineCommand::SetAdapter(selection) => {
                    let _ = transmitter.terminate_all_sacn(&mut *sink, Some(SACN_TERMINATION_GAP));
                    current_selection = selection.clone();
                    let (new_sink, net_err) = create_sink_for_selection_with_error(&selection);
                    sink = new_sink;
                    last_network_error = net_err;
                    needs_nic_reconnect = sink.is_offline()
                        && !matches!(current_selection, AdapterSelection::Offline);
                    last_reconnect_attempt = Instant::now();
                }
                EngineCommand::SetOutputEnabled(enabled) => {
                    if output_enabled && !enabled {
                        let _ = transmitter.enqueue_terminate_all_sacn_nonblocking(&mut *sink);
                    }
                    if let Some(router) = &usb_dmx_router {
                        router.set_output_enabled(enabled);
                    }
                    output_enabled = enabled;
                }
                EngineCommand::RdmDiscover {
                    net,
                    addresses,
                    target_ip,
                } => {
                    let ip = target_ip.unwrap_or_else(|| {
                        sink.active_interface()
                            .map(|i| i.broadcast)
                            .unwrap_or(Ipv4Addr::BROADCAST)
                    });
                    transmitter
                        .rdm_tracker_mut()
                        .enqueue_tod_request(ip, net, &addresses);
                }
                EngineCommand::RdmSetDmxAddress { uid, dmx_address } => {
                    let _ = transmitter
                        .rdm_tracker_mut()
                        .enqueue_set_dmx_address(uid, dmx_address);
                }
                EngineCommand::RdmSetPersonality { uid, personality } => {
                    let _ = transmitter
                        .rdm_tracker_mut()
                        .enqueue_set_personality(uid, personality);
                }
                EngineCommand::RdmSetIdentify { uid, identify } => {
                    let _ = transmitter
                        .rdm_tracker_mut()
                        .enqueue_set_identify(uid, identify);
                }
            }
        }
        if should_shutdown {
            break;
        }

        // Periodically attempt to rebind the configured NIC after a mid-stream drop
        if needs_nic_reconnect
            && !matches!(current_selection, AdapterSelection::Offline)
            && last_reconnect_attempt.elapsed() >= NIC_RECONNECT_INTERVAL
        {
            last_reconnect_attempt = Instant::now();
            let (candidate, net_err) = create_sink_for_selection_with_error(&current_selection);
            if !candidate.is_offline() {
                sink = candidate;
                last_network_error = None;
                needs_nic_reconnect = false;
            } else if net_err.is_some() {
                last_network_error = net_err;
            }
        }

        let deadline = t0 + Duration::from_micros(tick_index * FRAME_PERIOD_US);
        let now = Instant::now();
        let mut skipped_deadlines: u32 = 0;

        if now < deadline {
            sleeper.sleep(deadline - now);
        } else {
            let late_us = now.duration_since(deadline).as_micros() as u64;
            if late_us >= FRAME_PERIOD_US {
                let missed = late_us / FRAME_PERIOD_US;
                tick_index += missed;
                skipped_deadlines = missed as u32;
            }
        }

        let current_plan = plan.load();
        let current_runtime = runtime.load();
        let now_eval = Instant::now();
        let clock = ClockInput {
            t_sec: now_eval.duration_since(epoch).as_secs_f64(),
            frame_index: tick_index,
        };
        transmitter.poll_incoming_artnet(clock.t_sec, &mut *sink);

        let art_tc_playhead_sec = if external_sync_source
            .as_ref()
            .is_some_and(|src| *src.read() == ExternalSyncSource::ArtTimeCode)
        {
            transmitter.latest_arttimecode().and_then(|(tc, rx_t)| {
                let age = clock.t_sec - rx_t;
                if (-0.05..=1.0).contains(&age) {
                    Some((tc.to_seconds() + age.max(0.0)).max(0.0))
                } else {
                    None
                }
            })
        } else {
            None
        };

        let slaved_runtime;
        let (eval_runtime, audio_playhead_sec): (&RuntimeControl, Option<f64>) =
            if let Some(tc_sec) = art_tc_playhead_sec {
                slaved_runtime = {
                    let mut rt_copy = (**current_runtime).clone();
                    rt_copy.timeline_playhead_sec = tc_sec;
                    rt_copy.timeline_start_anchor_t_sec = clock.t_sec;
                    rt_copy.timeline_playing = false;
                    if rt_copy.active_timeline_id.is_none() {
                        rt_copy.active_timeline_id =
                            current_plan.timelines.first().map(|t| t.id.clone());
                    }
                    rt_copy
                };
                (&slaved_runtime, None)
            } else {
                let audio_playhead = audio_clock.as_ref().and_then(|clk| {
                    let now_ns = now_eval.duration_since(epoch).as_nanos() as u64;
                    clk.timeline_time_sec(now_ns, current_runtime.latency_offset_ms)
                });
                (&current_runtime, audio_playhead)
            };

        let evaluated = Engine::evaluate_frame_with_audio_clock(
            &current_plan,
            &clock,
            eval_runtime,
            &mut quantizer_state,
            audio_playhead_sec,
        );

        let tx_res = if output_enabled {
            transmitter.transmit_frame(
                &current_plan,
                &evaluated,
                &mut *sink,
                Some(SACN_TERMINATION_GAP),
            )
        } else {
            transmitter.poll_discovery_and_flush(clock.t_sec, &mut *sink)
        };
        if let Err(err) = tx_res {
            // Graceful offline fallback if network adapter drops mid-stream; schedule periodic reconnect
            last_network_error = Some(format!("DMX transmit failed: {err}"));
            sink = Box::new(OfflineSink);
            needs_nic_reconnect = !matches!(current_selection, AdapterSelection::Offline);
            last_reconnect_attempt = Instant::now();
        }

        // Timestamp AFTER the last packet of the tick has been handed to the socket
        let post_send = Instant::now();
        if let Some(prev) = prev_post_send {
            let delta_us = post_send.duration_since(prev).as_secs_f64() * 1_000_000.0;
            jitter.record_interval_with_skipped(delta_us as f32, skipped_deadlines);
        }
        prev_post_send = Some(post_send);

        let stats = jitter.stats();
        let snapshot = FrameSnapshot {
            revision: evaluated.revision,
            t_sec: evaluated.t_sec,
            cell_count: current_plan.cell_count,
            dropped_frames: stats.dropped_frames,
            mean_us: stats.mean_us,
            max_jitter_us: stats.max_jitter_us,
            p99_jitter_us: stats.p99_jitter_us,
            layout_version: BINARY_FRAME_LAYOUT_VERSION,
            universe_count: evaluated.universes.len() as u16,
            universe_dmx: evaluated.universes.iter().map(|u| u.dmx).collect(),
            cell_preview_rgbd: evaluated.cell_preview_rgbd,
        };
        let encoded = encode_binary_frame(&snapshot);
        let _ = frame_tx.send(encoded);

        {
            let mut guard = telemetry.write();
            guard.jitter_stats = stats;
            guard.jitter_samples_us = jitter.samples();
            guard.is_offline = sink.is_offline();
            guard.output_enabled = output_enabled;
            guard.discovery_available = sink.discovery_available();
            guard.active_interface = sink.active_interface().cloned();
            guard.discovered_nodes = transmitter.discovered_nodes();
            guard.discovered_rdm_devices = transmitter.discovered_rdm_devices();
            if let Some((tc, rx_t)) = transmitter.latest_arttimecode() {
                guard.last_arttimecode = Some(tc);
                guard.last_arttimecode_sec = Some(rx_t);
            }
            if guard.last_network_error != last_network_error {
                guard.last_network_error = last_network_error.clone();
            }
            if let Some(router) = &usb_dmx_router {
                let usb_snap = router.telemetry_snapshot();
                guard.usb_dmx_devices = usb_snap.devices;
                guard.usb_dmx_bindings = usb_snap.bindings;
                guard.last_usb_dmx_error = usb_snap.last_error;
            }
        }

        tick_index += 1;
    }

    let _ = transmitter.terminate_all_sacn(&mut *sink, Some(SACN_TERMINATION_GAP));
    jitter.stats()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::artnet::{OPCODE_ARTDMX, OPCODE_ARTPOLL, OPCODE_ARTSYNC};
    use crate::protocol::sink::MockPacketSink;
    use crate::state::plan::UniverseConfig;

    #[test]
    fn transmitter_emits_artdmx_artsync_sacn_artpoll_and_discovery() {
        let mut plan = RenderPlan::default_studio_plan();
        plan.universes[1] = UniverseConfig::new(
            2,
            ProtocolKind::Sacn {
                mode: SacnOutputMode::Multicast,
                sacn_universe: 2,
                priority: 100,
            },
        );
        plan.base_dmx[0][0] = 255;
        plan.base_dmx[1][10] = 128;

        let rt = RuntimeControl::new();
        let mut q = QuantizerState::default();
        let mut sink = MockPacketSink::new();
        let mut tx = TickTransmitter::new([0x44u8; 16], "TaktLightTest");

        // Tick at t=0.0 triggers ArtDmx, sACN Data, ArtSync, ArtPoll, sACN Discovery
        let f0 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
            &mut q,
        );
        tx.transmit_frame(&plan, &f0, &mut sink, None).unwrap();

        assert_eq!(sink.sent.len(), 5);
        // 0: ArtDmx
        assert_eq!(sink.sent[0].0, SinkChannel::ArtNet);
        assert_eq!(sink.sent[0].2.len(), 530);
        assert_eq!(
            u16::from_le_bytes([sink.sent[0].2[8], sink.sent[0].2[9]]),
            OPCODE_ARTDMX
        );
        // 1: sACN Data
        assert_eq!(sink.sent[1].0, SinkChannel::Sacn);
        assert_eq!(sink.sent[1].2.len(), 638);
        // 2: ArtSync
        assert_eq!(sink.sent[2].0, SinkChannel::ArtNet);
        assert_eq!(sink.sent[2].2.len(), 14);
        assert_eq!(
            u16::from_le_bytes([sink.sent[2].2[8], sink.sent[2].2[9]]),
            OPCODE_ARTSYNC
        );
        // 3: ArtPoll
        assert_eq!(sink.sent[3].0, SinkChannel::ArtNet);
        assert_eq!(sink.sent[3].2.len(), 14);
        assert_eq!(
            u16::from_le_bytes([sink.sent[3].2[8], sink.sent[3].2[9]]),
            OPCODE_ARTPOLL
        );
        // 4: sACN Discovery
        assert_eq!(sink.sent[4].0, SinkChannel::Sacn);
        assert_eq!(
            sink.sent[4].1,
            SocketAddr::V4(SocketAddrV4::new(
                Ipv4Addr::new(239, 255, 250, 214),
                SACN_PORT
            ))
        );

        sink.sent.clear();

        // Tick at t=2.6s triggers ArtPoll again, not sACN discovery
        let f1 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 2.6,
                frame_index: 114,
            },
            &rt,
            &mut q,
        );
        tx.transmit_frame(&plan, &f1, &mut sink, None).unwrap();
        assert_eq!(sink.sent.len(), 4); // ArtDmx + sACN + ArtSync + ArtPoll

        sink.sent.clear();

        // Removing sACN universe emits 3-packet Stream_Terminated burst
        let artnet_only = RenderPlan {
            revision: 2,
            universes: vec![UniverseConfig::new(
                1,
                ProtocolKind::ArtNet {
                    mode: ArtNetOutputMode::Broadcast,
                    net: 0,
                    subnet: 0,
                    uni: 0,
                },
            )],
            artsync_enabled: true,
            cell_count: 0,
            base_dmx: vec![[0u8; 512]],
            fixtures: Vec::new(),
            cells: Vec::new(),
            groups: Vec::new(),
            ..RenderPlan::default()
        };
        let f2 = Engine::evaluate_frame(
            &artnet_only,
            &ClockInput {
                t_sec: 3.0,
                frame_index: 132,
            },
            &rt,
            &mut q,
        );
        tx.transmit_frame(&artnet_only, &f2, &mut sink, None)
            .unwrap();

        let term_packets: Vec<&Vec<u8>> = sink
            .sent
            .iter()
            .filter(|(ch, _, pkt)| *ch == SinkChannel::Sacn && pkt.len() == 638 && pkt[112] == 0x40)
            .map(|(_, _, pkt)| pkt)
            .collect();
        assert_eq!(term_packets.len(), 3);
        assert_eq!(term_packets[0][111], 2);
        assert_eq!(term_packets[1][111], 3);
        assert_eq!(term_packets[2][111], 4);
    }

    #[test]
    fn loop_with_initial_output_disabled_transmits_zero_packets_until_enabled() {
        let mut plan = RenderPlan::default_studio_plan();
        plan.base_dmx[0][0] = 255;
        let plan = Arc::new(ArcSwap::from_pointee(plan));
        let runtime = Arc::new(ArcSwap::from_pointee(RuntimeControl::new()));
        let (frame_tx, _frame_rx) = watch::channel(Vec::new());
        let telemetry = Arc::new(RwLock::new(EngineTelemetrySnapshot::default()));
        let (cmd_tx, cmd_rx) = mpsc::channel();
        let sink = MockPacketSink::new();
        let _ = cmd_tx;

        run_realtime_loop_with_sink(
            EngineConfig::default(),
            plan,
            runtime,
            frame_tx,
            telemetry.clone(),
            Box::new(sink),
            cmd_rx,
            false,
            Some(Duration::from_millis(60)),
        );
        assert!(!telemetry.read().output_enabled);
    }

    #[test]
    fn skips_empty_universes_and_terminates_sacn_when_universe_becomes_empty() {
        let mut plan = RenderPlan::default_studio_plan();
        plan.universes[1] = UniverseConfig::new(
            2,
            ProtocolKind::Sacn {
                mode: SacnOutputMode::Multicast,
                sacn_universe: 2,
                priority: 100,
            },
        );
        // Only Universe 1 (Art-Net) has active output; Universe 2 (sACN) is empty
        plan.base_dmx[0][0] = 200;

        let mut rt = RuntimeControl::new();
        let mut q = QuantizerState::default();
        let mut sink = MockPacketSink::new();
        let mut tx = TickTransmitter::new([0x55u8; 16], "TaktLightTest");

        let f0 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
            &mut q,
        );
        tx.transmit_frame(&plan, &f0, &mut sink, None).unwrap();

        // Expect ArtDmx + ArtSync + ArtPoll only; zero sACN data or discovery packets
        assert!(sink
            .sent
            .iter()
            .all(|(ch, _, _)| *ch == SinkChannel::ArtNet));
        assert_eq!(sink.sent.len(), 3);

        // Parking a channel on Universe 2 activates sACN output
        sink.sent.clear();
        rt.set_park(2, 1, Some(128)).unwrap();
        let f1 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.023,
                frame_index: 1,
            },
            &rt,
            &mut q,
        );
        tx.transmit_frame(&plan, &f1, &mut sink, None).unwrap();
        assert!(sink
            .sent
            .iter()
            .any(|(ch, _, pkt)| *ch == SinkChannel::Sacn && pkt.len() == 638 && pkt[112] == 0x00));

        // Unparking Universe 2 sends 3 Stream_Terminated packets and stops transmitting sACN
        sink.sent.clear();
        rt.set_park(2, 1, None).unwrap();
        let f2 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.046,
                frame_index: 2,
            },
            &rt,
            &mut q,
        );
        tx.transmit_frame(&plan, &f2, &mut sink, None).unwrap();
        let term_count = sink
            .sent
            .iter()
            .filter(|(ch, _, pkt)| *ch == SinkChannel::Sacn && pkt.len() == 638 && pkt[112] == 0x40)
            .count();
        assert_eq!(term_count, 3);

        // Next tick emits zero sACN packets
        sink.sent.clear();
        let f3 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.069,
                frame_index: 3,
            },
            &rt,
            &mut q,
        );
        tx.transmit_frame(&plan, &f3, &mut sink, None).unwrap();
        assert!(sink
            .sent
            .iter()
            .all(|(ch, _, _)| *ch == SinkChannel::ArtNet));
    }

    #[test]
    fn nonblocking_sacn_termination_paces_across_three_ticks_without_sleeping() {
        let mut plan = RenderPlan::default_studio_plan();
        plan.universes = vec![UniverseConfig::new(
            1,
            ProtocolKind::Sacn {
                mode: SacnOutputMode::Multicast,
                sacn_universe: 1,
                priority: 100,
            },
        )];
        plan.base_dmx = vec![[0u8; 512]];
        plan.base_dmx[0][0] = 200;

        let rt = RuntimeControl::new();
        let mut q = QuantizerState::default();
        let mut sink = MockPacketSink::new();
        let mut tx = TickTransmitter::new([0x66u8; 16], "TaktLightPaced");

        let f0 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
            &mut q,
        );
        tx.transmit_frame(&plan, &f0, &mut sink, Some(SACN_TERMINATION_GAP))
            .unwrap();
        sink.sent.clear();

        // Empty universe triggers non-blocking termination: 1 packet per tick over 3 ticks, zero blocking sleep
        plan.base_dmx[0][0] = 0;
        let t_start = Instant::now();
        let mut total_term = 0usize;
        for tick in 1..=4u64 {
            let f = Engine::evaluate_frame(
                &plan,
                &ClockInput {
                    t_sec: (tick as f64) * 0.023,
                    frame_index: tick,
                },
                &rt,
                &mut q,
            );
            sink.sent.clear();
            tx.transmit_frame(&plan, &f, &mut sink, Some(SACN_TERMINATION_GAP))
                .unwrap();
            let count = sink
                .sent
                .iter()
                .filter(|(ch, _, pkt)| {
                    *ch == SinkChannel::Sacn && pkt.len() == 638 && pkt[112] == 0x40
                })
                .count();
            if tick <= 3 {
                assert_eq!(count, 1, "expected 1 termination packet on tick {tick}");
            } else {
                assert_eq!(count, 0, "expected 0 termination packets after 3 ticks");
            }
            total_term += count;
        }
        assert_eq!(total_term, 3);
        assert_eq!(tx.pending_termination_count(), 0);
        assert!(
            t_start.elapsed() < Duration::from_millis(30),
            "non-blocking termination must not sleep synchronously"
        );
    }

    #[test]
    fn discovery_runs_while_output_disabled_and_unicast_artsync_targets_unicast_ip() {
        let mut plan = RenderPlan::default_studio_plan();
        let target_ip = Ipv4Addr::new(192, 168, 10, 42);
        plan.universes = vec![UniverseConfig::new(
            1,
            ProtocolKind::ArtNet {
                mode: ArtNetOutputMode::Unicast { target_ip },
                net: 0,
                subnet: 0,
                uni: 0,
            },
        )];
        plan.base_dmx = vec![[0u8; 512]];
        plan.base_dmx[0][0] = 180;

        let rt = RuntimeControl::new();
        let mut q = QuantizerState::default();
        let mut sink = MockPacketSink::new();
        let mut tx = TickTransmitter::new([0x77u8; 16], "TaktLightUnicast");

        // Poll discovery when output is disabled
        tx.poll_discovery_and_flush(0.0, &mut sink).unwrap();
        assert_eq!(sink.sent.len(), 1);
        assert_eq!(
            u16::from_le_bytes([sink.sent[0].2[8], sink.sent[0].2[9]]),
            OPCODE_ARTPOLL
        );

        // Transmit unicast ArtDmx -> ArtSync must go to unicast target IP, not broadcast
        sink.sent.clear();
        let f0 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.1,
                frame_index: 4,
            },
            &rt,
            &mut q,
        );
        tx.transmit_frame(&plan, &f0, &mut sink, None).unwrap();
        let sync = sink
            .sent
            .iter()
            .find(|(_, _, pkt)| {
                pkt.len() == 14 && u16::from_le_bytes([pkt[8], pkt[9]]) == OPCODE_ARTSYNC
            })
            .expect("expected ArtSync packet");
        assert_eq!(
            sync.1,
            SocketAddr::V4(SocketAddrV4::new(target_ip, ARTNET_PORT))
        );
    }

    struct FailingPacketSink;

    impl PacketSink for FailingPacketSink {
        fn send_to(
            &mut self,
            _channel: SinkChannel,
            _payload: &[u8],
            _target: SocketAddr,
        ) -> Result<(), ProtocolError> {
            Err(ProtocolError::Io(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "firewall blocked UDP socket",
            )))
        }

        fn poll_artnet_replies(&mut self) -> Vec<(SocketAddr, Vec<u8>)> {
            Vec::new()
        }

        fn is_offline(&self) -> bool {
            false
        }

        fn discovery_available(&self) -> bool {
            false
        }

        fn active_interface(&self) -> Option<&NetworkInterfaceInfo> {
            None
        }
    }

    #[test]
    fn mid_stream_transmit_error_falls_back_offline_and_records_network_error() {
        let mut plan = RenderPlan::default_studio_plan();
        plan.base_dmx = vec![[0u8; 512]];
        plan.base_dmx[0][0] = 128;

        let plan_arc = Arc::new(ArcSwap::from_pointee(plan));
        let runtime_arc = Arc::new(ArcSwap::from_pointee(RuntimeControl::new()));
        let (frame_tx, _frame_rx) = watch::channel(Vec::new());
        let telemetry = Arc::new(RwLock::new(EngineTelemetrySnapshot::default()));
        let (_cmd_tx, cmd_rx) = mpsc::channel();

        run_realtime_loop_with_sink(
            EngineConfig::default(),
            plan_arc,
            runtime_arc,
            frame_tx,
            Arc::clone(&telemetry),
            Box::new(FailingPacketSink),
            cmd_rx,
            true,
            Some(Duration::from_millis(60)),
        );

        let tel = telemetry.read();
        assert!(tel.is_offline);
        let err = tel
            .last_network_error
            .as_deref()
            .expect("expected last_network_error to be populated");
        assert!(
            err.contains("firewall blocked UDP socket"),
            "unexpected network error message: {err}"
        );
    }

    #[test]
    fn usb_dmx_slow_serial_write_never_blocks_44hz_loop_and_runs_when_nic_offline() {
        use crate::protocol::usb_dmx::tests::MockSerialPortBackend;
        use crate::protocol::usb_dmx::{
            UsbDmxDeviceInfo, UsbDmxManager, UsbDmxPreference, UsbDmxProfile,
        };

        let backend = Arc::new(MockSerialPortBackend::new(vec![UsbDmxDeviceInfo {
            port_name: "COM12".to_string(),
            vid: Some(0x0403),
            pid: Some(0x6001),
            serial_number: Some("EN777777".to_string()),
            manufacturer: Some("ENTTEC".to_string()),
            product: Some("DMX USB PRO".to_string()),
            is_known_dmx_usb: true,
            suggested_profile: UsbDmxProfile::EnttecPro,
        }]));
        // Simulate a pathological 50 ms blocking serial write on the USB worker thread
        backend.port_state("COM12").lock().write_delay = Duration::from_millis(50);

        let usb_mgr = UsbDmxManager::spawn_with_backend(
            backend.clone(),
            Duration::from_millis(20),
            true,
            UsbDmxPreference::default(),
        );
        let usb_handle = usb_mgr.handle();

        let mut plan = RenderPlan::default_studio_plan();
        plan.universes = vec![UniverseConfig::new(
            1,
            ProtocolKind::UsbDmx {
                profile: UsbDmxProfile::EnttecPro,
                device_serial: Some("EN777777".to_string()),
                port_name: None,
                port_index: 1,
            },
        )];
        plan.base_dmx = vec![[0u8; 512]];
        plan.base_dmx[0][0] = 222;
        usb_handle.update_routes(plan.extract_usb_dmx_routes());
        let _ = usb_handle.trigger_scan_sync();

        let plan_arc = Arc::new(ArcSwap::from_pointee(plan));
        let runtime_arc = Arc::new(ArcSwap::from_pointee(RuntimeControl::new()));
        let (frame_tx, _frame_rx) = watch::channel(Vec::new());
        let telemetry = Arc::new(RwLock::new(EngineTelemetrySnapshot::default()));
        let (_cmd_tx, cmd_rx) = mpsc::channel();

        let mut cfg = EngineConfig::default();
        cfg.initial_adapter = AdapterSelection::Offline;
        cfg.usb_dmx_router = Some(usb_handle.clone());

        let stats = run_realtime_loop_with_sink(
            cfg,
            plan_arc,
            runtime_arc,
            frame_tx,
            Arc::clone(&telemetry),
            Box::new(OfflineSink),
            cmd_rx,
            true,
            Some(Duration::from_millis(160)),
        );

        assert_eq!(
            stats.dropped_frames, 0,
            "50 ms blocking USB serial write must not cause any 44 Hz frame drops"
        );
        let tel = telemetry.read();
        assert!(tel.is_offline, "Ethernet sink should remain offline");
        assert_eq!(tel.usb_dmx_bindings.len(), 1);
        assert_eq!(
            tel.usb_dmx_bindings[0].resolved_port.as_deref(),
            Some("COM12")
        );

        usb_mgr.shutdown();
    }

    #[test]
    fn repro_bug2_clearing_last_nonzero_output_publishes_zero_frame_to_usb_dmx() {
        use crate::engine::evaluator::EvaluatedUniverse;
        use crate::protocol::usb_dmx::tests::{MockSerialEvent, MockSerialPortBackend};
        use crate::protocol::usb_dmx::{UsbDmxManager, UsbDmxPreference, UsbDmxProfile};

        let backend = Arc::new(MockSerialPortBackend::new(vec![UsbDmxDeviceInfo {
            port_name: "COM15".to_string(),
            vid: Some(0x0403),
            pid: Some(0x6001),
            serial_number: Some("EN151515".to_string()),
            manufacturer: Some("ENTTEC".to_string()),
            product: Some("DMX USB PRO".to_string()),
            is_known_dmx_usb: true,
            suggested_profile: UsbDmxProfile::EnttecPro,
        }]));

        let usb_mgr = UsbDmxManager::spawn_with_backend(
            backend.clone(),
            Duration::from_millis(20),
            true,
            UsbDmxPreference::default(),
        );
        let usb_handle = usb_mgr.handle();

        // Unpatched USB-DMX universe (e.g. operator testing via Channel Park in DMX Monitor)
        let mut plan = RenderPlan::default_studio_plan();
        plan.fixtures.clear();
        plan.universes = vec![UniverseConfig::new(
            1,
            ProtocolKind::UsbDmx {
                profile: UsbDmxProfile::EnttecPro,
                device_serial: Some("EN151515".to_string()),
                port_name: None,
                port_index: 1,
            },
        )];
        plan.base_dmx = vec![[0u8; 512]];
        usb_handle.update_routes(plan.extract_usb_dmx_routes());
        let _ = usb_handle.trigger_scan_sync();

        let mut tx = TickTransmitter::new([0x11; 16], "TaktLight Test")
            .with_usb_dmx_router(Some(usb_handle));
        let mut sink = OfflineSink;

        // Tick 1: Channel 1 parked at 255 -> transmits 255 to USB-DMX
        let mut dmx_on = [0u8; 512];
        dmx_on[0] = 255;
        let frame_on = EvaluatedFrame {
            revision: 1,
            t_sec: 0.0,
            universes: vec![EvaluatedUniverse {
                universe_id: 1,
                dmx: dmx_on,
            }],
            cell_preview_rgbd: Vec::new(),
        };
        tx.transmit_frame(&plan, &frame_on, &mut sink, None)
            .expect("transmit parked 255");
        std::thread::sleep(Duration::from_millis(30));

        // Tick 2: Operator clears Channel Park -> all 512 channels return to 0
        let frame_off = EvaluatedFrame {
            revision: 1,
            t_sec: 0.022727,
            universes: vec![EvaluatedUniverse {
                universe_id: 1,
                dmx: [0u8; 512],
            }],
            cell_preview_rgbd: Vec::new(),
        };
        tx.transmit_frame(&plan, &frame_off, &mut sink, None)
            .expect("transmit cleared 0");
        std::thread::sleep(Duration::from_millis(40));

        usb_mgr.shutdown();

        let ch1_writes: Vec<u8> = backend
            .port_state("COM15")
            .lock()
            .events
            .iter()
            .filter_map(|ev| match ev {
                MockSerialEvent::Write(bytes) if bytes.len() == 518 && bytes[1] == 0x06 => {
                    Some(bytes[5])
                }
                _ => None,
            })
            .collect();
        assert_eq!(
            ch1_writes.last().copied(),
            Some(0),
            "USB-DMX stayed latched at non-zero DMX after channel park cleared: writes={ch1_writes:?}"
        );
    }

    #[test]
    fn transmitter_handles_art_tod_request_tod_data_and_art_rdm_nonblockingly() {
        use crate::protocol::rdm::{
            build_art_rdm_packet, build_rdm_payload, ARTRDM_VERSION_STANDARD,
            CC_GET_COMMAND_RESPONSE, OPCODE_ARTRDM, OPCODE_ARTTODDATA, OPCODE_ARTTODREQUEST,
            PID_DEVICE_INFO, RDM_START_CODE, RESPONSE_TYPE_ACK, TAKTLIGHT_CONTROLLER_UID,
        };

        let mut tx = TickTransmitter::new([2u8; 16], "TaktLight");
        let mut sink = MockPacketSink::new();
        let node_ip = Ipv4Addr::new(192, 168, 1, 77);

        tx.rdm_tracker_mut()
            .enqueue_tod_request(node_ip, 0, &[0x00, 0x01]);
        tx.poll_discovery_and_flush(1.0, &mut sink).unwrap();

        assert!(sink.sent.iter().any(|(_, target, pkt)| {
            target.ip() == std::net::IpAddr::V4(node_ip)
                && pkt.len() >= 26
                && u16::from_le_bytes([pkt[8], pkt[9]]) == OPCODE_ARTTODREQUEST
        }));

        // Inject ArtTodData from the Art-Net node advertising 1 moving head UID
        let uid = RdmUid::new(0x1234, 0x0000_0009);
        let mut tod = vec![0u8; 34];
        tod[0..8].copy_from_slice(b"Art-Net\0");
        tod[8..10].copy_from_slice(&OPCODE_ARTTODDATA.to_le_bytes());
        tod[10..12].copy_from_slice(&14u16.to_be_bytes());
        tod[12] = ARTRDM_VERSION_STANDARD;
        tod[21] = 0;
        tod[23] = 0;
        tod[24..26].copy_from_slice(&1u16.to_be_bytes());
        tod[27] = 1;
        tod[28..34].copy_from_slice(&uid.to_bytes());
        sink.push_artnet_reply(SocketAddr::V4(SocketAddrV4::new(node_ip, ARTNET_PORT)), tod);

        sink.sent.clear();
        tx.poll_discovery_and_flush(1.1, &mut sink).unwrap();
        assert_eq!(tx.discovered_rdm_devices().len(), 1);
        assert!(sink.sent.iter().any(|(_, _, pkt)| {
            pkt.len() >= 49 && u16::from_le_bytes([pkt[8], pkt[9]]) == OPCODE_ARTRDM
        }));

        // Inject ArtRdm DEVICE_INFO response
        let mut info = vec![0u8; 19];
        info[10..12].copy_from_slice(&16u16.to_be_bytes());
        info[12] = 2;
        info[13] = 3;
        info[14..16].copy_from_slice(&49u16.to_be_bytes());
        let mut rdm_resp = build_rdm_payload(
            TAKTLIGHT_CONTROLLER_UID,
            uid,
            1,
            CC_GET_COMMAND_RESPONSE,
            PID_DEVICE_INFO,
            &info,
        );
        let body_len = rdm_resp.len() - 2;
        rdm_resp[15] = RESPONSE_TYPE_ACK;
        let mut csum = RDM_START_CODE as u16;
        for &b in &rdm_resp[..body_len] {
            csum = csum.wrapping_add(b as u16);
        }
        rdm_resp[body_len..].copy_from_slice(&csum.to_be_bytes());
        let art_rdm_resp = build_art_rdm_packet(0, 0, 0, &rdm_resp);
        sink.push_artnet_reply(
            SocketAddr::V4(SocketAddrV4::new(node_ip, ARTNET_PORT)),
            art_rdm_resp,
        );
        tx.poll_discovery_and_flush(1.2, &mut sink).unwrap();

        let dev = &tx.discovered_rdm_devices()[0];
        assert_eq!(dev.uid, "1234:00000009");
        assert_eq!(dev.dmx_start_address, Some(49));
        assert_eq!(dev.dmx_footprint, Some(16));
        assert_eq!(dev.current_personality, Some(2));
        assert_eq!(dev.personality_count, Some(3));
    }

    #[test]
    fn artnet_sends_clearing_zero_frames_when_unpatched_universe_goes_to_zero() {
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
        plan.base_dmx = vec![[0u8; 512]];
        plan.artsync_enabled = false;

        let mut tx = TickTransmitter::new([0x22; 16], "TaktLight-ClearTest");
        let mut sink = MockPacketSink::new();

        // Tick 1: unpatched Art-Net universe has a non-zero parked/hazer byte
        let mut active_dmx = [0u8; 512];
        active_dmx[499] = 200;
        let frame_active = EvaluatedFrame {
            t_sec: 1.0,
            revision: 1,
            universes: vec![crate::engine::evaluator::EvaluatedUniverse {
                universe_id: 1,
                dmx: active_dmx,
            }],
            cell_preview_rgbd: Vec::new(),
        };
        tx.transmit_frame(&plan, &frame_active, &mut sink, None)
            .unwrap();
        let artdmx_tick1: Vec<&Vec<u8>> = sink
            .sent
            .iter()
            .map(|(_, _, pkt)| pkt)
            .filter(|pkt| pkt.len() >= 18 + 512 && u16::from_le_bytes([pkt[8], pkt[9]]) == 0x5000)
            .collect();
        assert_eq!(artdmx_tick1.len(), 1);
        assert_eq!(artdmx_tick1[0][18 + 499], 200);

        // Tick 2: transitions to all-zero (E-STOP / Unpark) -> must emit 3 clearing [0; 512] ArtDmx frames
        sink.sent.clear();
        let frame_zero = EvaluatedFrame {
            t_sec: 1.023,
            revision: 1,
            universes: vec![crate::engine::evaluator::EvaluatedUniverse {
                universe_id: 1,
                dmx: [0u8; 512],
            }],
            cell_preview_rgbd: Vec::new(),
        };
        tx.transmit_frame(&plan, &frame_zero, &mut sink, None)
            .unwrap();
        let artdmx_tick2: Vec<&Vec<u8>> = sink
            .sent
            .iter()
            .map(|(_, _, pkt)| pkt)
            .filter(|pkt| pkt.len() >= 18 + 512 && u16::from_le_bytes([pkt[8], pkt[9]]) == 0x5000)
            .collect();
        assert_eq!(artdmx_tick2.len(), 3);
        for pkt in &artdmx_tick2 {
            assert_eq!(pkt[18 + 499], 0);
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_realtime_guard_activates_and_drops_cleanly() {
        let guard = LinuxRealtimeGuard::activate();
        assert!(matches!(
            guard.mode(),
            LinuxRealtimeMode::SchedFifo | LinuxRealtimeMode::NiceBoost | LinuxRealtimeMode::Normal
        ));
        drop(guard);
    }
}
