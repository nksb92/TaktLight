use std::collections::{HashMap, HashSet};
use std::io::{self, ErrorKind};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use arc_swap::ArcSwap;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serialport::{DataBits, FlowControl, Parity, SerialPortType, StopBits};
use spin_sleep::SpinSleeper;
use tokio::sync::watch;

pub const ENTTEC_PRO_START_DELIMITER: u8 = 0x7E;
pub const ENTTEC_PRO_END_DELIMITER: u8 = 0xE7;
pub const ENTTEC_PRO_LABEL_SEND_DMX_PORT1: u8 = 0x06;
pub const ENTTEC_PRO_LABEL_SEND_DMX_PORT2: u8 = 0xCA;
pub const ENTTEC_PRO_LABEL_GET_SERIAL: u8 = 0x0A;
pub const ENTTEC_PRO_LABEL_SET_API_KEY: u8 = 0x0D;
pub const ENTTEC_PRO_LABEL_SET_PORT_ASSIGNMENT: u8 = 0x93;

pub const ENTTEC_PRO_BAUD_RATE: u32 = 57_600;
pub const ENTTEC_PRO_WRITE_TIMEOUT: Duration = Duration::from_millis(50);
pub const ENTTEC_PRO_SERIAL_READ_TIMEOUT: Duration = Duration::from_millis(40);

pub const OPEN_DMX_BAUD_RATE: u32 = 250_000;
pub const OPEN_DMX_BREAK_US: u64 = 120;
pub const OPEN_DMX_MAB_US: u64 = 20;
pub const OPEN_DMX_MIN_FRAME_PERIOD: Duration = Duration::from_millis(25);

pub const USB_DMX_SCAN_INTERVAL: Duration = Duration::from_secs(2);

