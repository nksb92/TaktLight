use std::collections::{BTreeMap, VecDeque};
use std::fmt;
use std::net::Ipv4Addr;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

use super::artnet::{ARTNET_HEADER, ARTNET_PROTOCOL_VERSION};
use super::ProtocolError;

pub const OPCODE_ARTTODREQUEST: u16 = 0x8000;
pub const OPCODE_ARTTODDATA: u16 = 0x8100;
pub const OPCODE_ARTTODCONTROL: u16 = 0x8200;
pub const OPCODE_ARTRDM: u16 = 0x8300;

pub const RDM_START_CODE: u8 = 0xCC;
pub const RDM_SUB_START_CODE: u8 = 0x01;
pub const ARTRDM_VERSION_STANDARD: u8 = 0x01;

pub const CC_GET_COMMAND: u8 = 0x20;
pub const CC_GET_COMMAND_RESPONSE: u8 = 0x21;
pub const CC_SET_COMMAND: u8 = 0x30;
pub const CC_SET_COMMAND_RESPONSE: u8 = 0x31;

pub const RESPONSE_TYPE_ACK: u8 = 0x00;
pub const RESPONSE_TYPE_ACK_TIMER: u8 = 0x01;
pub const RESPONSE_TYPE_NACK_REASON: u8 = 0x02;

pub const PID_DEVICE_INFO: u16 = 0x0060;
pub const PID_DEVICE_MODEL_DESCRIPTION: u16 = 0x0080;
pub const PID_MANUFACTURER_LABEL: u16 = 0x0081;
pub const PID_DEVICE_LABEL: u16 = 0x0082;
pub const PID_DMX_PERSONALITY: u16 = 0x00E0;
pub const PID_DMX_PERSONALITY_DESCRIPTION: u16 = 0x00E1;
pub const PID_DMX_START_ADDRESS: u16 = 0x00F0;
pub const PID_IDENTIFY_DEVICE: u16 = 0x1000;

/// Default TaktLight RDM controller UID (ESTA prototyping manufacturer range `0x7FF0`).
pub const TAKTLIGHT_CONTROLLER_UID: RdmUid = RdmUid {
    manufacturer_id: 0x7FF0,
    device_id: 0x5441_4B54, // "TAKT"
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct RdmUid {
    pub manufacturer_id: u16,
    pub device_id: u32,
}

impl RdmUid {
    pub const fn new(manufacturer_id: u16, device_id: u32) -> Self {
        Self {
            manufacturer_id,
            device_id,
        }
    }

    pub fn to_bytes(self) -> [u8; 6] {
        let m = self.manufacturer_id.to_be_bytes();
        let d = self.device_id.to_be_bytes();
        [m[0], m[1], d[0], d[1], d[2], d[3]]
    }

    pub fn from_bytes(b: &[u8]) -> Result<Self, ProtocolError> {
        if b.len() < 6 {
            return Err(ProtocolError::PacketTooShort {
                expected: 6,
                actual: b.len(),
            });
        }
        Ok(Self {
            manufacturer_id: u16::from_be_bytes([b[0], b[1]]),
            device_id: u32::from_be_bytes([b[2], b[3], b[4], b[5]]),
        })
    }
}

impl fmt::Display for RdmUid {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:04X}:{:08X}", self.manufacturer_id, self.device_id)
    }
}

