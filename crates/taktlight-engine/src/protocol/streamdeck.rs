use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

pub const ELGATO_VENDOR_ID: u16 = 0x0FD9;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum StreamDeckModel {
    Mini,
    Original,
    Mk2,
    Xl,
    Plus,
}

impl StreamDeckModel {
    pub fn from_product_id(pid: u16) -> Option<Self> {
        match pid {
            0x0063 | 0x0090 => Some(Self::Mini),
            0x0060 | 0x006D => Some(Self::Original),
            0x0080 | 0x00A5 => Some(Self::Mk2),
            0x006C | 0x008F => Some(Self::Xl),
            0x0084 => Some(Self::Plus),
            _ => None,
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Mini => "Stream Deck Mini",
            Self::Original => "Stream Deck",
            Self::Mk2 => "Stream Deck MK.2",
            Self::Xl => "Stream Deck XL",
            Self::Plus => "Stream Deck +",
        }
    }

    pub fn grid_dims(self) -> (u8, u8) {
        match self {
            Self::Mini => (3, 2),
            Self::Original | Self::Mk2 => (5, 3),
            Self::Xl => (8, 4),
            Self::Plus => (4, 2),
        }
    }

    pub fn key_count(self) -> usize {
        let (cols, rows) = self.grid_dims();
        (cols as usize) * (rows as usize)
    }

    pub fn dial_count(self) -> usize {
        match self {
            Self::Plus => 4,
            _ => 0,
        }
    }