const FTDI_VID: u16 = 0x0403;
const CH340_VID: u16 = 0x1A86;
const CP210X_VID: u16 = 0x10C4;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum UsbDmxProfile {
    #[default]
    EnttecPro,
    OpenDmx,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UsbDmxDeviceInfo {
    pub port_name: String,
    pub vid: Option<u16>,
    pub pid: Option<u16>,
    pub serial_number: Option<String>,
    pub manufacturer: Option<String>,
    pub product: Option<String>,
    pub is_known_dmx_usb: bool,
    pub suggested_profile: UsbDmxProfile,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum UsbDmxConnectionState {
    Connected,
    Reconnecting,
    #[default]
    Disconnected,
    Paused,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UsbDmxBindingStatus {
    pub universe_id: u16,
    pub profile: UsbDmxProfile,
    pub port_index: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub configured_serial: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub configured_port: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_port: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_serial: Option<String>,
    pub state: UsbDmxConnectionState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct UsbDmxTelemetrySnapshot {
    pub devices: Vec<UsbDmxDeviceInfo>,
    pub bindings: Vec<UsbDmxBindingStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct UsbDmxPreference {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub serial_number: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UsbDmxUniverseRoute {
    pub universe_id: u16,
    pub profile: UsbDmxProfile,
    pub device_serial: Option<String>,
    pub port_name: Option<String>,
    pub port_index: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UsbFrameSlot {
    pub dmx: [u8; 512],
    pub seq: u64,
}

impl Default for UsbFrameSlot {
    fn default() -> Self {
        Self {
            dmx: [0u8; 512],
            seq: 0,
        }
    }
}

/// Builds a 518-byte ENTTEC DMX USB Pro packet (Port 1: Label `0x06`, Port 2 Mk2: Label `0xCA`).
pub fn build_enttec_pro_dmx_packet(port_index: u8, dmx: &[u8; 512]) -> [u8; 518] {
    let mut pkt = [0u8; 518];
    pkt[0] = ENTTEC_PRO_START_DELIMITER;
    pkt[1] = if port_index == 2 {
        ENTTEC_PRO_LABEL_SEND_DMX_PORT2
    } else {
        ENTTEC_PRO_LABEL_SEND_DMX_PORT1
    };
    // Data length = 513 (1 start code byte + 512 channel bytes) in little-endian: 0x01, 0x02
    pkt[2] = 0x01;
    pkt[3] = 0x02;
    pkt[4] = 0x00; // DMX512 start code
    pkt[5..517].copy_from_slice(dmx);
    pkt[517] = ENTTEC_PRO_END_DELIMITER;
    pkt
}

/// Builds a 5-byte ENTTEC DMX USB Pro `Get Widget Serial Number` (`0x0A`) request.
pub fn build_enttec_pro_get_serial_packet() -> [u8; 5] {
    [
        ENTTEC_PRO_START_DELIMITER,
        ENTTEC_PRO_LABEL_GET_SERIAL,
        0x00,
        0x00,
        ENTTEC_PRO_END_DELIMITER,
    ]
}

/// Parses an ENTTEC DMX USB Pro `Get Widget Serial Number` (`0x0A`) reply frame.
///
/// Expected frame: `[0x7E, 0x0A, 0x04, 0x00, b0, b1, b2, b3, 0xE7]`.
/// Returns an 8-character uppercase hexadecimal serial number (MSB first).
pub fn parse_enttec_pro_serial_reply(buf: &[u8]) -> Option<String> {
    if buf.len() < 9 {
        return None;
    }
    for window in buf.windows(9) {
        if window[0] == ENTTEC_PRO_START_DELIMITER
            && window[1] == ENTTEC_PRO_LABEL_GET_SERIAL
            && window[2] == 0x04
            && window[3] == 0x00
            && window[8] == ENTTEC_PRO_END_DELIMITER
        {
            let serial_u32 = u32::from_le_bytes([window[4], window[5], window[6], window[7]]);
            return Some(format!("{serial_u32:08X}"));
        }
    }
    None
}

/// Builds the ENTTEC DMX USB Pro Mk2 API key unlock packet (Label `0x0D`).
pub fn build_enttec_mk2_api_key_packet() -> [u8; 9] {
    [
        ENTTEC_PRO_START_DELIMITER,
        ENTTEC_PRO_LABEL_SET_API_KEY,
        0x04,
        0x00,
        0xC9,
        0xA4,
        0x03,
        0xE4,
        ENTTEC_PRO_END_DELIMITER,
    ]
}

/// Builds the ENTTEC DMX USB Pro Mk2 Port Assignment packet (Label `0x93`) enabling DMX on Port 1 & Port 2.
pub fn build_enttec_mk2_port_assignment_packet() -> [u8; 7] {
    [
        ENTTEC_PRO_START_DELIMITER,
        ENTTEC_PRO_LABEL_SET_PORT_ASSIGNMENT,
        0x02,
        0x00,
        0x01,
        0x01,
        ENTTEC_PRO_END_DELIMITER,
    ]
}

/// Formats OS serial port open errors into actionable operator guidance.
pub fn format_serial_open_error(port_name: &str, err: &io::Error) -> String {
    if err.kind() == ErrorKind::PermissionDenied {
        if port_name.starts_with("/dev/") || cfg!(target_os = "linux") {
            return format!(
                "Permission denied opening {port_name} — add your user to the 'dialout' (or 'uucp') group and re-login"
            );
        }
        if port_name.to_ascii_uppercase().starts_with("COM") || cfg!(windows) {
            return format!(
                "Access denied opening {port_name} — close other DMX apps (QLC+, ENTTEC PRO-Manager) using this port"
            );
        }
    }
    format!("Failed to open {port_name}: {err}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SerialStopBits {
    One,
    Two,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SerialPortConfig {
    pub baud_rate: u32,
    pub stop_bits: SerialStopBits,
    pub timeout: Duration,
}

impl SerialPortConfig {
    pub fn for_profile(profile: UsbDmxProfile) -> Self {
        match profile {
            UsbDmxProfile::EnttecPro => Self {
                baud_rate: ENTTEC_PRO_BAUD_RATE,
                stop_bits: SerialStopBits::One,
                timeout: ENTTEC_PRO_WRITE_TIMEOUT,
            },
            UsbDmxProfile::OpenDmx => Self {
                baud_rate: OPEN_DMX_BAUD_RATE,
                stop_bits: SerialStopBits::Two,
                timeout: ENTTEC_PRO_WRITE_TIMEOUT,
            },
        }
    }
}

pub trait SerialPortHandle: Send {
    fn write_all(&mut self, buf: &[u8]) -> io::Result<()>;
    fn flush(&mut self) -> io::Result<()>;
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize>;
    fn set_break(&mut self) -> io::Result<()>;
    fn clear_break(&mut self) -> io::Result<()>;
    fn set_timeout(&mut self, timeout: Duration) -> io::Result<()>;
}

pub trait SerialPortBackend: Send + Sync {
    fn enumerate_ports(&self) -> Result<Vec<UsbDmxDeviceInfo>, String>;
    fn open_port(
        &self,
        port_name: &str,
        config: SerialPortConfig,
    ) -> io::Result<Box<dyn SerialPortHandle>>;
}

struct OsSerialPortHandle {
    inner: Box<dyn serialport::SerialPort>,
}

impl SerialPortHandle for OsSerialPortHandle {
    fn write_all(&mut self, buf: &[u8]) -> io::Result<()> {
        io::Write::write_all(&mut self.inner, buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        io::Write::flush(&mut self.inner)
    }

    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        io::Read::read(&mut self.inner, buf)
    }

    fn set_break(&mut self) -> io::Result<()> {
        self.inner
            .set_break()
            .map_err(|e| io::Error::new(ErrorKind::Other, e.to_string()))
    }

    fn clear_break(&mut self) -> io::Result<()> {
        self.inner
            .clear_break()
            .map_err(|e| io::Error::new(ErrorKind::Other, e.to_string()))
    }

    fn set_timeout(&mut self, timeout: Duration) -> io::Result<()> {
        self.inner
            .set_timeout(timeout)
            .map_err(|e| io::Error::new(ErrorKind::Other, e.to_string()))
    }
}

pub fn classify_usb_dmx_device(
    vid: Option<u16>,
    pid: Option<u16>,
    manufacturer: Option<&str>,
    product: Option<&str>,
) -> (bool, UsbDmxProfile) {
    let mfg_lower = manufacturer.unwrap_or("").to_ascii_lowercase();
    let prod_lower = product.unwrap_or("").to_ascii_lowercase();

    let mentions_dmx = mfg_lower.contains("enttec")
        || prod_lower.contains("enttec")
        || mfg_lower.contains("dmx")
        || prod_lower.contains("dmx")
        || mfg_lower.contains("dmxking")
        || prod_lower.contains("dmxking");

    let is_ftdi = vid == Some(FTDI_VID);
    let is_known_ftdi_pid = matches!(pid, Some(0x6001 | 0x6010 | 0x6011 | 0x6014 | 0x6015));
    let is_known_dmx_usb = (is_ftdi && is_known_ftdi_pid) || mentions_dmx;

    let suggested_profile = if prod_lower.contains("open dmx") || prod_lower.contains("opendmx") {
        UsbDmxProfile::OpenDmx
    } else if prod_lower.contains("pro")
        || prod_lower.contains("dmxking")
        || prod_lower.contains("ultradmx")
        || mfg_lower.contains("enttec")
    {
        UsbDmxProfile::EnttecPro
    } else if matches!(vid, Some(CH340_VID | CP210X_VID)) {
        UsbDmxProfile::OpenDmx
    } else {
        UsbDmxProfile::EnttecPro
    };

    (is_known_dmx_usb, suggested_profile)
}

#[derive(Debug, Default, Clone, Copy)]
pub struct OsSerialPortBackend;

impl SerialPortBackend for OsSerialPortBackend {
    fn enumerate_ports(&self) -> Result<Vec<UsbDmxDeviceInfo>, String> {
        let ports = serialport::available_ports()
            .map_err(|e| format!("Failed to enumerate serial ports: {e}"))?;

        let mut devices = Vec::new();
        for p in ports {
            match p.port_type {
                SerialPortType::UsbPort(usb) => {
                    let (is_known_dmx_usb, suggested_profile) = classify_usb_dmx_device(
                        Some(usb.vid),
                        Some(usb.pid),
                        usb.manufacturer.as_deref(),
                        usb.product.as_deref(),
                    );
                    let serial_number = usb
                        .serial_number
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    devices.push(UsbDmxDeviceInfo {
                        port_name: p.port_name,
                        vid: Some(usb.vid),
                        pid: Some(usb.pid),
                        serial_number,
                        manufacturer: usb.manufacturer.filter(|s| !s.trim().is_empty()),
                        product: usb.product.filter(|s| !s.trim().is_empty()),
                        is_known_dmx_usb,
                        suggested_profile,
                    });
                }
                _ => {
                    // Include non-USB serial ports only if explicitly named COM/ttyUSB/ttyACM?
                    // Skip built-in motherboard UARTs (ttyS*, Bluetooth) to keep USB-DMX list clean.
                }
            }
        }
        devices.sort_by(|a, b| {
            b.is_known_dmx_usb
                .cmp(&a.is_known_dmx_usb)
                .then_with(|| a.port_name.cmp(&b.port_name))
        });
        Ok(devices)
    }

    fn open_port(
        &self,
        port_name: &str,
        config: SerialPortConfig,
    ) -> io::Result<Box<dyn SerialPortHandle>> {
        let stop_bits = match config.stop_bits {
            SerialStopBits::One => StopBits::One,
            SerialStopBits::Two => StopBits::Two,
        };
        let port = serialport::new(port_name, config.baud_rate)
            .data_bits(DataBits::Eight)
            .parity(Parity::None)
            .stop_bits(stop_bits)
            .flow_control(FlowControl::None)
            .timeout(config.timeout)
            .open()
            .map_err(|e| {
                let kind = match e.kind() {
                    serialport::ErrorKind::Io(io_kind) => io_kind,
                    serialport::ErrorKind::NoDevice => ErrorKind::NotFound,
                    serialport::ErrorKind::InvalidInput => ErrorKind::InvalidInput,
                    _ => ErrorKind::Other,
                };
                io::Error::new(kind, e.description)
            })?;
        Ok(Box::new(OsSerialPortHandle { inner: port }))
    }
}

/// Sends a single DMX512-A frame on an Open DMX / raw FTDI interface using BREAK + MAB + 513 bytes.
pub fn send_open_dmx_frame(
    port: &mut dyn SerialPortHandle,
    dmx: &[u8; 512],
    sleeper: &SpinSleeper,
) -> io::Result<()> {
    let mut frame = [0u8; 513];
    frame[0] = 0x00;
    frame[1..].copy_from_slice(dmx);

    port.set_break()?;
    sleeper.sleep(Duration::from_micros(OPEN_DMX_BREAK_US));
    port.clear_break()?;
    sleeper.sleep(Duration::from_micros(OPEN_DMX_MAB_US));
    port.write_all(&frame)?;
    port.flush()?;
    Ok(())
}

/// Optional non-blocking serial number probe (`0x0A`) on ENTTEC DMX USB Pro open.
fn probe_enttec_pro_serial(port: &mut dyn SerialPortHandle) -> Option<String> {
    let _ = port.set_timeout(ENTTEC_PRO_SERIAL_READ_TIMEOUT);
    let req = build_enttec_pro_get_serial_packet();
    if port.write_all(&req).is_err() || port.flush().is_err() {
        let _ = port.set_timeout(ENTTEC_PRO_WRITE_TIMEOUT);
        return None;
    }
    let mut buf = [0u8; 32];
    let n = port.read(&mut buf).unwrap_or(0);
    let _ = port.set_timeout(ENTTEC_PRO_WRITE_TIMEOUT);
    if n > 0 {
        parse_enttec_pro_serial_reply(&buf[..n])
    } else {
        None
    }
}

/// Resolves a configured USB-DMX route against currently discovered devices.
///
/// Priority:
/// 1. Configured USB serial number (`device_serial`)
/// 2. Configured OS port hint (`port_name`)
/// 3. Auto (`None` / `None`): machine preference (`UsbDmxPreference`) then first known DMX USB device, then first USB serial device.
pub fn resolve_device_for_route<'a>(
    route: &UsbDmxUniverseRoute,
    devices: &'a [UsbDmxDeviceInfo],
    preference: &UsbDmxPreference,
) -> Option<&'a UsbDmxDeviceInfo> {
    if let Some(serial) = route.device_serial.as_deref().filter(|s| !s.is_empty()) {
        if let Some(dev) = devices.iter().find(|d| {
            d.serial_number
                .as_deref()
                .is_some_and(|s| s.eq_ignore_ascii_case(serial))
        }) {
            return Some(dev);
        }
        // If serial was configured, fall back to configured port_name only if explicitly set
        if let Some(port) = route.port_name.as_deref().filter(|p| !p.is_empty()) {
            return devices
                .iter()
                .find(|d| d.port_name.eq_ignore_ascii_case(port));
        }
        return None;
    }

    if let Some(port) = route.port_name.as_deref().filter(|p| !p.is_empty()) {
        return devices
            .iter()
            .find(|d| d.port_name.eq_ignore_ascii_case(port));
    }

    // Auto mode: prefer machine-local preference first
    if let Some(pref_serial) = preference
        .serial_number
        .as_deref()
        .filter(|s| !s.is_empty())
    {
        if let Some(dev) = devices.iter().find(|d| {
            d.serial_number
                .as_deref()
                .is_some_and(|s| s.eq_ignore_ascii_case(pref_serial))
        }) {
            return Some(dev);
        }
    }
    if let Some(pref_port) = preference.port_name.as_deref().filter(|p| !p.is_empty()) {
        if let Some(dev) = devices
            .iter()
            .find(|d| d.port_name.eq_ignore_ascii_case(pref_port))
        {
            return Some(dev);
        }
    }

    devices
        .iter()
        .find(|d| d.is_known_dmx_usb)
        .or_else(|| devices.first())
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum RouteBindingOutcome {
    Assigned {
        port_name: String,
        serial_number: Option<String>,
    },
    Conflict {
        port_name: String,
        serial_number: Option<String>,
        error: String,
    },
    Unresolved,
}

fn is_port_compatible_for_claim(
    existing: Option<&(UsbDmxProfile, Option<String>, Vec<(u16, u8)>)>,
    profile: UsbDmxProfile,
    port_index: u8,
) -> bool {
    match existing {
        None => true,
        Some((existing_prof, _, uni_ports)) => {
            *existing_prof == UsbDmxProfile::EnttecPro
                && profile == UsbDmxProfile::EnttecPro
                && !uni_ports.iter().any(|(_, p_idx)| *p_idx == port_index)
        }
    }
}

fn route_is_explicit(route: &UsbDmxUniverseRoute) -> bool {
    route
        .device_serial
        .as_deref()
        .is_some_and(|s| !s.is_empty())
        || route.port_name.as_deref().is_some_and(|p| !p.is_empty())
}

fn plan_routes_across_devices(
    routes: &[UsbDmxUniverseRoute],
    devices: &[UsbDmxDeviceInfo],
    preference: &UsbDmxPreference,
) -> (
    HashMap<String, (UsbDmxProfile, Option<String>, Vec<(u16, u8)>)>,
    HashMap<u16, RouteBindingOutcome>,
) {
    let mut desired_by_port: HashMap<String, (UsbDmxProfile, Option<String>, Vec<(u16, u8)>)> =
        HashMap::new();
    let mut outcomes: HashMap<u16, RouteBindingOutcome> = HashMap::new();

    // Pass 1: Explicit serial/port routes claim their targets first and detect conflicts.
    for route in routes.iter().filter(|r| route_is_explicit(r)) {
        if let Some(dev) = resolve_device_for_route(route, devices, preference) {
            if is_port_compatible_for_claim(
                desired_by_port.get(&dev.port_name),
                route.profile,
                route.port_index,
            ) {
                let entry = desired_by_port
                    .entry(dev.port_name.clone())
                    .or_insert_with(|| (route.profile, dev.serial_number.clone(), Vec::new()));
                entry.2.push((route.universe_id, route.port_index));
                outcomes.insert(
                    route.universe_id,
                    RouteBindingOutcome::Assigned {
                        port_name: dev.port_name.clone(),
                        serial_number: dev.serial_number.clone(),
                    },
                );
            } else {
                let owner_uid = desired_by_port
                    .get(&dev.port_name)
                    .and_then(|(_, _, up)| up.first().map(|(u, _)| *u))
                    .unwrap_or(1);
                outcomes.insert(
                    route.universe_id,
                    RouteBindingOutcome::Conflict {
                        port_name: dev.port_name.clone(),
                        serial_number: dev.serial_number.clone(),
                        error: format!(
                            "USB-DMX port conflict on {}: output already claimed by Universe {}",
                            dev.port_name, owner_uid
                        ),
                    },
                );
            }
        } else {
            outcomes.insert(route.universe_id, RouteBindingOutcome::Unresolved);
        }
    }

    // Pass 2: Auto routes select from remaining compatible device outputs without colliding.
    for route in routes.iter().filter(|r| !route_is_explicit(r)) {
        let is_avail = |d: &&UsbDmxDeviceInfo| {
            is_port_compatible_for_claim(
                desired_by_port.get(&d.port_name),
                route.profile,
                route.port_index,
            )
        };

        let chosen = preference
            .serial_number
            .as_deref()
            .filter(|s| !s.is_empty())
            .and_then(|pref_serial| {
                devices.iter().filter(is_avail).find(|d| {
                    d.serial_number
                        .as_deref()
                        .is_some_and(|s| s.eq_ignore_ascii_case(pref_serial))
                })
            })
            .or_else(|| {
                preference
                    .port_name
                    .as_deref()
                    .filter(|p| !p.is_empty())
                    .and_then(|pref_port| {
                        devices
                            .iter()
                            .filter(is_avail)
                            .find(|d| d.port_name.eq_ignore_ascii_case(pref_port))
                    })
            })
            .or_else(|| {
                devices
                    .iter()
                    .filter(is_avail)
                    .find(|d| d.is_known_dmx_usb && d.suggested_profile == route.profile)
            })
            .or_else(|| devices.iter().filter(is_avail).find(|d| d.is_known_dmx_usb))
            .or_else(|| devices.iter().find(is_avail));

        if let Some(dev) = chosen {
            let entry = desired_by_port
                .entry(dev.port_name.clone())
                .or_insert_with(|| (route.profile, dev.serial_number.clone(), Vec::new()));
            entry.2.push((route.universe_id, route.port_index));
            outcomes.insert(
                route.universe_id,
                RouteBindingOutcome::Assigned {
                    port_name: dev.port_name.clone(),
                    serial_number: dev.serial_number.clone(),
                },
            );
        } else {
            outcomes.insert(route.universe_id, RouteBindingOutcome::Unresolved);
        }
    }

    (desired_by_port, outcomes)
}

enum UsbSupervisorCommand {
    UpdateRoutes(Vec<UsbDmxUniverseRoute>),
    OutputEnabledChanged,
    SetPreference(UsbDmxPreference, Option<Sender<()>>),
    TriggerScan(Option<Sender<Vec<UsbDmxDeviceInfo>>>),
    Shutdown,
}

/// Wait-free handle used by the 44 Hz loop (`TickTransmitter`) and backend control surfaces.
#[derive(Clone)]
pub struct UsbDmxRouterHandle {
    slots: Arc<ArcSwap<HashMap<u16, watch::Sender<UsbFrameSlot>>>>,
    telemetry: Arc<ArcSwap<UsbDmxTelemetrySnapshot>>,
    cmd_tx: Sender<UsbSupervisorCommand>,
    output_enabled: Arc<AtomicBool>,
}

impl std::fmt::Debug for UsbDmxRouterHandle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UsbDmxRouterHandle")
            .field(
                "output_enabled",
                &self.output_enabled.load(Ordering::Relaxed),
            )
            .finish()
    }
}

impl UsbDmxRouterHandle {
    /// Wait-free latest-frame publish from the 44 Hz real-time thread.
    /// Never blocks, never allocates, and drops stale intermediate frames.
    pub fn publish_universe_frame(&self, universe_id: u16, dmx: &[u8; 512]) {
        let map = self.slots.load();
        if let Some(tx) = map.get(&universe_id) {
            let next_seq = tx.borrow().seq.wrapping_add(1);
            tx.send_replace(UsbFrameSlot {
                dmx: *dmx,
                seq: next_seq,
            });
        }
    }

    /// Wait-free telemetry read for `EngineTelemetrySnapshot` and API handlers.
    pub fn telemetry_snapshot(&self) -> UsbDmxTelemetrySnapshot {
        (**self.telemetry.load()).clone()
    }

    pub fn update_routes(&self, routes: Vec<UsbDmxUniverseRoute>) {
        // Ensure watch slots exist immediately so 44 Hz frames are captured without race.
        let current = self.slots.load();
        let mut next_map: HashMap<u16, watch::Sender<UsbFrameSlot>> = HashMap::new();
        for route in &routes {
            if let Some(existing) = current.get(&route.universe_id) {
                next_map.insert(route.universe_id, existing.clone());
            } else {
                let (tx, _rx) = watch::channel(UsbFrameSlot::default());
                next_map.insert(route.universe_id, tx);
            }
        }
        self.slots.store(Arc::new(next_map));
        let _ = self.cmd_tx.send(UsbSupervisorCommand::UpdateRoutes(routes));
    }

    pub fn set_output_enabled(&self, enabled: bool) {
        self.output_enabled.store(enabled, Ordering::Release);
        self.telemetry.rcu(|prev| {
            let mut next = (**prev).clone();
            for b in &mut next.bindings {
                if enabled && b.state == UsbDmxConnectionState::Paused {
                    b.state = UsbDmxConnectionState::Connected;
                } else if !enabled && b.state == UsbDmxConnectionState::Connected {
                    b.state = UsbDmxConnectionState::Paused;
                }
            }
            next
        });
        let _ = self.cmd_tx.send(UsbSupervisorCommand::OutputEnabledChanged);
    }

    pub fn set_preference(&self, pref: UsbDmxPreference) {
        let (ack_tx, ack_rx) = mpsc::channel();
        if self
            .cmd_tx
            .send(UsbSupervisorCommand::SetPreference(pref, Some(ack_tx)))
            .is_ok()
        {
            let _ = ack_rx.recv_timeout(Duration::from_millis(250));
        }
    }

    pub fn trigger_scan_sync(&self) -> Vec<UsbDmxDeviceInfo> {
        let (reply_tx, reply_rx) = mpsc::channel();
        if self
            .cmd_tx
            .send(UsbSupervisorCommand::TriggerScan(Some(reply_tx)))
            .is_ok()
        {
            if let Ok(devices) = reply_rx.recv_timeout(Duration::from_secs(3)) {
                return devices;
            }
        }
        self.telemetry_snapshot().devices
    }

    pub fn request_shutdown(&self) {
        let _ = self.cmd_tx.send(UsbSupervisorCommand::Shutdown);
    }
}

struct WorkerState {
    profile: UsbDmxProfile,
    universe_ports: Vec<(u16, u8)>,
    resolved_serial: Option<String>,
    stop_flag: Arc<AtomicBool>,
    alive: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<String>>>,
    join_handle: Option<JoinHandle<()>>,
}

impl WorkerState {
    fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::Release);
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for WorkerState {
    fn drop(&mut self) {
        self.stop();
    }
}

pub struct UsbDmxManager {
    handle: UsbDmxRouterHandle,
    supervisor_handle: Option<JoinHandle<()>>,
}

impl UsbDmxManager {
    pub fn spawn(initial_output_enabled: bool, initial_preference: UsbDmxPreference) -> Self {
        Self::spawn_with_backend(
            Arc::new(OsSerialPortBackend),
            USB_DMX_SCAN_INTERVAL,
            initial_output_enabled,
            initial_preference,
        )
    }

    pub fn spawn_with_backend(
        backend: Arc<dyn SerialPortBackend>,
        scan_interval: Duration,
        initial_output_enabled: bool,
        initial_preference: UsbDmxPreference,
    ) -> Self {
        let slots = Arc::new(ArcSwap::from_pointee(HashMap::new()));
        let telemetry = Arc::new(ArcSwap::from_pointee(UsbDmxTelemetrySnapshot::default()));
        let output_enabled = Arc::new(AtomicBool::new(initial_output_enabled));
        let (cmd_tx, cmd_rx) = mpsc::channel();

        let sup_slots = Arc::clone(&slots);
        let sup_telemetry = Arc::clone(&telemetry);
        let sup_output_enabled = Arc::clone(&output_enabled);

        let supervisor_handle = std::thread::Builder::new()
            .name("taktlight-usb-supervisor".into())
            .spawn(move || {
                run_usb_supervisor(
                    backend,
                    scan_interval,
                    sup_slots,
                    sup_telemetry,
                    sup_output_enabled,
                    initial_preference,
                    cmd_rx,
                );
            })
            .expect("failed to spawn taktlight-usb-supervisor thread");

        let handle = UsbDmxRouterHandle {
            slots,
            telemetry,
            cmd_tx,
            output_enabled,
        };

        Self {
            handle,
            supervisor_handle: Some(supervisor_handle),
        }
    }

    pub fn handle(&self) -> UsbDmxRouterHandle {
        self.handle.clone()
    }

    pub fn shutdown(mut self) {
        self.handle.request_shutdown();
        if let Some(handle) = self.supervisor_handle.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for UsbDmxManager {
    fn drop(&mut self) {
        self.handle.request_shutdown();
        if let Some(handle) = self.supervisor_handle.take() {
            let _ = handle.join();
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn run_usb_supervisor(
    backend: Arc<dyn SerialPortBackend>,
    scan_interval: Duration,
    slots: Arc<ArcSwap<HashMap<u16, watch::Sender<UsbFrameSlot>>>>,
    telemetry: Arc<ArcSwap<UsbDmxTelemetrySnapshot>>,
    output_enabled: Arc<AtomicBool>,
    mut preference: UsbDmxPreference,
    cmd_rx: Receiver<UsbSupervisorCommand>,
) {
    let mut routes: Vec<UsbDmxUniverseRoute> = Vec::new();
    let mut workers: HashMap<String, WorkerState> = HashMap::new();
    let mut ever_connected_universes: HashSet<u16> = HashSet::new();
    let mut last_devices: Vec<UsbDmxDeviceInfo> = Vec::new();
    let mut last_enum_error: Option<String> = None;
    let mut has_scanned_once = false;
    let mut last_scan = Instant::now()
        .checked_sub(scan_interval)
        .unwrap_or_else(Instant::now);

    let poll_slice = scan_interval.min(Duration::from_millis(50));

    loop {
        let mut force_reconcile = false;
        let mut scan_waiters: Vec<Sender<Vec<UsbDmxDeviceInfo>>> = Vec::new();
        let mut pref_waiters: Vec<Sender<()>> = Vec::new();
        let mut should_shutdown = false;

        match cmd_rx.recv_timeout(poll_slice) {
            Ok(cmd) => {
                process_cmd(
                    cmd,
                    &mut routes,
                    &mut preference,
                    &mut force_reconcile,
                    &mut scan_waiters,
                    &mut pref_waiters,
                    &mut should_shutdown,
                );
                while let Ok(next_cmd) = cmd_rx.try_recv() {
                    process_cmd(
                        next_cmd,
                        &mut routes,
                        &mut preference,
                        &mut force_reconcile,
                        &mut scan_waiters,
                        &mut pref_waiters,
                        &mut should_shutdown,
                    );
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                should_shutdown = true;
            }
        }

        if should_shutdown {
            break;
        }

        // Check if any worker died (e.g. surprise cable disconnect)
        let mut any_worker_died = false;
        let mut dead_worker_errors: HashMap<String, String> = HashMap::new();
        for (port_name, worker) in &mut workers {
            if !worker.alive.load(Ordering::Acquire) {
                any_worker_died = true;
                if let Some(err) = worker.last_error.lock().clone() {
                    dead_worker_errors.insert(port_name.clone(), err);
                }
            }
        }

        let need_port_scan = !has_scanned_once
            || any_worker_died
            || !scan_waiters.is_empty()
            || last_scan.elapsed() >= scan_interval;

        if !need_port_scan && !force_reconcile {
            continue;
        }

        if need_port_scan {
            last_scan = Instant::now();
            has_scanned_once = true;
            last_enum_error = match backend.enumerate_ports() {
                Ok(devs) => {
                    last_devices = devs;
                    None
                }
                Err(err) => Some(err),
            };
        }

        // Remove dead workers so handles are dropped immediately before attempting reopen
        workers.retain(|_, w| w.alive.load(Ordering::Acquire));

        // Plan explicit and Auto routes across discovered physical ports with conflict detection
        let (desired_by_port, route_outcomes) =
            plan_routes_across_devices(&routes, &last_devices, &preference);

        // Stop workers whose port is no longer needed or whose profile / universe assignments changed
        let ports_to_stop: Vec<String> = workers
            .iter()
            .filter_map(|(port_name, w)| match desired_by_port.get(port_name) {
                None => Some(port_name.clone()),
                Some((prof, _, uni_ports)) => {
                    if w.profile != *prof || w.universe_ports != *uni_ports {
                        Some(port_name.clone())
                    } else {
                        None
                    }
                }
            })
            .collect();
        for port_name in ports_to_stop {
            if let Some(mut w) = workers.remove(&port_name) {
                w.stop();
            }
        }

        // Open and spawn workers for any desired port that doesn't have an active worker
        let mut open_errors: HashMap<String, String> = dead_worker_errors;
        let slot_map = slots.load();

        for (port_name, (profile, dev_serial, uni_ports)) in &desired_by_port {
            if workers.contains_key(port_name) {
                continue;
            }
            let cfg = SerialPortConfig::for_profile(*profile);
            match backend.open_port(port_name, cfg) {
                Ok(mut port) => {
                    let mut resolved_serial = dev_serial.clone();
                    if *profile == UsbDmxProfile::EnttecPro {
                        if resolved_serial.is_none() {
                            resolved_serial = probe_enttec_pro_serial(&mut *port);
                        }
                        if uni_ports.iter().any(|(_, p_idx)| *p_idx == 2) {
                            let _ = port.write_all(&build_enttec_mk2_api_key_packet());
                            let _ = port.write_all(&build_enttec_mk2_port_assignment_packet());
                            let _ = port.flush();
                        }
                    }

                    let receivers: Vec<(u16, u8, watch::Receiver<UsbFrameSlot>)> = uni_ports
                        .iter()
                        .filter_map(|(uid, p_idx)| {
                            slot_map.get(uid).map(|tx| (*uid, *p_idx, tx.subscribe()))
                        })
                        .collect();

                    for (uid, _) in uni_ports {
                        ever_connected_universes.insert(*uid);
                    }

                    let stop_flag = Arc::new(AtomicBool::new(false));
                    let alive = Arc::new(AtomicBool::new(true));
                    let last_error = Arc::new(Mutex::new(None));

                    let w_stop = Arc::clone(&stop_flag);
                    let w_alive = Arc::clone(&alive);
                    let w_err = Arc::clone(&last_error);
                    let w_output_enabled = Arc::clone(&output_enabled);
                    let w_port_name = port_name.clone();
                    let w_profile = *profile;

                    let join_handle = std::thread::Builder::new()
                        .name(format!(
                            "taktlight-usb-tx-{}",
                            sanitize_thread_name(port_name)
                        ))
                        .spawn(move || {
                            run_usb_port_worker(
                                w_port_name,
                                w_profile,
                                port,
                                receivers,
                                w_output_enabled,
                                w_stop,
                                w_alive,
                                w_err,
                            );
                        })
                        .expect("failed to spawn taktlight-usb-tx worker");

                    workers.insert(
                        port_name.clone(),
                        WorkerState {
                            profile: *profile,
                            universe_ports: uni_ports.clone(),
                            resolved_serial,
                            stop_flag,
                            alive,
                            last_error,
                            join_handle: Some(join_handle),
                        },
                    );
                }
                Err(err) => {
                    open_errors
                        .insert(port_name.clone(), format_serial_open_error(port_name, &err));
                }
            }
        }

        // Build fresh telemetry snapshot
        let is_output_on = output_enabled.load(Ordering::Acquire);
        let mut bindings = Vec::with_capacity(routes.len());
        let mut overall_error = last_enum_error.clone();

        for route in &routes {
            let outcome = route_outcomes
                .get(&route.universe_id)
                .cloned()
                .unwrap_or(RouteBindingOutcome::Unresolved);
            let (resolved_port, resolved_serial, state, err_msg) = match outcome {
                RouteBindingOutcome::Assigned {
                    port_name,
                    serial_number: serial,
                } => {
                    if let Some(worker) = workers.get(&port_name) {
                        if worker.alive.load(Ordering::Acquire) {
                            let st = if is_output_on {
                                UsbDmxConnectionState::Connected
                            } else {
                                UsbDmxConnectionState::Paused
                            };
                            (
                                Some(port_name),
                                worker.resolved_serial.clone().or(serial),
                                st,
                                None,
                            )
                        } else {
                            let err = worker.last_error.lock().clone();
                            (
                                Some(port_name),
                                serial,
                                UsbDmxConnectionState::Reconnecting,
                                err,
                            )
                        }
                    } else if let Some(err) = open_errors.get(&port_name) {
                        let st = if ever_connected_universes.contains(&route.universe_id) {
                            UsbDmxConnectionState::Reconnecting
                        } else {
                            UsbDmxConnectionState::Error
                        };
                        (Some(port_name), serial, st, Some(err.clone()))
                    } else {
                        (
                            Some(port_name),
                            serial,
                            UsbDmxConnectionState::Reconnecting,
                            None,
                        )
                    }
                }
                RouteBindingOutcome::Conflict {
                    port_name,
                    serial_number,
                    error,
                } => (
                    Some(port_name),
                    serial_number,
                    UsbDmxConnectionState::Error,
                    Some(error),
                ),
                RouteBindingOutcome::Unresolved => {
                    let st = if ever_connected_universes.contains(&route.universe_id) {
                        UsbDmxConnectionState::Reconnecting
                    } else {
                        UsbDmxConnectionState::Disconnected
                    };
                    (None, None, st, None)
                }
            };

            if overall_error.is_none() && err_msg.is_some() {
                overall_error = err_msg.clone();
            }

            bindings.push(UsbDmxBindingStatus {
                universe_id: route.universe_id,
                profile: route.profile,
                port_index: route.port_index,
                configured_serial: route.device_serial.clone(),
                configured_port: route.port_name.clone(),
                resolved_port,
                resolved_serial,
                state,
                last_error: err_msg,
            });
        }

        telemetry.store(Arc::new(UsbDmxTelemetrySnapshot {
            devices: last_devices.clone(),
            bindings,
            last_error: overall_error,
        }));

        for waiter in scan_waiters {
            let _ = waiter.send(last_devices.clone());
        }
        for ack in pref_waiters {
            let _ = ack.send(());
        }
    }

    // Shutdown: stop all worker threads and release serial handles cleanly
    for (_, mut w) in workers {
        w.stop();
    }
}

fn process_cmd(
    cmd: UsbSupervisorCommand,
    routes: &mut Vec<UsbDmxUniverseRoute>,
    preference: &mut UsbDmxPreference,
    force_reconcile: &mut bool,
    scan_waiters: &mut Vec<Sender<Vec<UsbDmxDeviceInfo>>>,
    pref_waiters: &mut Vec<Sender<()>>,
    should_shutdown: &mut bool,
) {
    match cmd {
        UsbSupervisorCommand::UpdateRoutes(new_routes) => {
            *routes = new_routes;
            *force_reconcile = true;
        }
        UsbSupervisorCommand::OutputEnabledChanged => {
            *force_reconcile = true;
        }
        UsbSupervisorCommand::SetPreference(pref, ack) => {
            *preference = pref;
            *force_reconcile = true;
            if let Some(tx) = ack {
                pref_waiters.push(tx);
            }
        }
        UsbSupervisorCommand::TriggerScan(waiter) => {
            *force_reconcile = true;
            if let Some(tx) = waiter {
                scan_waiters.push(tx);
            }
        }
        UsbSupervisorCommand::Shutdown => {
            *should_shutdown = true;
        }
    }
}

fn sanitize_thread_name(port_name: &str) -> String {
    port_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(16)
        .collect()
}

#[allow(clippy::too_many_arguments)]
fn run_usb_port_worker(
    port_name: String,
    profile: UsbDmxProfile,
    mut port: Box<dyn SerialPortHandle>,
    receivers: Vec<(u16, u8, watch::Receiver<UsbFrameSlot>)>,
    output_enabled: Arc<AtomicBool>,
    stop_flag: Arc<AtomicBool>,
    alive: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<String>>>,
) {
    let sleeper = SpinSleeper::new(1_000_000);
    let mut last_seqs: Vec<u64> = vec![0; receivers.len()];
    let mut last_open_dmx_tx: Option<Instant> = None;

    while !stop_flag.load(Ordering::Acquire) {
        if !output_enabled.load(Ordering::Acquire) {
            std::thread::sleep(Duration::from_millis(10));
            continue;
        }

        let mut sent_any = false;

        match profile {
            UsbDmxProfile::EnttecPro => {
                for (idx, (_uid, port_index, rx)) in receivers.iter().enumerate() {
                    let slot = *rx.borrow();
                    if slot.seq != last_seqs[idx] {
                        let pkt = build_enttec_pro_dmx_packet(*port_index, &slot.dmx);
                        if let Err(err) = port.write_all(&pkt).and_then(|_| port.flush()) {
                            *last_error.lock() =
                                Some(format!("USB-DMX write error on {port_name}: {err}"));
                            alive.store(false, Ordering::Release);
                            drop(port);
                            return;
                        }
                        last_seqs[idx] = slot.seq;
                        sent_any = true;
                    }
                }
                if !sent_any {
                    std::thread::sleep(Duration::from_millis(2));
                }
            }
            UsbDmxProfile::OpenDmx => {
                // Open DMX is strictly single-universe host-timed at <= 40 Hz (25 ms min period).
                if let Some(prev) = last_open_dmx_tx {
                    let elapsed = prev.elapsed();
                    if elapsed < OPEN_DMX_MIN_FRAME_PERIOD {
                        sleeper.sleep(OPEN_DMX_MIN_FRAME_PERIOD - elapsed);
                    }
                }
                if stop_flag.load(Ordering::Acquire) || !output_enabled.load(Ordering::Acquire) {
                    continue;
                }
                if let Some((_uid, _port_index, rx)) = receivers.first() {
                    let slot = *rx.borrow();
                    // Send continuously while output is enabled once at least one frame has been published
                    // (DMX512-A requires periodic refresh even on static scenes; Open DMX has no MCU buffer).
                    if slot.seq > 0 {
                        let tx_start = Instant::now();
                        if let Err(err) = send_open_dmx_frame(&mut *port, &slot.dmx, &sleeper) {
                            *last_error.lock() =
                                Some(format!("Open DMX write error on {port_name}: {err}"));
                            alive.store(false, Ordering::Release);
                            drop(port);
                            return;
                        }
                        last_open_dmx_tx = Some(tx_start);
                        last_seqs[0] = slot.seq;
                    } else {
                        std::thread::sleep(Duration::from_millis(2));
                    }
                } else {
                    std::thread::sleep(Duration::from_millis(5));
                }
            }
        }
    }

    drop(port);
    alive.store(false, Ordering::Release);
}

#[cfg(test)]
pub mod tests {
    use super::*;

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub enum MockSerialEvent {
        SetBreak,
        ClearBreak,
        Write(Vec<u8>),
        Flush,
    }

    pub struct MockPortState {
        pub events: Vec<MockSerialEvent>,
        pub read_reply: Vec<u8>,
        pub fail_write_with: Option<ErrorKind>,
        pub write_delay: Duration,
        pub open_count: usize,
        pub closed_count: usize,
    }

    impl Default for MockPortState {
        fn default() -> Self {
            Self {
                events: Vec::new(),
                read_reply: Vec::new(),
                fail_write_with: None,
                write_delay: Duration::ZERO,
                open_count: 0,
                closed_count: 0,
            }
        }
    }

    pub struct MockSerialPortBackend {
        pub devices: Arc<Mutex<Vec<UsbDmxDeviceInfo>>>,
        pub port_states: Arc<Mutex<HashMap<String, Arc<Mutex<MockPortState>>>>>,
        pub open_configs: Arc<Mutex<Vec<(String, SerialPortConfig)>>>,
        pub fail_open_with: Arc<Mutex<Option<ErrorKind>>>,
    }

    impl MockSerialPortBackend {
        pub fn new(devices: Vec<UsbDmxDeviceInfo>) -> Self {
            Self {
                devices: Arc::new(Mutex::new(devices)),
                port_states: Arc::new(Mutex::new(HashMap::new())),
                open_configs: Arc::new(Mutex::new(Vec::new())),
                fail_open_with: Arc::new(Mutex::new(None)),
            }
        }

        pub fn port_state(&self, port_name: &str) -> Arc<Mutex<MockPortState>> {
            let mut map = self.port_states.lock();
            map.entry(port_name.to_string())
                .or_insert_with(|| Arc::new(Mutex::new(MockPortState::default())))
                .clone()
        }
    }

    struct MockSerialPortHandle {
        state: Arc<Mutex<MockPortState>>,
    }

    impl Drop for MockSerialPortHandle {
        fn drop(&mut self) {
            self.state.lock().closed_count += 1;
        }
    }

    impl SerialPortHandle for MockSerialPortHandle {
        fn write_all(&mut self, buf: &[u8]) -> io::Result<()> {
            let (delay, fail_kind) = {
                let st = self.state.lock();
                (st.write_delay, st.fail_write_with)
            };
            if !delay.is_zero() {
                std::thread::sleep(delay);
            }
            if let Some(kind) = fail_kind {
                return Err(io::Error::new(kind, "mock write failure"));
            }
            self.state
                .lock()
                .events
                .push(MockSerialEvent::Write(buf.to_vec()));
            Ok(())
        }

        fn flush(&mut self) -> io::Result<()> {
            self.state.lock().events.push(MockSerialEvent::Flush);
            Ok(())
        }

        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            let mut st = self.state.lock();
            if st.read_reply.is_empty() {
                return Err(io::Error::new(ErrorKind::TimedOut, "mock timeout"));
            }
            let n = buf.len().min(st.read_reply.len());
            buf[..n].copy_from_slice(&st.read_reply[..n]);
            st.read_reply.drain(..n);
            Ok(n)
        }

        fn set_break(&mut self) -> io::Result<()> {
            self.state.lock().events.push(MockSerialEvent::SetBreak);
            Ok(())
        }

        fn clear_break(&mut self) -> io::Result<()> {
            self.state.lock().events.push(MockSerialEvent::ClearBreak);
            Ok(())
        }

        fn set_timeout(&mut self, _timeout: Duration) -> io::Result<()> {
            Ok(())
        }
    }

    impl SerialPortBackend for MockSerialPortBackend {
        fn enumerate_ports(&self) -> Result<Vec<UsbDmxDeviceInfo>, String> {
            Ok(self.devices.lock().clone())
        }

        fn open_port(
            &self,
            port_name: &str,
            config: SerialPortConfig,
        ) -> io::Result<Box<dyn SerialPortHandle>> {
            if let Some(kind) = *self.fail_open_with.lock() {
                return Err(io::Error::new(kind, "mock open failure"));
            }
            self.open_configs
                .lock()
                .push((port_name.to_string(), config));
            let state = self.port_state(port_name);
            state.lock().open_count += 1;
            Ok(Box::new(MockSerialPortHandle { state }))
        }
    }

    fn mock_enttec_device(port: &str, serial: &str) -> UsbDmxDeviceInfo {
        UsbDmxDeviceInfo {
            port_name: port.to_string(),
            vid: Some(FTDI_VID),
            pid: Some(0x6001),
            serial_number: Some(serial.to_string()),
            manufacturer: Some("ENTTEC".to_string()),
            product: Some("DMX USB PRO".to_string()),
            is_known_dmx_usb: true,
            suggested_profile: UsbDmxProfile::EnttecPro,
        }
    }

    #[test]
    fn enttec_pro_packet_framing_port1_and_port2() {
        let mut dmx = [0u8; 512];
        dmx[0] = 0xAA;
        dmx[511] = 0x55;

        let p1 = build_enttec_pro_dmx_packet(1, &dmx);
        assert_eq!(p1.len(), 518);
        assert_eq!(p1[0], 0x7E);
        assert_eq!(p1[1], 0x06);
        assert_eq!(p1[2], 0x01); // 513 LSB
        assert_eq!(p1[3], 0x02); // 513 MSB
        assert_eq!(p1[4], 0x00); // start code
        assert_eq!(p1[5], 0xAA);
        assert_eq!(p1[516], 0x55);
        assert_eq!(p1[517], 0xE7);

        let p2 = build_enttec_pro_dmx_packet(2, &dmx);
        assert_eq!(p2[1], 0xCA);
        assert_eq!(p2[517], 0xE7);
    }

    #[test]
    fn enttec_pro_serial_reply_parsing() {
        let reply = [0x7E, 0x0A, 0x04, 0x00, 0x78, 0x56, 0x34, 0x12, 0xE7];
        assert_eq!(
            parse_enttec_pro_serial_reply(&reply),
            Some("12345678".to_string())
        );
        assert_eq!(parse_enttec_pro_serial_reply(&[0x7E, 0x0A, 0x00]), None);
    }

    #[test]
    fn open_dmx_config_and_break_sequence() {
        let cfg = SerialPortConfig::for_profile(UsbDmxProfile::OpenDmx);
        assert_eq!(cfg.baud_rate, 250_000);
        assert_eq!(cfg.stop_bits, SerialStopBits::Two);

        let backend = MockSerialPortBackend::new(vec![]);
        let mut port = backend.open_port("COM4", cfg).expect("open mock port");
        let mut dmx = [0u8; 512];
        dmx[0] = 200;
        dmx[10] = 42;
        let sleeper = SpinSleeper::new(50_000);
        send_open_dmx_frame(&mut *port, &dmx, &sleeper).expect("send open dmx");

        let state = backend.port_state("COM4");
        let events = &state.lock().events;
        assert_eq!(events.len(), 4);
        assert_eq!(events[0], MockSerialEvent::SetBreak);
        assert_eq!(events[1], MockSerialEvent::ClearBreak);
        match &events[2] {
            MockSerialEvent::Write(bytes) => {
                assert_eq!(bytes.len(), 513);
                assert_eq!(bytes[0], 0x00);
                assert_eq!(bytes[1], 200);
                assert_eq!(bytes[11], 42);
            }
            other => panic!("expected Write, got {other:?}"),
        }
        assert_eq!(events[3], MockSerialEvent::Flush);
    }

    #[test]
    fn actionable_permission_error_messages() {
        let err = io::Error::new(ErrorKind::PermissionDenied, "access denied");
        let linux_msg = format_serial_open_error("/dev/ttyUSB0", &err);
        assert!(linux_msg.contains("dialout"));
        let win_msg = format_serial_open_error("COM4", &err);
        assert!(win_msg.contains("QLC+") || win_msg.contains("dialout"));
    }

    #[test]
    fn latest_frame_drop_oldest_never_queues_stale_frames() {
        let backend = Arc::new(MockSerialPortBackend::new(vec![mock_enttec_device(
            "COM5", "EN000001",
        )]));
        let state = backend.port_state("COM5");
        state.lock().write_delay = Duration::from_millis(15);

        let mgr = UsbDmxManager::spawn_with_backend(
            backend.clone(),
            Duration::from_millis(25),
            true,
            UsbDmxPreference::default(),
        );
        let handle = mgr.handle();
        handle.update_routes(vec![UsbDmxUniverseRoute {
            universe_id: 1,
            profile: UsbDmxProfile::EnttecPro,
            device_serial: Some("EN000001".to_string()),
            port_name: None,
            port_index: 1,
        }]);
        let _ = handle.trigger_scan_sync();

        // Publish 20 frames rapidly; worker should drop intermediate frames and transmit the final one (val=20)
        for val in 1u8..=20u8 {
            let mut dmx = [0u8; 512];
            dmx[0] = val;
            handle.publish_universe_frame(1, &dmx);
        }

        std::thread::sleep(Duration::from_millis(80));
        mgr.shutdown();

        let dmx_writes: Vec<u8> = state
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
        assert!(!dmx_writes.is_empty(), "expected at least one DMX write");
        assert!(
            dmx_writes.len() < 15,
            "expected drop-oldest to skip intermediate frames, got {} writes",
            dmx_writes.len()
        );
        assert_eq!(dmx_writes.last().copied(), Some(20));
    }

    #[test]
    fn hotplug_broken_pipe_releases_handle_and_reconnects_automatically() {
        let backend = Arc::new(MockSerialPortBackend::new(vec![mock_enttec_device(
            "COM6", "EN999999",
        )]));
        let state = backend.port_state("COM6");

        let mgr = UsbDmxManager::spawn_with_backend(
            backend.clone(),
            Duration::from_millis(30),
            true,
            UsbDmxPreference::default(),
        );
        let handle = mgr.handle();
        handle.update_routes(vec![UsbDmxUniverseRoute {
            universe_id: 1,
            profile: UsbDmxProfile::EnttecPro,
            device_serial: Some("EN999999".to_string()),
            port_name: None,
            port_index: 1,
        }]);
        let _ = handle.trigger_scan_sync();

        let mut dmx = [0u8; 512];
        dmx[0] = 100;
        handle.publish_universe_frame(1, &dmx);
        std::thread::sleep(Duration::from_millis(30));

        assert_eq!(state.lock().open_count, 1);

        // Simulate surprise cable pull: BrokenPipe + device disappears from OS enumeration
        state.lock().fail_write_with = Some(ErrorKind::BrokenPipe);
        backend.devices.lock().clear();
        dmx[0] = 101;
        handle.publish_universe_frame(1, &dmx);
        std::thread::sleep(Duration::from_millis(80));

        // Handle must have been dropped and binding must report Reconnecting
        assert_eq!(state.lock().closed_count, 1);
        let snap = handle.telemetry_snapshot();
        assert_eq!(snap.bindings.len(), 1);
        assert_eq!(snap.bindings[0].state, UsbDmxConnectionState::Reconnecting);

        // Simulate dongle re-plugged (even on a new OS port COM9 with the same USB serial)
        let state_new = backend.port_state("COM9");
        backend
            .devices
            .lock()
            .push(mock_enttec_device("COM9", "EN999999"));
        std::thread::sleep(Duration::from_millis(80));

        let snap2 = handle.telemetry_snapshot();
        assert_eq!(snap2.bindings[0].state, UsbDmxConnectionState::Connected);
        assert_eq!(snap2.bindings[0].resolved_port.as_deref(), Some("COM9"));
        assert_eq!(state_new.lock().open_count, 1);

        mgr.shutdown();
    }

    #[test]
    fn repro_bug1a_auto_multi_universe_claims_distinct_dongles_instead_of_colliding() {
        let mut dev1 = mock_enttec_device("COM4", "FT000001");
        dev1.suggested_profile = UsbDmxProfile::OpenDmx;
        let mut dev2 = mock_enttec_device("COM5", "FT000002");
        dev2.suggested_profile = UsbDmxProfile::OpenDmx;

        let backend = Arc::new(MockSerialPortBackend::new(vec![dev1, dev2]));
        let mgr = UsbDmxManager::spawn_with_backend(
            backend.clone(),
            Duration::from_millis(25),
            true,
            UsbDmxPreference::default(),
        );
        let handle = mgr.handle();

        // Two Auto OpenDmx universes (e.g. U1 + rollover U2 from inherit_next_universe)
        // with two physical USB-DMX dongles plugged in must bind to COM4 and COM5 respectively.
        handle.update_routes(vec![
            UsbDmxUniverseRoute {
                universe_id: 1,
                profile: UsbDmxProfile::OpenDmx,
                device_serial: None,
                port_name: None,
                port_index: 1,
            },
            UsbDmxUniverseRoute {
                universe_id: 2,
                profile: UsbDmxProfile::OpenDmx,
                device_serial: None,
                port_name: None,
                port_index: 1,
            },
        ]);
        let _ = handle.trigger_scan_sync();

        let mut dmx1 = [0u8; 512];
        dmx1[0] = 11;
        let mut dmx2 = [0u8; 512];
        dmx2[0] = 22;
        handle.publish_universe_frame(1, &dmx1);
        handle.publish_universe_frame(2, &dmx2);
        std::thread::sleep(Duration::from_millis(70));

        let snap = handle.telemetry_snapshot();
        mgr.shutdown();

        assert_eq!(snap.bindings.len(), 2);
        assert_ne!(
            snap.bindings[0].resolved_port,
            snap.bindings[1].resolved_port,
            "two Auto OpenDmx universes must not collide onto the same single-universe dongle: {:?}",
            snap.bindings
        );
        assert!(
            backend.port_state("COM5").lock().open_count >= 1,
            "second dongle COM5 was never opened for Universe 2"
        );
    }

    #[test]
    fn repro_bug1b_conflicting_explicit_routes_on_single_port_do_not_report_false_connected() {
        let mut dev1 = mock_enttec_device("COM4", "FT000001");
        dev1.suggested_profile = UsbDmxProfile::OpenDmx;
        let backend = Arc::new(MockSerialPortBackend::new(vec![dev1]));
        let mgr = UsbDmxManager::spawn_with_backend(
            backend.clone(),
            Duration::from_millis(25),
            true,
            UsbDmxPreference::default(),
        );
        let handle = mgr.handle();

        // Both universes explicitly target single-universe OpenDmx COM4:
        // Universe 2 frames cannot be transmitted on OpenDmx, so Universe 2 must NOT report Connected.
        handle.update_routes(vec![
            UsbDmxUniverseRoute {
                universe_id: 1,
                profile: UsbDmxProfile::OpenDmx,
                device_serial: None,
                port_name: Some("COM4".to_string()),
                port_index: 1,
            },
            UsbDmxUniverseRoute {
                universe_id: 2,
                profile: UsbDmxProfile::OpenDmx,
                device_serial: None,
                port_name: Some("COM4".to_string()),
                port_index: 1,
            },
        ]);
        let _ = handle.trigger_scan_sync();
        let snap = handle.telemetry_snapshot();
        mgr.shutdown();

        assert_eq!(snap.bindings[0].state, UsbDmxConnectionState::Connected);
        assert_ne!(
            snap.bindings[1].state,
            UsbDmxConnectionState::Connected,
            "conflicting second OpenDmx universe on COM4 is blackholed by worker and must not report Connected"
        );
    }
}