impl FromStr for RdmUid {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let trimmed = s.trim();
        let (m_str, d_str) = trimmed
            .split_once(':')
            .or_else(|| trimmed.split_once('-'))
            .ok_or_else(|| format!("invalid RDM UID '{trimmed}': expected MMMM:DDDDDDDD"))?;
        let manufacturer_id = u16::from_str_radix(m_str.trim(), 16)
            .map_err(|_| format!("invalid RDM manufacturer ID '{m_str}'"))?;
        let device_id = u32::from_str_radix(d_str.trim(), 16)
            .map_err(|_| format!("invalid RDM device ID '{d_str}'"))?;
        Ok(Self {
            manufacturer_id,
            device_id,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RdmMessage {
    pub dest_uid: RdmUid,
    pub src_uid: RdmUid,
    pub transaction_number: u8,
    pub port_id_or_response_type: u8,
    pub message_count: u8,
    pub sub_device: u16,
    pub command_class: u8,
    pub pid: u16,
    pub param_data: Vec<u8>,
}

/// Builds an ANSI E1.20 RDM packet payload as carried inside Art-Net `ArtRdm` (omitting the
/// leading `0xCC` start code byte, while including `0xCC` in the 16-bit RDM checksum).
pub fn build_rdm_payload(
    dest_uid: RdmUid,
    src_uid: RdmUid,
    transaction_number: u8,
    command_class: u8,
    pid: u16,
    param_data: &[u8],
) -> Vec<u8> {
    let pdl = param_data.len().min(231) as u8;
    // Total RDM message length including the implicit 0xCC start code byte, excluding 2-byte checksum
    let message_length = 24u8.saturating_add(pdl);
    let mut payload = Vec::with_capacity((message_length as usize) + 1);
    payload.push(RDM_SUB_START_CODE);
    payload.push(message_length);
    payload.extend_from_slice(&dest_uid.to_bytes());
    payload.extend_from_slice(&src_uid.to_bytes());
    payload.push(transaction_number);
    payload.push(1); // Port ID = 1 for controller requests
    payload.push(0); // Message Count
    payload.extend_from_slice(&0u16.to_be_bytes()); // Sub-Device = 0 (root)
    payload.push(command_class);
    payload.extend_from_slice(&pid.to_be_bytes());
    payload.push(pdl);
    payload.extend_from_slice(&param_data[..pdl as usize]);

    // Checksum sums implicit 0xCC + all bytes in payload before checksum
    let mut checksum: u16 = RDM_START_CODE as u16;
    for &b in &payload {
        checksum = checksum.wrapping_add(b as u16);
    }
    payload.extend_from_slice(&checksum.to_be_bytes());
    payload
}

/// Parses an RDM payload from an `ArtRdm` packet (starts at Sub-Start Code `0x01`, or accepts a
/// leading `0xCC` start code defensively).
pub fn parse_rdm_payload(raw: &[u8]) -> Result<RdmMessage, ProtocolError> {
    let slice = if raw.first() == Some(&RDM_START_CODE) {
        &raw[1..]
    } else {
        raw
    };
    if slice.len() < 25 {
        return Err(ProtocolError::PacketTooShort {
            expected: 25,
            actual: slice.len(),
        });
    }
    if slice[0] != RDM_SUB_START_CODE {
        return Err(ProtocolError::SendFailed(format!(
            "unexpected RDM sub-start code 0x{:02x}",
            slice[0]
        )));
    }
    let message_length = slice[1] as usize;
    // Payload without 0xCC has (message_length - 1) body bytes + 2 checksum bytes
    let expected_total = message_length.saturating_add(1);
    if message_length < 24 || slice.len() < expected_total {
        return Err(ProtocolError::PacketTooShort {
            expected: expected_total.max(25),
            actual: slice.len(),
        });
    }

    let body_len = message_length - 1;
    let mut calc: u16 = RDM_START_CODE as u16;
    for &b in &slice[..body_len] {
        calc = calc.wrapping_add(b as u16);
    }
    let wire_checksum = u16::from_be_bytes([slice[body_len], slice[body_len + 1]]);
    if calc != wire_checksum {
        return Err(ProtocolError::SendFailed(format!(
            "RDM checksum mismatch: expected 0x{calc:04x}, got 0x{wire_checksum:04x}"
        )));
    }

    let dest_uid = RdmUid::from_bytes(&slice[2..8])?;
    let src_uid = RdmUid::from_bytes(&slice[8..14])?;
    let transaction_number = slice[14];
    let port_id_or_response_type = slice[15];
    let message_count = slice[16];
    let sub_device = u16::from_be_bytes([slice[17], slice[18]]);
    let command_class = slice[19];
    let pid = u16::from_be_bytes([slice[20], slice[21]]);
    let pdl = slice[22] as usize;
    if 23 + pdl > body_len {
        return Err(ProtocolError::PacketTooShort {
            expected: 23 + pdl + 2,
            actual: slice.len(),
        });
    }
    let param_data = slice[23..23 + pdl].to_vec();

    Ok(RdmMessage {
        dest_uid,
        src_uid,
        transaction_number,
        port_id_or_response_type,
        message_count,
        sub_device,
        command_class,
        pid,
        param_data,
    })
}

/// Builds an Art-Net 4 `ArtTodRequest` packet (`OpCode 0x8000`) requesting the Table of Devices
/// for up to 32 `(subnet << 4 | uni)` port addresses on `net`.
pub fn build_art_tod_request(net: u8, addresses: &[u8]) -> Vec<u8> {
    let count = addresses.len().min(32);
    let mut pkt = vec![0u8; 24 + 32];
    pkt[0..8].copy_from_slice(ARTNET_HEADER);
    pkt[8..10].copy_from_slice(&OPCODE_ARTTODREQUEST.to_le_bytes());
    pkt[10..12].copy_from_slice(&ARTNET_PROTOCOL_VERSION.to_be_bytes());
    // 12..14 Filler1/Filler2, 14..21 Spare1..Spare7
    pkt[21] = net & 0x7F;
    pkt[22] = 0x00; // Command: TodFull
    pkt[23] = count as u8;
    for (idx, &addr) in addresses.iter().take(count).enumerate() {
        pkt[24 + idx] = addr;
    }
    pkt
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArtTodDataPacket {
    pub rdm_version: u8,
    pub port: u8,
    pub bind_index: u8,
    pub net: u8,
    pub subnet: u8,
    pub uni: u8,
    pub uid_total: u16,
    pub block_count: u8,
    pub uids: Vec<RdmUid>,
}

/// Parses an Art-Net 4 `ArtTodData` packet (`OpCode 0x8100`).
pub fn parse_art_tod_data(buf: &[u8]) -> Result<ArtTodDataPacket, ProtocolError> {
    if buf.len() < 28 {
        return Err(ProtocolError::PacketTooShort {
            expected: 28,
            actual: buf.len(),
        });
    }
    if &buf[0..8] != ARTNET_HEADER {
        return Err(ProtocolError::InvalidArtNetHeader);
    }
    let opcode = u16::from_le_bytes([buf[8], buf[9]]);
    if opcode != OPCODE_ARTTODDATA {
        return Err(ProtocolError::InvalidOpCode {
            expected: OPCODE_ARTTODDATA,
            actual: opcode,
        });
    }
    let rdm_version = buf[12];
    let port = buf[13];
    let bind_index = buf[20];
    let net = buf[21] & 0x7F;
    let address = buf[23];
    let subnet = (address >> 4) & 0x0F;
    let uni = address & 0x0F;
    let uid_total = u16::from_be_bytes([buf[24], buf[25]]);
    let block_count = buf[26];
    let uid_count = buf[27] as usize;
    let needed = 28 + uid_count * 6;
    if buf.len() < needed {
        return Err(ProtocolError::PacketTooShort {
            expected: needed,
            actual: buf.len(),
        });
    }
    let mut uids = Vec::with_capacity(uid_count);
    for i in 0..uid_count {
        let off = 28 + i * 6;
        uids.push(RdmUid::from_bytes(&buf[off..off + 6])?);
    }
    Ok(ArtTodDataPacket {
        rdm_version,
        port,
        bind_index,
        net,
        subnet,
        uni,
        uid_total,
        block_count,
        uids,
    })
}

/// Wraps an RDM payload inside an Art-Net 4 `ArtRdm` packet (`OpCode 0x8300`).
pub fn build_art_rdm_packet(net: u8, subnet: u8, uni: u8, rdm_payload: &[u8]) -> Vec<u8> {
    let mut pkt = Vec::with_capacity(24 + rdm_payload.len());
    pkt.extend_from_slice(ARTNET_HEADER);
    pkt.extend_from_slice(&OPCODE_ARTRDM.to_le_bytes());
    pkt.extend_from_slice(&ARTNET_PROTOCOL_VERSION.to_be_bytes());
    pkt.push(ARTRDM_VERSION_STANDARD); // 12: RdmVer
    pkt.push(0); // 13: Filler2
    pkt.extend_from_slice(&[0u8; 7]); // 14..21: Spare1..7
    pkt.push(net & 0x7F); // 21: Net
    pkt.push(0x00); // 22: Command = ArProcess
    pkt.push(((subnet & 0x0F) << 4) | (uni & 0x0F)); // 23: Address
    pkt.extend_from_slice(rdm_payload);
    pkt
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArtRdmPacket {
    pub rdm_version: u8,
    pub net: u8,
    pub subnet: u8,
    pub uni: u8,
    pub message: RdmMessage,
}

/// Parses an Art-Net 4 `ArtRdm` packet (`OpCode 0x8300`) and validates its inner RDM checksum.
pub fn parse_art_rdm_packet(buf: &[u8]) -> Result<ArtRdmPacket, ProtocolError> {
    if buf.len() < 24 + 25 {
        return Err(ProtocolError::PacketTooShort {
            expected: 24 + 25,
            actual: buf.len(),
        });
    }
    if &buf[0..8] != ARTNET_HEADER {
        return Err(ProtocolError::InvalidArtNetHeader);
    }
    let opcode = u16::from_le_bytes([buf[8], buf[9]]);
    if opcode != OPCODE_ARTRDM {
        return Err(ProtocolError::InvalidOpCode {
            expected: OPCODE_ARTRDM,
            actual: opcode,
        });
    }
    let rdm_version = buf[12];
    let net = buf[21] & 0x7F;
    let address = buf[23];
    let subnet = (address >> 4) & 0x0F;
    let uni = address & 0x0F;
    let message = parse_rdm_payload(&buf[24..])?;
    Ok(ArtRdmPacket {
        rdm_version,
        net,
        subnet,
        uni,
        message,
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RdmPersonalityEntry {
    pub index: u8,
    pub footprint: u16,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RdmDeviceInfo {
    pub uid: String,
    pub node_ip: Ipv4Addr,
    pub net: u8,
    pub subnet: u8,
    pub uni: u8,
    pub dmx_start_address: Option<u16>,
    pub dmx_footprint: Option<u16>,
    pub current_personality: Option<u8>,
    pub personality_count: Option<u8>,
    #[serde(default)]
    pub personalities: Vec<RdmPersonalityEntry>,
    pub model_description: Option<String>,
    pub manufacturer_label: Option<String>,
    pub device_label: Option<String>,
    pub identify_active: bool,
    pub last_seen_sec: f64,
}

#[derive(Debug, Clone)]
pub struct QueuedArtNetTx {
    pub target_ip: Ipv4Addr,
    pub payload: Vec<u8>,
}

/// Tracks RDM responders discovered behind Art-Net nodes and manages non-blocking probe/command queues.
#[derive(Debug, Default, Clone)]
pub struct RdmDiscoveryTracker {
    devices: BTreeMap<RdmUid, RdmDeviceInfo>,
    tx_queue: VecDeque<QueuedArtNetTx>,
    next_txn: u8,
}

impl RdmDiscoveryTracker {
    pub fn new() -> Self {
        Self::default()
    }

    fn alloc_txn(&mut self) -> u8 {
        let t = self.next_txn;
        self.next_txn = self.next_txn.wrapping_add(1);
        t
    }

    pub fn devices(&self) -> Vec<RdmDeviceInfo> {
        self.devices.values().cloned().collect()
    }

    pub fn get_device(&self, uid: RdmUid) -> Option<&RdmDeviceInfo> {
        self.devices.get(&uid)
    }

    pub fn pop_next_tx(&mut self) -> Option<QueuedArtNetTx> {
        self.tx_queue.pop_front()
    }

    pub fn enqueue_tod_request(
        &mut self,
        target_ip: Ipv4Addr,
        net: u8,
        addresses: &[u8],
    ) {
        let addrs: Vec<u8> = if addresses.is_empty() {
            vec![0]
        } else {
            addresses.to_vec()
        };
        for chunk in addrs.chunks(32) {
            self.tx_queue.push_back(QueuedArtNetTx {
                target_ip,
                payload: build_art_tod_request(net, chunk),
            });
        }
    }

    pub fn enqueue_rdm_command(
        &mut self,
        uid: RdmUid,
        command_class: u8,
        pid: u16,
        param_data: &[u8],
    ) -> Result<(), String> {
        let dev = self
            .devices
            .get(&uid)
            .ok_or_else(|| format!("RDM device '{uid}' not discovered"))?;
        let target_ip = dev.node_ip;
        let net = dev.net;
        let subnet = dev.subnet;
        let uni = dev.uni;
        let txn = self.alloc_txn();
        let rdm = build_rdm_payload(
            uid,
            TAKTLIGHT_CONTROLLER_UID,
            txn,
            command_class,
            pid,
            param_data,
        );
        let pkt = build_art_rdm_packet(net, subnet, uni, &rdm);
        self.tx_queue.push_back(QueuedArtNetTx {
            target_ip,
            payload: pkt,
        });
        Ok(())
    }

    pub fn enqueue_set_dmx_address(&mut self, uid: RdmUid, dmx_address: u16) -> Result<(), String> {
        if !(1..=512).contains(&dmx_address) {
            return Err(format!("invalid DMX address {dmx_address}: expected 1..=512"));
        }
        self.enqueue_rdm_command(uid, CC_SET_COMMAND, PID_DMX_START_ADDRESS, &dmx_address.to_be_bytes())?;
        // Queue a follow-up GET to confirm the new address
        self.enqueue_rdm_command(uid, CC_GET_COMMAND, PID_DMX_START_ADDRESS, &[])?;
        if let Some(dev) = self.devices.get_mut(&uid) {
            dev.dmx_start_address = Some(dmx_address);
        }
        Ok(())
    }

    pub fn enqueue_set_personality(&mut self, uid: RdmUid, personality: u8) -> Result<(), String> {
        if personality == 0 {
            return Err("invalid RDM personality 0: expected >= 1".to_string());
        }
        self.enqueue_rdm_command(uid, CC_SET_COMMAND, PID_DMX_PERSONALITY, &[personality])?;
        self.enqueue_rdm_command(uid, CC_GET_COMMAND, PID_DEVICE_INFO, &[])?;
        if let Some(dev) = self.devices.get_mut(&uid) {
            dev.current_personality = Some(personality);
        }
        Ok(())
    }

    pub fn enqueue_set_identify(&mut self, uid: RdmUid, identify: bool) -> Result<(), String> {
        self.enqueue_rdm_command(
            uid,
            CC_SET_COMMAND,
            PID_IDENTIFY_DEVICE,
            &[if identify { 1 } else { 0 }],
        )?;
        if let Some(dev) = self.devices.get_mut(&uid) {
            dev.identify_active = identify;
        }
        Ok(())
    }

    pub fn record_tod_data(
        &mut self,
        node_ip: Ipv4Addr,
        tod: &ArtTodDataPacket,
        now_sec: f64,
    ) {
        for &uid in &tod.uids {
            let is_new = !self.devices.contains_key(&uid);
            let entry = self.devices.entry(uid).or_insert_with(|| RdmDeviceInfo {
                uid: uid.to_string(),
                node_ip,
                net: tod.net,
                subnet: tod.subnet,
                uni: tod.uni,
                dmx_start_address: None,
                dmx_footprint: None,
                current_personality: None,
                personality_count: None,
                personalities: Vec::new(),
                model_description: None,
                manufacturer_label: None,
                device_label: None,
                identify_active: false,
                last_seen_sec: now_sec,
            });
            entry.node_ip = node_ip;
            entry.net = tod.net;
            entry.subnet = tod.subnet;
            entry.uni = tod.uni;
            entry.last_seen_sec = now_sec;

            if is_new || entry.dmx_start_address.is_none() {
                let _ = self.enqueue_rdm_command(uid, CC_GET_COMMAND, PID_DEVICE_INFO, &[]);
                let _ = self.enqueue_rdm_command(
                    uid,
                    CC_GET_COMMAND,
                    PID_DEVICE_MODEL_DESCRIPTION,
                    &[],
                );
                let _ = self.enqueue_rdm_command(uid, CC_GET_COMMAND, PID_MANUFACTURER_LABEL, &[]);
                let _ = self.enqueue_rdm_command(uid, CC_GET_COMMAND, PID_DEVICE_LABEL, &[]);
            }
        }
    }

    pub fn record_art_rdm_response(
        &mut self,
        node_ip: Ipv4Addr,
        pkt: &ArtRdmPacket,
        now_sec: f64,
    ) {
        let msg = &pkt.message;
        if msg.command_class != CC_GET_COMMAND_RESPONSE
            && msg.command_class != CC_SET_COMMAND_RESPONSE
        {
            return;
        }
        if msg.port_id_or_response_type != RESPONSE_TYPE_ACK {
            return;
        }
        let uid = msg.src_uid;
        let mut personalities_to_query: Vec<u8> = Vec::new();
        {
            let entry = self.devices.entry(uid).or_insert_with(|| RdmDeviceInfo {
                uid: uid.to_string(),
                node_ip,
                net: pkt.net,
                subnet: pkt.subnet,
                uni: pkt.uni,
                dmx_start_address: None,
                dmx_footprint: None,
                current_personality: None,
                personality_count: None,
                personalities: Vec::new(),
                model_description: None,
                manufacturer_label: None,
                device_label: None,
                identify_active: false,
                last_seen_sec: now_sec,
            });
            entry.node_ip = node_ip;
            entry.last_seen_sec = now_sec;

            match msg.pid {
                PID_DEVICE_INFO if msg.param_data.len() >= 19 => {
                    let footprint = u16::from_be_bytes([msg.param_data[10], msg.param_data[11]]);
                    let cur_pers = msg.param_data[12];
                    let pers_count = msg.param_data[13];
                    let start_addr = u16::from_be_bytes([msg.param_data[14], msg.param_data[15]]);
                    entry.dmx_footprint = Some(footprint);
                    entry.current_personality = Some(cur_pers);
                    entry.personality_count = Some(pers_count);
                    if (1..=512).contains(&start_addr) {
                        entry.dmx_start_address = Some(start_addr);
                    }
                    if entry.personalities.is_empty() && pers_count > 0 {
                        for p in 1..=pers_count.min(16) {
                            personalities_to_query.push(p);
                        }
                    }
                }
                PID_DMX_START_ADDRESS if msg.param_data.len() >= 2 => {
                    let addr = u16::from_be_bytes([msg.param_data[0], msg.param_data[1]]);
                    if (1..=512).contains(&addr) {
                        entry.dmx_start_address = Some(addr);
                    }
                }
                PID_DMX_PERSONALITY if msg.param_data.len() >= 2 => {
                    entry.current_personality = Some(msg.param_data[0]);
                    entry.personality_count = Some(msg.param_data[1]);
                }
                PID_DMX_PERSONALITY_DESCRIPTION if msg.param_data.len() >= 3 => {
                    let idx = msg.param_data[0];
                    let footprint = u16::from_be_bytes([msg.param_data[1], msg.param_data[2]]);
                    let desc = String::from_utf8_lossy(&msg.param_data[3..])
                        .trim_end_matches('\0')
                        .trim()
                        .to_string();
                    if let Some(existing) = entry.personalities.iter_mut().find(|p| p.index == idx)
                    {
                        existing.footprint = footprint;
                        existing.description = desc;
                    } else {
                        entry.personalities.push(RdmPersonalityEntry {
                            index: idx,
                            footprint,
                            description: desc,
                        });
                        entry.personalities.sort_by_key(|p| p.index);
                    }
                }
                PID_DEVICE_MODEL_DESCRIPTION => {
                    let text = String::from_utf8_lossy(&msg.param_data)
                        .trim_end_matches('\0')
                        .trim()
                        .to_string();
                    if !text.is_empty() {
                        entry.model_description = Some(text);
                    }
                }
                PID_MANUFACTURER_LABEL => {
                    let text = String::from_utf8_lossy(&msg.param_data)
                        .trim_end_matches('\0')
                        .trim()
                        .to_string();
                    if !text.is_empty() {
                        entry.manufacturer_label = Some(text);
                    }
                }
                PID_DEVICE_LABEL => {
                    let text = String::from_utf8_lossy(&msg.param_data)
                        .trim_end_matches('\0')
                        .trim()
                        .to_string();
                    if !text.is_empty() {
                        entry.device_label = Some(text);
                    }
                }
                PID_IDENTIFY_DEVICE if !msg.param_data.is_empty() => {
                    entry.identify_active = msg.param_data[0] != 0;
                }
                _ => {}
            }
        }

        for p_idx in personalities_to_query {
            let _ = self.enqueue_rdm_command(
                uid,
                CC_GET_COMMAND,
                PID_DMX_PERSONALITY_DESCRIPTION,
                &[p_idx],
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_mock_rdm_response(
        src_uid: RdmUid,
        command_class: u8,
        pid: u16,
        param_data: &[u8],
    ) -> Vec<u8> {
        let mut pkt = build_rdm_payload(
            TAKTLIGHT_CONTROLLER_UID,
            src_uid,
            1,
            command_class,
            pid,
            param_data,
        );
        // Set response_type = RESPONSE_TYPE_ACK (0x00) at index 15 and recompute checksum
        let body_len = pkt.len() - 2;
        pkt[15] = RESPONSE_TYPE_ACK;
        let mut checksum: u16 = RDM_START_CODE as u16;
        for &b in &pkt[..body_len] {
            checksum = checksum.wrapping_add(b as u16);
        }
        pkt[body_len..].copy_from_slice(&checksum.to_be_bytes());
        pkt
    }

    #[test]
    fn rdm_uid_parses_formats_and_roundtrips_bytes() {
        let uid: RdmUid = "12AB:00345678".parse().expect("parse UID");
        assert_eq!(uid.manufacturer_id, 0x12AB);
        assert_eq!(uid.device_id, 0x0034_5678);
        assert_eq!(uid.to_string(), "12AB:00345678");
        assert_eq!(RdmUid::from_bytes(&uid.to_bytes()).unwrap(), uid);
        assert!("not-a-uid".parse::<RdmUid>().is_err());
    }

    #[test]
    fn art_tod_request_tod_data_and_art_rdm_packets_roundtrip_with_checksum_verification() {
        let req = build_art_tod_request(1, &[0x00, 0x01, 0x12]);
        assert_eq!(&req[0..8], ARTNET_HEADER);
        assert_eq!(u16::from_le_bytes([req[8], req[9]]), OPCODE_ARTTODREQUEST);
        assert_eq!(req[21], 1);
        assert_eq!(req[23], 3);
        assert_eq!(&req[24..27], &[0x00, 0x01, 0x12]);

        // Build mock ArtTodData containing 2 moving-head responder UIDs
        let uid1 = RdmUid::new(0x4D50, 0x0000_0001);
        let uid2 = RdmUid::new(0x4D50, 0x0000_0002);
        let mut tod = vec![0u8; 28 + 12];
        tod[0..8].copy_from_slice(ARTNET_HEADER);
        tod[8..10].copy_from_slice(&OPCODE_ARTTODDATA.to_le_bytes());
        tod[10..12].copy_from_slice(&ARTNET_PROTOCOL_VERSION.to_be_bytes());
        tod[12] = ARTRDM_VERSION_STANDARD;
        tod[13] = 1;
        tod[20] = 1;
        tod[21] = 0; // net 0
        tod[23] = 0x01; // subnet 0, uni 1
        tod[24..26].copy_from_slice(&2u16.to_be_bytes());
        tod[27] = 2;
        tod[28..34].copy_from_slice(&uid1.to_bytes());
        tod[34..40].copy_from_slice(&uid2.to_bytes());

        let parsed_tod = parse_art_tod_data(&tod).expect("valid ArtTodData");
        assert_eq!(parsed_tod.net, 0);
        assert_eq!(parsed_tod.subnet, 0);
        assert_eq!(parsed_tod.uni, 1);
        assert_eq!(parsed_tod.uids, vec![uid1, uid2]);

        // Build & parse ArtRdm SET_DMX_START_ADDRESS packet
        let rdm_payload = build_rdm_payload(
            uid1,
            TAKTLIGHT_CONTROLLER_UID,
            7,
            CC_SET_COMMAND,
            PID_DMX_START_ADDRESS,
            &129u16.to_be_bytes(),
        );
        let art_rdm = build_art_rdm_packet(0, 0, 1, &rdm_payload);
        let parsed_rdm = parse_art_rdm_packet(&art_rdm).expect("valid ArtRdm");
        assert_eq!(parsed_rdm.message.dest_uid, uid1);
        assert_eq!(parsed_rdm.message.pid, PID_DMX_START_ADDRESS);
        assert_eq!(parsed_rdm.message.param_data, vec![0x00, 0x81]);

        // Corrupted checksum must be rejected
        let mut corrupted = art_rdm.clone();
        let last = corrupted.len() - 1;
        corrupted[last] ^= 0xFF;
        assert!(parse_art_rdm_packet(&corrupted).is_err());
    }

    #[test]
    fn rdm_discovery_tracker_tracks_devices_probes_info_and_updates_address_and_personality() {
        let mut tracker = RdmDiscoveryTracker::new();
        let node_ip = Ipv4Addr::new(192, 168, 1, 90);
        let uid = RdmUid::new(0x1999, 0x0000_0042);

        let tod = ArtTodDataPacket {
            rdm_version: 1,
            port: 1,
            bind_index: 1,
            net: 0,
            subnet: 0,
            uni: 0,
            uid_total: 1,
            block_count: 0,
            uids: vec![uid],
        };
        tracker.record_tod_data(node_ip, &tod, 1.0);
        // Should queue 4 initial GET probes (DEVICE_INFO, MODEL, MANUFACTURER, LABEL)
        let mut queued = 0;
        while tracker.pop_next_tx().is_some() {
            queued += 1;
        }
        assert_eq!(queued, 4);

        // Simulate DEVICE_INFO response (19 bytes: footprint=17, cur_pers=1, count=2, start_addr=33)
        let mut info_data = vec![0u8; 19];
        info_data[10..12].copy_from_slice(&17u16.to_be_bytes());
        info_data[12] = 1;
        info_data[13] = 2;
        info_data[14..16].copy_from_slice(&33u16.to_be_bytes());
        let resp_info = build_art_rdm_packet(
            0,
            0,
            0,
            &build_mock_rdm_response(uid, CC_GET_COMMAND_RESPONSE, PID_DEVICE_INFO, &info_data),
        );
        let parsed_info = parse_art_rdm_packet(&resp_info).unwrap();
        tracker.record_art_rdm_response(node_ip, &parsed_info, 1.5);

        let dev = tracker.get_device(uid).unwrap();
        assert_eq!(dev.dmx_start_address, Some(33));
        assert_eq!(dev.dmx_footprint, Some(17));
        assert_eq!(dev.current_personality, Some(1));
        assert_eq!(dev.personality_count, Some(2));

        // Simulate model label & personality description responses
        let resp_model = build_art_rdm_packet(
            0,
            0,
            0,
            &build_mock_rdm_response(
                uid,
                CC_GET_COMMAND_RESPONSE,
                PID_DEVICE_MODEL_DESCRIPTION,
                b"Pro Spot 300",
            ),
        );
        tracker.record_art_rdm_response(node_ip, &parse_art_rdm_packet(&resp_model).unwrap(), 1.6);

        let mut p_desc = vec![1u8, 0x00, 17u8];
        p_desc.extend_from_slice(b"17ch Extended");
        let resp_pdesc = build_art_rdm_packet(
            0,
            0,
            0,
            &build_mock_rdm_response(
                uid,
                CC_GET_COMMAND_RESPONSE,
                PID_DMX_PERSONALITY_DESCRIPTION,
                &p_desc,
            ),
        );
        tracker.record_art_rdm_response(node_ip, &parse_art_rdm_packet(&resp_pdesc).unwrap(), 1.7);

        let dev = tracker.get_device(uid).unwrap();
        assert_eq!(dev.model_description.as_deref(), Some("Pro Spot 300"));
        assert_eq!(dev.personalities.len(), 1);
        assert_eq!(dev.personalities[0].description, "17ch Extended");

        // Enqueue SET address & SET personality & IDENTIFY
        tracker.enqueue_set_dmx_address(uid, 65).unwrap();
        tracker.enqueue_set_personality(uid, 2).unwrap();
        tracker.enqueue_set_identify(uid, true).unwrap();
        let dev = tracker.get_device(uid).unwrap();
        assert_eq!(dev.dmx_start_address, Some(65));
        assert_eq!(dev.current_personality, Some(2));
        assert!(dev.identify_active);
        assert!(tracker.enqueue_set_dmx_address(uid, 0).is_err());
        assert!(tracker.enqueue_set_dmx_address(uid, 513).is_err());
    }
}
