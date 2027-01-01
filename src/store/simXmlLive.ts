import type {
  HazerLaneDef,
  LiveColorListDef,
  LiveColorSwatchDef,
  LiveFaderDef,
  LiveLabelAlign,
  LiveLabelFontSize,
  LiveTabDef,
  LiveTabItemDef,
  LiveTabItemKind,
  LiveTabSectionDef,
  LiveTabTriggerMode,
  MidiBindingDef,
  MidiTarget,
} from "../lib/liveControlLogic";

export function parseLiveConsoleXml(doc: Document): {
  midi_mappings: MidiBindingDef[];
  hazer_lanes: HazerLaneDef[];
  live_faders: LiveFaderDef[];
  color_lists: LiveColorListDef[];
  live_main_color?: string;
  live_accent_color?: string;
  active_color_list_id?: string | null;
  live_tabs: LiveTabDef[];
} {
  const midi_mappings: MidiBindingDef[] = [];
  doc
    .querySelectorAll("MidiMappings > Binding, MidiMappings > MidiBinding")
    .forEach((el) => {
      const kindRaw = (el.getAttribute("kind") || "note").trim().toLowerCase();
      const kind: MidiBindingDef["kind"] =
        kindRaw === "control_change" || kindRaw === "cc"
          ? "control_change"
          : "note";
      const targetType = (el.getAttribute("target_type") || "")
        .trim()
        .toLowerCase();
      const targetRef = (el.getAttribute("target_ref") || "").trim();
      const multRaw = Number.parseFloat(el.getAttribute("multiplier") || "");
      let target: MidiTarget | null = null;
      switch (targetType) {
        case "grand_master":
          target = { type: "grand_master" };
          break;
        case "blackout":
          target = { type: "blackout" };
          break;
        case "tap_tempo":
          target = { type: "tap_tempo" };
          break;
        case "flash_strobe":
          target = { type: "flash_strobe" };
          break;
        case "speed_multiplier":
          target = {
            type: "speed_multiplier",
            multiplier: Number.isFinite(multRaw)
              ? Math.max(0, Math.min(8, multRaw))
              : 1.0,
          };
          break;
        case "speed_freeze":
          target = { type: "speed_freeze" };
          break;
        case "group_dimmer":
          if (targetRef) {
            target = { type: "group_dimmer", group_id: targetRef };
          }
          break;
        case "scene_trigger":
          if (targetRef) {
            target = { type: "scene_trigger", scene_id: targetRef };
          }
          break;
        case "autopilot_toggle":
          target = { type: "autopilot_toggle" };
          break;
        case "autopilot_lock_tier":
          target = { type: "autopilot_lock_tier" };
          break;
        case "autopilot_next_scene":
          target = { type: "autopilot_next_scene" };
          break;
        case "autopilot_next_color":
          target = { type: "autopilot_next_color" };
          break;
        case "midi_bank_prev":
          target = { type: "midi_bank_prev" };
          break;
        case "midi_bank_next":
          target = { type: "midi_bank_next" };
          break;
        case "midi_bank_select": {
          const bk = Number.parseInt(targetRef, 10);
          if (Number.isFinite(bk)) {
            target = {
              type: "midi_bank_select",
              bank: Math.max(0, Math.min(7, bk)),
            };
          }
          break;
        }
        case "hazer_arm":
          if (targetRef) target = { type: "hazer_arm", lane_id: targetRef };
          break;
        case "hazer_burst":
          if (targetRef) target = { type: "hazer_burst", lane_id: targetRef };
          break;
        case "hazer_level":
          if (targetRef) target = { type: "hazer_level", lane_id: targetRef };
          break;
        case "live_fader":
          if (targetRef) target = { type: "live_fader", fader_id: targetRef };
          break;
        case "cue_go":
          target = { type: "cue_go" };
          break;
        case "cue_back":
          target = { type: "cue_back" };
          break;
      }
      if (!target) return;
      const chRaw = Number.parseInt(el.getAttribute("channel") || "", 10);
      const channel = Number.isFinite(chRaw)
        ? Math.max(0, Math.min(255, chRaw))
        : 255;
      const numRaw = Number.parseInt(el.getAttribute("number") || "", 10);
      const number = Number.isFinite(numRaw) ? numRaw & 0x7f : 0;
      const bankRaw = el.getAttribute("bank");
      const parsedBank =
        bankRaw !== null && bankRaw !== ""
          ? Number.parseInt(bankRaw, 10)
          : Number.NaN;
      const bank = Number.isFinite(parsedBank)
        ? Math.max(0, Math.min(7, parsedBank))
        : undefined;
      const fbAttr = el.getAttribute("feedback");
      const feedback_enabled = fbAttr === null ? true : fbAttr !== "false";
      const fbOnRaw = Number.parseInt(el.getAttribute("feedback_on") || "", 10);
      const feedback_on_value = Number.isFinite(fbOnRaw) ? fbOnRaw & 0x7f : 127;
      const fbOffRaw = Number.parseInt(
        el.getAttribute("feedback_off") || "",
        10,
      );
      const feedback_off_value = Number.isFinite(fbOffRaw)
        ? fbOffRaw & 0x7f
        : 0;
      const fbIdleAttr = el.getAttribute("feedback_idle");
      const fbIdleRaw =
        fbIdleAttr !== null ? Number.parseInt(fbIdleAttr, 10) : Number.NaN;
      const feedback_idle_value = Number.isFinite(fbIdleRaw)
        ? fbIdleRaw & 0x7f
        : undefined;
      const fbChAttr = el.getAttribute("feedback_channel");
      const fbChRaw =
        fbChAttr !== null ? Number.parseInt(fbChAttr, 10) : Number.NaN;
      const feedback_channel = Number.isFinite(fbChRaw)
        ? fbChRaw & 0x0f
        : undefined;
      const rawId = (el.getAttribute("id") || "").trim();
      midi_mappings.push({
        id: rawId || `midi_${midi_mappings.length + 1}`,
        channel,
        kind,
        number,
        target,
        ...(bank !== undefined ? { bank } : {}),
        feedback_enabled,
        feedback_on_value,
        feedback_off_value,
        ...(feedback_idle_value !== undefined ? { feedback_idle_value } : {}),
        ...(feedback_channel !== undefined ? { feedback_channel } : {}),
      });
    });

  const hazer_lanes: HazerLaneDef[] = [];
  doc.querySelectorAll("HazerLanes > HazerLane").forEach((el) => {
    const id = (el.getAttribute("id") || "").trim();
    const name = (el.getAttribute("name") || id || "Hazer").trim();
    const universe = Number.parseInt(el.getAttribute("universe") || "1", 10);
    const output_channel = Number.parseInt(
      el.getAttribute("output_channel") || "0",
      10,
    );
    if (!id || !Number.isFinite(universe) || universe < 1) return;
    if (
      !Number.isFinite(output_channel) ||
      output_channel < 1 ||
      output_channel > 512
    ) {
      return;
    }
    const fanRaw = Number.parseInt(el.getAttribute("fan_channel") || "", 10);
    const maxDmxRaw = Number.parseInt(
      el.getAttribute("max_output_dmx") || "255",
      10,
    );
    const maxBurstRaw = Number.parseFloat(
      el.getAttribute("max_burst_sec") || "10",
    );
    const cooldownRaw = Number.parseFloat(
      el.getAttribute("cooldown_sec") || "0",
    );
    const fixture_id = el.getAttribute("fixture_id")?.trim() || null;
    hazer_lanes.push({
      id,
      name,
      universe,
      output_channel,
      fan_channel:
        Number.isFinite(fanRaw) && fanRaw >= 1 && fanRaw <= 512 ? fanRaw : null,
      max_output_dmx: Number.isFinite(maxDmxRaw)
        ? Math.max(1, Math.min(255, maxDmxRaw))
        : 255,
      max_burst_sec: Number.isFinite(maxBurstRaw)
        ? Math.max(1, Math.min(60, maxBurstRaw))
        : 10,
      cooldown_sec: Number.isFinite(cooldownRaw)
        ? Math.max(0, Math.min(120, cooldownRaw))
        : 0,
      fixture_id,
    });
  });

  const live_faders: LiveFaderDef[] = [];
  doc.querySelectorAll("LiveFaders > LiveFader").forEach((el) => {
    const id = (el.getAttribute("id") || "").trim();
    const fName = (el.getAttribute("name") || id || "Fader").trim();
    const kind = (el.getAttribute("kind") || "").trim().toLowerCase();
    if (!id || !kind) return;
    const prioRaw = Number.parseInt(el.getAttribute("priority") || "5", 10);
    const priority = Number.isFinite(prioRaw)
      ? Math.max(0, Math.min(10, prioRaw))
      : 5;
    const color = el.getAttribute("color")?.trim() || null;
    if (kind === "raw_dmx") {
      const channels: Array<{ universe: number; channel: number }> = [];
      (el.getAttribute("channels") || "").split(",").forEach((tok) => {
        const clean = tok.trim().replace(/^u/i, "");
        const [uStr, cStr] = clean.split(":");
        if (!uStr || !cStr) return;
        const u = Number.parseInt(uStr, 10);
        const c = Number.parseInt(cStr.replace(/^ch/i, ""), 10);
        if (
          Number.isFinite(u) &&
          u >= 1 &&
          Number.isFinite(c) &&
          c >= 1 &&
          c <= 512
        ) {
          channels.push({ universe: u, channel: c });
        }
      });
      if (channels.length === 0) return;
      const mm = (el.getAttribute("merge_mode") || "htp").trim().toLowerCase();
      live_faders.push({
        id,
        name: fName,
        source: {
          kind: "raw_dmx",
          channels,
          merge_mode: mm === "ltp" ? "ltp" : "htp",
        },
        priority,
        color,
      });
    } else if (kind === "scene_intensity") {
      const scene_id = (el.getAttribute("scene_id") || "").trim();
      if (!scene_id) return;
      live_faders.push({
        id,
        name: fName,
        source: { kind: "scene_intensity", scene_id },
        priority,
        color,
      });
    } else if (kind === "group_dimmer") {
      const group_id = (el.getAttribute("group_id") || "").trim();
      if (!group_id) return;
      live_faders.push({
        id,
        name: fName,
        source: { kind: "group_dimmer", group_id },
        priority,
        color,
      });
    }
  });

  const color_lists: LiveColorListDef[] = [];
  const colorMixEl = doc.querySelector("LiveColorMix");
  const live_main_color =
    colorMixEl?.getAttribute("main_color")?.trim().toUpperCase() || undefined;
  const live_accent_color =
    colorMixEl?.getAttribute("accent_color")?.trim().toUpperCase() || undefined;
  const active_color_list_id =
    colorMixEl?.getAttribute("active_list_id")?.trim() || null;
  if (colorMixEl) {
    colorMixEl.querySelectorAll("ColorList").forEach((listEl) => {
      const id = (listEl.getAttribute("id") || "").trim();
      const name = (listEl.getAttribute("name") || "").trim();
      if (!id || !name) return;
      const swatches: LiveColorSwatchDef[] = [];
      listEl.querySelectorAll("Swatch").forEach((swEl) => {
        const hex = (swEl.getAttribute("hex") || "").trim().toUpperCase();
        if (!hex) return;
        const sName = (swEl.getAttribute("name") || "").trim() || hex;
        swatches.push({ name: sName, hex });
      });
      color_lists.push({ id, name, swatches });
    });
  }

  const live_tabs: LiveTabDef[] = [];
  doc.querySelectorAll("LiveTabs > LiveTab").forEach((tabEl) => {
    const id = (tabEl.getAttribute("id") || "").trim();
    const name = (tabEl.getAttribute("name") || "").trim();
    if (!id || !name) return;
    const color = tabEl.getAttribute("color")?.trim() || null;
    const auto_append_scenes =
      (tabEl.getAttribute("auto_append_scenes") || "").trim().toLowerCase() ===
      "true";
    const sections: LiveTabSectionDef[] = [];
    tabEl.querySelectorAll(":scope > Section").forEach((secEl) => {
      const sid = (secEl.getAttribute("id") || "").trim();
      const sname = (secEl.getAttribute("name") || "").trim();
      if (!sid || !sname) return;
      sections.push({
        id: sid,
        name: sname,
        color: secEl.getAttribute("color")?.trim() || null,
      });
    });
    const parseOptUint = (attr: string | null): number | undefined => {
      if (attr === null || attr === "") return undefined;
      const n = Number.parseInt(attr, 10);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    const items: LiveTabItemDef[] = [];
    tabEl.querySelectorAll(":scope > Item").forEach((itEl) => {
      const iid = (itEl.getAttribute("id") || "").trim();
      if (!iid) return;
      const kindRaw = (itEl.getAttribute("kind") || "scene")
        .trim()
        .toLowerCase();
      const kind: LiveTabItemKind =
        kindRaw === "label"
          ? "label"
          : kindRaw === "fader"
            ? "fader"
            : "scene";
      const scene_id = (itEl.getAttribute("scene_id") || "").trim();
      const fader_id = itEl.getAttribute("fader_id")?.trim() || undefined;
      if (kind === "scene" && !scene_id) return;
      if (kind === "fader" && !fader_id) return;
      const tmRaw = (itEl.getAttribute("trigger_mode") || "inherit")
        .trim()
        .toLowerCase();
      const trigger_mode: LiveTabTriggerMode =
        tmRaw === "latch"
          ? "latch"
          : tmRaw === "flash"
            ? "flash"
            : "inherit";
      const fsRaw = (itEl.getAttribute("font_size") || "").trim().toLowerCase();
      const font_size: LiveLabelFontSize | undefined =
        fsRaw === "sm" || fsRaw === "md" || fsRaw === "lg" ? fsRaw : undefined;
      const alignRaw = (itEl.getAttribute("align") || "").trim().toLowerCase();
      const align: LiveLabelAlign | undefined =
        alignRaw === "left" || alignRaw === "center" || alignRaw === "right"
          ? alignRaw
          : undefined;
      const col = parseOptUint(itEl.getAttribute("col"));
      const row = parseOptUint(itEl.getAttribute("row"));
      const col_span = parseOptUint(itEl.getAttribute("col_span"));
      const row_span = parseOptUint(itEl.getAttribute("row_span"));
      const bg_color = itEl.getAttribute("bg_color")?.trim() || undefined;
      items.push({
        id: iid,
        kind,
        scene_id,
        ...(fader_id ? { fader_id } : {}),
        label: itEl.getAttribute("label")?.trim() || null,
        color: itEl.getAttribute("color")?.trim() || null,
        ...(bg_color ? { bg_color } : {}),
        ...(font_size ? { font_size } : {}),
        ...(align ? { align } : {}),
        trigger_mode,
        hotkey: itEl.getAttribute("hotkey")?.trim() || null,
        section_id: itEl.getAttribute("section_id")?.trim() || null,
        ...(col !== undefined ? { col } : {}),
        ...(row !== undefined ? { row } : {}),
        ...(col_span && col_span > 0 ? { col_span } : {}),
        ...(row_span && row_span > 0 ? { row_span } : {}),
      });
    });
    live_tabs.push({ id, name, color, auto_append_scenes, sections, items });
  });

  return {
    midi_mappings,
    hazer_lanes,
    live_faders,
    color_lists,
    live_main_color,
    live_accent_color,
    active_color_list_id,
    live_tabs,
  };
}