    pub fn icon_size_px(self) -> u16 {
        match self {
            Self::Mini => 80,
            Self::Original | Self::Mk2 => 72,
            Self::Xl => 96,
            Self::Plus => 120,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct StreamDeckDeviceInfo {
    pub path: String,
    pub serial: String,
    pub model: StreamDeckModel,
    pub key_count: usize,
    pub dial_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct StreamDeckConfig {
    pub enabled: bool,
    pub brightness: u8,
    pub active_page: u16,
    #[serde(default)]
    pub preferred_serial: Option<String>,
}

impl Default for StreamDeckConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            brightness: 75,
            active_page: 0,
            preferred_serial: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct StreamDeckStatus {
    pub enabled: bool,
    pub connected: bool,
    pub active_page: u16,
    pub brightness: u8,
    pub connected_device: Option<StreamDeckDeviceInfo>,
    pub detected_devices: Vec<StreamDeckDeviceInfo>,
    pub last_event: Option<String>,
    pub last_error: Option<String>,
}

impl Default for StreamDeckStatus {
    fn default() -> Self {
        Self {
            enabled: false,
            connected: false,
            active_page: 0,
            brightness: 75,
            connected_device: None,
            detected_devices: Vec::new(),
            last_event: None,
            last_error: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StreamDeckEvent {
    KeyPress { key_index: usize, page: u16 },
    KeyRelease { key_index: usize, page: u16 },
    DialRotate { dial_index: usize, delta: i8 },
    DialPress { dial_index: usize },
    DialRelease { dial_index: usize },
    PageChanged { page: u16 },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StreamDeckKeyVisual {
    pub key_index: usize,
    pub label: String,
    pub rgb: [u8; 3],
    pub active: bool,
}

/// Renders a compact solid + border RGB888 icon buffer for a Stream Deck button.
/// Active keys receive a bright high-contrast outer frame so operators can read
/// active scenes cleanly on stage even in dim lighting.
pub fn render_key_rgb_tile(size: u16, rgb: [u8; 3], active: bool) -> Vec<u8> {
    let s = (size as usize).clamp(16, 128);
    let mut buf = vec![0u8; s * s * 3];
    let border = (s / 10).max(3);
    let fill = if active {
        rgb
    } else {
        [rgb[0] / 3, rgb[1] / 3, rgb[2] / 3]
    };
    let frame = if active {
        [242, 246, 251]
    } else {
        [rgb[0] / 2, rgb[1] / 2, rgb[2] / 2]
    };
    for y in 0..s {
        for x in 0..s {
            let is_border = x < border || x >= s - border || y < border || y >= s - border;
            let px = if is_border { frame } else { fill };
            let off = (y * s + x) * 3;
            buf[off] = px[0];
            buf[off + 1] = px[1];
            buf[off + 2] = px[2];
        }
    }
    buf
}

/// Decodes raw HID input reports for Elgato Stream Deck models into discrete events.
/// Supports both MK.2/XL/Plus (`0x01, 0x00, count, 0x00, states...`) and Mini/Original
/// (`0x01, states...`) key reports, plus Stream Deck+ rotary encoder reports (`0x01, 0x03, ...`).
pub fn decode_hid_report(
    model: StreamDeckModel,
    report: &[u8],
    prev_keys: &mut Vec<bool>,
    prev_dials: &mut Vec<bool>,
    page: u16,
) -> Vec<StreamDeckEvent> {
    let key_count = model.key_count();
    if prev_keys.len() != key_count {
        prev_keys.resize(key_count, false);
    }
    let dial_count = model.dial_count();
    if prev_dials.len() != dial_count {
        prev_dials.resize(dial_count, false);
    }

    let mut events = Vec::new();
    if report.is_empty() {
        return events;
    }

    // Stream Deck+ rotary dial report: [0x01, 0x03, 0x05, 0x00, sub_type, d0, d1, d2, d3]
    // sub_type 0x00 = press states, 0x01 = signed rotation deltas
    if model == StreamDeckModel::Plus && report.len() >= 9 && report[0] == 0x01 && report[1] == 0x03
    {
        match report[4] {
            0x00 => {
                for dial_idx in 0..dial_count {
                    let pressed = report[5 + dial_idx] != 0;
                    if pressed != prev_dials[dial_idx] {
                        prev_dials[dial_idx] = pressed;
                        events.push(if pressed {
                            StreamDeckEvent::DialPress {
                                dial_index: dial_idx,
                            }
                        } else {
                            StreamDeckEvent::DialRelease {
                                dial_index: dial_idx,
                            }
                        });
                    }
                }
            }
            0x01 => {
                for dial_idx in 0..dial_count {
                    let delta = report[5 + dial_idx] as i8;
                    if delta != 0 {
                        events.push(StreamDeckEvent::DialRotate {
                            dial_index: dial_idx,
                            delta,
                        });
                    }
                }
            }
            _ => {}
        }
        return events;
    }

    let offset = match model {
        StreamDeckModel::Original | StreamDeckModel::Mini => 1,
        StreamDeckModel::Mk2 | StreamDeckModel::Xl | StreamDeckModel::Plus => 4,
    };

    if report.len() < offset + key_count {
        return events;
    }

    for (idx, state_slot) in prev_keys.iter_mut().enumerate() {
        let pressed = report[offset + idx] != 0;
        if pressed != *state_slot {
            *state_slot = pressed;
            events.push(if pressed {
                StreamDeckEvent::KeyPress {
                    key_index: idx,
                    page,
                }
            } else {
                StreamDeckEvent::KeyRelease {
                    key_index: idx,
                    page,
                }
            });
        }
    }
    events
}

/// Builds a Stream Deck feature report to set hardware backlight brightness (`0..=100`).
pub fn build_brightness_feature_report(model: StreamDeckModel, brightness: u8) -> Vec<u8> {
    let pct = brightness.min(100);
    match model {
        StreamDeckModel::Original | StreamDeckModel::Mini => {
            let mut pkt = vec![0u8; 17];
            pkt[0] = 0x05;
            pkt[1] = 0x55;
            pkt[2] = 0xAA;
            pkt[3] = 0xD1;
            pkt[4] = 0x01;
            pkt[5] = pct;
            pkt
        }
        StreamDeckModel::Mk2 | StreamDeckModel::Xl | StreamDeckModel::Plus => {
            let mut pkt = vec![0u8; 32];
            pkt[0] = 0x03;
            pkt[1] = 0x08;
            pkt[2] = pct;
            pkt
        }
    }
}

/// Builds a Stream Deck reset / screen-clear feature report sent on clean shutdown.
pub fn build_reset_feature_report(model: StreamDeckModel) -> Vec<u8> {
    match model {
        StreamDeckModel::Original | StreamDeckModel::Mini => {
            let mut pkt = vec![0u8; 17];
            pkt[0] = 0x0B;
            pkt[1] = 0x63;
            pkt
        }
        StreamDeckModel::Mk2 | StreamDeckModel::Xl | StreamDeckModel::Plus => {
            let mut pkt = vec![0u8; 32];
            pkt[0] = 0x03;
            pkt[1] = 0x02;
            pkt
        }
    }
}

pub trait StreamDeckDeviceHandle: Send {
    fn info(&self) -> StreamDeckDeviceInfo;
    fn read_report(&mut self, timeout: Duration) -> Result<Option<Vec<u8>>, String>;
    fn write_feature_report(&mut self, data: &[u8]) -> Result<(), String>;
    fn write_key_tile(
        &mut self,
        key_index: usize,
        rgb: [u8; 3],
        active: bool,
    ) -> Result<(), String>;
}

pub trait StreamDeckTransport: Send + Sync {
    fn enumerate(&self) -> Vec<StreamDeckDeviceInfo>;
    fn open(&self, path: &str) -> Result<Box<dyn StreamDeckDeviceHandle>, String>;
}

/// Zero-C-system-dep OS HID discovery transport.
/// On Linux, inspects `/sys/class/hidraw/*/device/uevent` for Elgato VID `0x0FD9`
/// and opens `/dev/hidraw*` directly without requiring `libudev-dev` or `libhidapi-dev`.
/// On Windows/macOS, enumerates safely without failing when no Stream Deck is attached.
#[derive(Debug, Default)]
pub struct OsStreamDeckTransport;

#[cfg(target_os = "linux")]
struct LinuxHidrawHandle {
    info: StreamDeckDeviceInfo,
    file: std::fs::File,
}

#[cfg(target_os = "linux")]
impl StreamDeckDeviceHandle for LinuxHidrawHandle {
    fn info(&self) -> StreamDeckDeviceInfo {
        self.info.clone()
    }

    fn read_report(&mut self, _timeout: Duration) -> Result<Option<Vec<u8>>, String> {
        use std::io::Read;
        let mut buf = [0u8; 512];
        match self.file.read(&mut buf) {
            Ok(n) if n > 0 => Ok(Some(buf[..n].to_vec())),
            Ok(_) => Ok(None),
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => Ok(None),
            Err(e) => Err(format!("HID read error: {e}")),
        }
    }

    fn write_feature_report(&mut self, data: &[u8]) -> Result<(), String> {
        use std::io::Write;
        self.file
            .write_all(data)
            .map_err(|e| format!("HID write error: {e}"))
    }

    fn write_key_tile(
        &mut self,
        _key_index: usize,
        _rgb: [u8; 3],
        _active: bool,
    ) -> Result<(), String> {
        Ok(())
    }
}

impl StreamDeckTransport for OsStreamDeckTransport {
    fn enumerate(&self) -> Vec<StreamDeckDeviceInfo> {
        #[cfg(target_os = "linux")]
        {
            let mut found = Vec::new();
            let Ok(entries) = std::fs::read_dir("/sys/class/hidraw") else {
                return found;
            };
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                let uevent_path = entry.path().join("device/uevent");
                let Ok(uevent) = std::fs::read_to_string(uevent_path) else {
                    continue;
                };
                let mut vid_pid: Option<(u16, u16)> = None;
                let mut serial = name.clone();
                for line in uevent.lines() {
                    if let Some(rest) = line.strip_prefix("HID_ID=") {
                        let parts: Vec<&str> = rest.split(':').collect();
                        if parts.len() == 3 {
                            if let (Ok(v), Ok(p)) = (
                                u16::from_str_radix(parts[1].trim_start_matches('0'), 16),
                                u16::from_str_radix(parts[2].trim_start_matches('0'), 16),
                            ) {
                                vid_pid = Some((v, p));
                            }
                        }
                    } else if let Some(rest) = line.strip_prefix("HID_UNIQ=") {
                        if !rest.trim().is_empty() {
                            serial = rest.trim().to_string();
                        }
                    }
                }
                if let Some((ELGATO_VENDOR_ID, pid)) = vid_pid {
                    if let Some(model) = StreamDeckModel::from_product_id(pid) {
                        found.push(StreamDeckDeviceInfo {
                            path: format!("/dev/{name}"),
                            serial,
                            model,
                            key_count: model.key_count(),
                            dial_count: model.dial_count(),
                        });
                    }
                }
            }
            found
        }
        #[cfg(not(target_os = "linux"))]
        {
            Vec::new()
        }
    }

    fn open(&self, path: &str) -> Result<Box<dyn StreamDeckDeviceHandle>, String> {
        #[cfg(target_os = "linux")]
        {
            use std::os::unix::fs::OpenOptionsExt;
            let info = self
                .enumerate()
                .into_iter()
                .find(|d| d.path == path)
                .ok_or_else(|| format!("Stream Deck device not found at {path}"))?;
            let file = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .custom_flags(libc::O_NONBLOCK)
                .open(path)
                .map_err(|e| format!("Failed to open {path} (check udev permissions): {e}"))?;
            Ok(Box::new(LinuxHidrawHandle { info, file }))
        }
        #[cfg(not(target_os = "linux"))]
        {
            Err(format!("No attached Stream Deck HID device at {path}"))
        }
    }
}

pub type StreamDeckCallback = Arc<dyn Fn(StreamDeckEvent) + Send + Sync>;

/// Manages direct USB Stream Deck communication on a dedicated background thread
/// (`taktlight-streamdeck`) so HID I/O never blocks the 44 Hz real-time DMX engine.
pub struct StreamDeckManager {
    transport: Arc<dyn StreamDeckTransport>,
    config: Arc<Mutex<StreamDeckConfig>>,
    status: Arc<Mutex<StreamDeckStatus>>,
    pending_visuals: Arc<Mutex<Vec<StreamDeckKeyVisual>>>,
    stop_flag: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
}

impl StreamDeckManager {
    pub fn new(transport: Arc<dyn StreamDeckTransport>) -> Self {
        let detected = transport.enumerate();
        let mut status = StreamDeckStatus::default();
        status.detected_devices = detected;
        Self {
            transport,
            config: Arc::new(Mutex::new(StreamDeckConfig::default())),
            status: Arc::new(Mutex::new(status)),
            pending_visuals: Arc::new(Mutex::new(Vec::new())),
            stop_flag: Arc::new(AtomicBool::new(false)),
            worker: None,
        }
    }

    pub fn new_os() -> Self {
        Self::new(Arc::new(OsStreamDeckTransport))
    }

    pub fn status(&self) -> StreamDeckStatus {
        self.status.lock().clone()
    }

    pub fn config(&self) -> StreamDeckConfig {
        self.config.lock().clone()
    }

    pub fn update_visuals(&self, visuals: Vec<StreamDeckKeyVisual>) {
        *self.pending_visuals.lock() = visuals;
    }

    pub fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::Release);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
        let mut st = self.status.lock();
        st.connected = false;
        st.connected_device = None;
    }

    pub fn configure(
        &mut self,
        mut next_cfg: StreamDeckConfig,
        on_event: StreamDeckCallback,
    ) -> StreamDeckStatus {
        next_cfg.brightness = next_cfg.brightness.min(100);
        self.stop();
        *self.config.lock() = next_cfg.clone();

        let detected = self.transport.enumerate();
        {
            let mut st = self.status.lock();
            st.enabled = next_cfg.enabled;
            st.active_page = next_cfg.active_page;
            st.brightness = next_cfg.brightness;
            st.detected_devices = detected;
            st.last_error = None;
        }

        if !next_cfg.enabled {
            return self.status();
        }

        let stop_flag = Arc::new(AtomicBool::new(false));
        self.stop_flag = Arc::clone(&stop_flag);
        let transport = Arc::clone(&self.transport);
        let config_arc = Arc::clone(&self.config);
        let status_arc = Arc::clone(&self.status);
        let visuals_arc = Arc::clone(&self.pending_visuals);

        let handle = std::thread::Builder::new()
            .name("taktlight-streamdeck".to_string())
            .spawn(move || {
                let mut active_dev: Option<Box<dyn StreamDeckDeviceHandle>> = None;
                let mut prev_keys: Vec<bool> = Vec::new();
                let mut prev_dials: Vec<bool> = Vec::new();
                let mut last_probe = std::time::Instant::now() - Duration::from_secs(5);

                while !stop_flag.load(Ordering::Acquire) {
                    let cfg = config_arc.lock().clone();
                    if active_dev.is_none() && last_probe.elapsed() >= Duration::from_millis(500) {
                        last_probe = std::time::Instant::now();
                        let devices = transport.enumerate();
                        let chosen = cfg
                            .preferred_serial
                            .as_deref()
                            .and_then(|ser| devices.iter().find(|d| d.serial == ser))
                            .or_else(|| devices.first())
                            .cloned();
                        {
                            let mut st = status_arc.lock();
                            st.detected_devices = devices;
                        }
                        if let Some(dev_info) = chosen {
                            match transport.open(&dev_info.path) {
                                Ok(mut dev) => {
                                    let b_pkt = build_brightness_feature_report(
                                        dev_info.model,
                                        cfg.brightness,
                                    );
                                    let _ = dev.write_feature_report(&b_pkt);
                                    prev_keys.clear();
                                    prev_dials.clear();
                                    let mut st = status_arc.lock();
                                    st.connected = true;
                                    st.connected_device = Some(dev_info);
                                    st.last_error = None;
                                    active_dev = Some(dev);
                                }
                                Err(err) => {
                                    let mut st = status_arc.lock();
                                    st.connected = false;
                                    st.connected_device = None;
                                    st.last_error = Some(err);
                                }
                            }
                        }
                    }

                    if let Some(dev) = active_dev.as_mut() {
                        let model = dev.info().model;
                        // Flush any queued button visuals
                        let visuals = {
                            let mut guard = visuals_arc.lock();
                            if guard.is_empty() {
                                Vec::new()
                            } else {
                                std::mem::take(&mut *guard)
                            }
                        };
                        for v in visuals {
                            let _ = dev.write_key_tile(v.key_index, v.rgb, v.active);
                        }

                        match dev.read_report(Duration::from_millis(20)) {
                            Ok(Some(report)) => {
                                let events = decode_hid_report(
                                    model,
                                    &report,
                                    &mut prev_keys,
                                    &mut prev_dials,
                                    cfg.active_page,
                                );
                                for ev in events {
                                    status_arc.lock().last_event = Some(format!("{ev:?}"));
                                    on_event(ev);
                                }
                            }
                            Ok(None) => {
                                std::thread::sleep(Duration::from_millis(10));
                            }
                            Err(err) => {
                                let mut st = status_arc.lock();
                                st.connected = false;
                                st.connected_device = None;
                                st.last_error = Some(err);
                                active_dev = None;
                            }
                        }
                    } else {
                        std::thread::sleep(Duration::from_millis(40));
                    }
                }

                // Cleanly reset/darken hardware screen on disconnect/shutdown
                if let Some(mut dev) = active_dev.take() {
                    let reset_pkt = build_reset_feature_report(dev.info().model);
                    let _ = dev.write_feature_report(&reset_pkt);
                }
            })
            .ok();

        self.worker = handle;
        self.status()
    }
}

impl Drop for StreamDeckManager {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    struct MockHandle {
        info: StreamDeckDeviceInfo,
        reports: Arc<Mutex<VecDeque<Vec<u8>>>>,
        written_features: Arc<Mutex<Vec<Vec<u8>>>>,
        written_tiles: Arc<Mutex<Vec<(usize, [u8; 3], bool)>>>,
    }

    impl StreamDeckDeviceHandle for MockHandle {
        fn info(&self) -> StreamDeckDeviceInfo {
            self.info.clone()
        }

        fn read_report(&mut self, _timeout: Duration) -> Result<Option<Vec<u8>>, String> {
            Ok(self.reports.lock().pop_front())
        }

        fn write_feature_report(&mut self, data: &[u8]) -> Result<(), String> {
            self.written_features.lock().push(data.to_vec());
            Ok(())
        }

        fn write_key_tile(
            &mut self,
            key_index: usize,
            rgb: [u8; 3],
            active: bool,
        ) -> Result<(), String> {
            self.written_tiles.lock().push((key_index, rgb, active));
            Ok(())
        }
    }

    struct MockTransport {
        info: StreamDeckDeviceInfo,
        reports: Arc<Mutex<VecDeque<Vec<u8>>>>,
        written_features: Arc<Mutex<Vec<Vec<u8>>>>,
        written_tiles: Arc<Mutex<Vec<(usize, [u8; 3], bool)>>>,
    }

    impl StreamDeckTransport for MockTransport {
        fn enumerate(&self) -> Vec<StreamDeckDeviceInfo> {
            vec![self.info.clone()]
        }

        fn open(&self, path: &str) -> Result<Box<dyn StreamDeckDeviceHandle>, String> {
            if path != self.info.path {
                return Err("not found".into());
            }
            Ok(Box::new(MockHandle {
                info: self.info.clone(),
                reports: Arc::clone(&self.reports),
                written_features: Arc::clone(&self.written_features),
                written_tiles: Arc::clone(&self.written_tiles),
            }))
        }
    }

    #[test]
    fn decodes_mk2_key_press_release_and_plus_rotary_dials() {
        let mut prev_keys = Vec::new();
        let mut prev_dials = Vec::new();

        // MK.2 key #2 pressed
        let mut r1 = vec![0u8; 19];
        r1[0] = 0x01;
        r1[4 + 2] = 1;
        let evs1 = decode_hid_report(
            StreamDeckModel::Mk2,
            &r1,
            &mut prev_keys,
            &mut prev_dials,
            1,
        );
        assert_eq!(
            evs1,
            vec![StreamDeckEvent::KeyPress {
                key_index: 2,
                page: 1
            }]
        );

        // MK.2 key #2 released
        let r2 = vec![0u8; 19];
        let evs2 = decode_hid_report(
            StreamDeckModel::Mk2,
            &r2,
            &mut prev_keys,
            &mut prev_dials,
            1,
        );
        assert_eq!(
            evs2,
            vec![StreamDeckEvent::KeyRelease {
                key_index: 2,
                page: 1
            }]
        );

        // Stream Deck+ dial 0 rotated +2, dial 3 rotated -1
        let mut pk2 = Vec::new();
        let mut pd2 = Vec::new();
        let r_dial = vec![0x01, 0x03, 0x05, 0x00, 0x01, 2, 0, 0, (-1i8) as u8];
        let evs_d = decode_hid_report(StreamDeckModel::Plus, &r_dial, &mut pk2, &mut pd2, 0);
        assert_eq!(
            evs_d,
            vec![
                StreamDeckEvent::DialRotate {
                    dial_index: 0,
                    delta: 2
                },
                StreamDeckEvent::DialRotate {
                    dial_index: 3,
                    delta: -1
                }
            ]
        );
    }

    #[test]
    fn renders_key_tile_with_active_border_and_runs_background_manager() {
        let tile = render_key_rgb_tile(32, [255, 85, 0], true);
        assert_eq!(tile.len(), 32 * 32 * 3);
        // Corner pixel is active white border
        assert_eq!(&tile[0..3], &[242, 246, 251]);

        let info = StreamDeckDeviceInfo {
            path: "mock://sd-plus-1".to_string(),
            serial: "SDPLUS001".to_string(),
            model: StreamDeckModel::Plus,
            key_count: 8,
            dial_count: 4,
        };
        let reports = Arc::new(Mutex::new(VecDeque::new()));
        let features = Arc::new(Mutex::new(Vec::new()));
        let tiles = Arc::new(Mutex::new(Vec::new()));
        // Enqueue key 0 press + dial 1 rotate
        let mut press_pkt = vec![0u8; 12];
        press_pkt[0] = 0x01;
        press_pkt[4] = 1;
        reports.lock().push_back(press_pkt);
        reports
            .lock()
            .push_back(vec![0x01, 0x03, 0x05, 0x00, 0x01, 0, 3, 0, 0]);

        let transport = Arc::new(MockTransport {
            info,
            reports,
            written_features: Arc::clone(&features),
            written_tiles: Arc::clone(&tiles),
        });
        let mut mgr = StreamDeckManager::new(transport);
        mgr.update_visuals(vec![StreamDeckKeyVisual {
            key_index: 0,
            label: "Drop".to_string(),
            rgb: [255, 85, 0],
            active: true,
        }]);

        let captured = Arc::new(Mutex::new(Vec::new()));
        let cap_cb = Arc::clone(&captured);
        mgr.configure(
            StreamDeckConfig {
                enabled: true,
                brightness: 80,
                active_page: 2,
                preferred_serial: None,
            },
            Arc::new(move |ev| cap_cb.lock().push(ev)),
        );

        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while captured.lock().len() < 2 && std::time::Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(15));
        }

        mgr.stop();
        assert_eq!(
            *captured.lock(),
            vec![
                StreamDeckEvent::KeyPress {
                    key_index: 0,
                    page: 2
                },
                StreamDeckEvent::DialRotate {
                    dial_index: 1,
                    delta: 3
                }
            ]
        );
        // Brightness set on connect + reset feature report on stop
        assert!(features.lock().len() >= 2);
        assert_eq!(features.lock().first().unwrap()[1], 0x08);
        assert_eq!(features.lock().last().unwrap()[1], 0x02);
        assert_eq!(tiles.lock().len(), 1);
    }
}
