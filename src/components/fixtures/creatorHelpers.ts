import type {
  CreatorChannelRole,
  CreatorChannelSpec,
  CreatorModeEntry,
  CreatorModeSpec,
  CreatorWheelSpec,
  FixtureCreatorSpec,
} from "../../lib/fixtureCatalogLogic";

export const CATEGORIES = [
  "Color Changer",
  "Pixel Bar",
  "Moving Head",
  "Strobe",
  "Dimmer",
  "LED Tube",
  "Blinder",
  "Smoke",
  "Effect",
  "Other",
] as const;

export const ROLE_OPTIONS: ReadonlyArray<{
  value: string;
  label: string;
  role: CreatorChannelRole;
}> = [
  { value: "intensity", label: "Intensity (Dimmer)", role: { kind: "intensity" } },
  { value: "color:Red", label: "Color: Red", role: { kind: "color_intensity", color: "Red" } },
  { value: "color:Green", label: "Color: Green", role: { kind: "color_intensity", color: "Green" } },
  { value: "color:Blue", label: "Color: Blue", role: { kind: "color_intensity", color: "Blue" } },
  { value: "color:White", label: "Color: White", role: { kind: "color_intensity", color: "White" } },
  { value: "color:Warm White", label: "Color: Warm White", role: { kind: "color_intensity", color: "Warm White" } },
  { value: "color:Cold White", label: "Color: Cold White", role: { kind: "color_intensity", color: "Cold White" } },
  { value: "color:Amber", label: "Color: Amber", role: { kind: "color_intensity", color: "Amber" } },
  { value: "color:Lime", label: "Color: Lime", role: { kind: "color_intensity", color: "Lime" } },
  { value: "color:UV", label: "Color: UV", role: { kind: "color_intensity", color: "UV" } },
  { value: "color:Cyan", label: "Color: Cyan", role: { kind: "color_intensity", color: "Cyan" } },
  { value: "color:Magenta", label: "Color: Magenta", role: { kind: "color_intensity", color: "Magenta" } },
  { value: "color:Yellow", label: "Color: Yellow", role: { kind: "color_intensity", color: "Yellow" } },
  { value: "shutter_strobe", label: "Shutter / Strobe", role: { kind: "shutter_strobe" } },
  { value: "wheel_slot", label: "Color Wheel", role: { kind: "wheel_slot", wheel_name: "Color Wheel" } },
  { value: "pan", label: "Pan", role: { kind: "pan" } },
  { value: "tilt", label: "Tilt", role: { kind: "tilt" } },
  { value: "zoom", label: "Zoom", role: { kind: "zoom" } },
  { value: "focus", label: "Focus", role: { kind: "focus" } },
  { value: "iris", label: "Iris", role: { kind: "iris" } },
  { value: "frost", label: "Frost", role: { kind: "frost" } },
  { value: "gobo_wheel", label: "Gobo Wheel", role: { kind: "gobo_wheel", wheel_name: "Gobo Wheel" } },
  { value: "gobo_rotation", label: "Gobo Rotation", role: { kind: "gobo_rotation" } },
  { value: "prism", label: "Prism", role: { kind: "prism" } },
  { value: "prism_rotation", label: "Prism Rotation", role: { kind: "prism_rotation" } },
  { value: "speed", label: "Speed", role: { kind: "speed" } },
  { value: "effect", label: "Effect / Macro", role: { kind: "effect" } },
  { value: "maintenance", label: "Maintenance / Reset", role: { kind: "maintenance" } },
  { value: "generic", label: "Generic", role: { kind: "generic" } },
];

export const OFL_CAPABILITY_TYPE_OPTIONS: ReadonlyArray<{
  value: string;
  label: string;
}> = [
  { value: "ShutterStrobe", label: "ShutterStrobe" },
  { value: "Intensity", label: "Intensity" },
  { value: "ColorIntensity", label: "ColorIntensity" },
  { value: "NoFunction", label: "NoFunction" },
  { value: "Pan", label: "Pan" },
  { value: "Tilt", label: "Tilt" },
  { value: "Zoom", label: "Zoom" },
  { value: "Focus", label: "Focus" },
  { value: "Iris", label: "Iris" },
  { value: "Frost", label: "Frost" },
  { value: "Prism", label: "Prism" },
  { value: "PrismRotation", label: "PrismRotation" },
  { value: "WheelSlot", label: "WheelSlot" },
  { value: "WheelShake", label: "WheelShake" },
  { value: "WheelRotation", label: "WheelRotation" },
  { value: "WheelSlotRotation", label: "WheelSlotRotation" },
  { value: "Speed", label: "Speed" },
  { value: "Effect", label: "Effect" },
  { value: "Maintenance", label: "Maintenance" },
  { value: "Generic", label: "Generic" },
];

export function roleToOptionKey(role: CreatorChannelRole): string {
  if (role.kind === "color_intensity") return `color:${role.color}`;
  return role.kind;
}

export function optionKeyToRole(
  key: string,
  wheels: CreatorWheelSpec[],
): CreatorChannelRole {
  if (key === "wheel_slot") {
    const colorWheel = wheels.find(
      (w) => !w.slots.some((s) => s.slot_type === "Gobo"),
    );
    return {
      kind: "wheel_slot",
      wheel_name: colorWheel?.name ?? "Color Wheel",
    };
  }
  if (key === "gobo_wheel") {
    const goboWheel = wheels.find((w) =>
      w.slots.some((s) => s.slot_type === "Gobo"),
    );
    return {
      kind: "gobo_wheel",
      wheel_name: goboWheel?.name ?? "Gobo Wheel",
    };
  }
  const found = ROLE_OPTIONS.find((opt) => opt.value === key);
  return found?.role ?? { kind: "generic" };
}

export function reorderModeEntry(
  entries: CreatorModeEntry[],
  fromIdx: number,
  toIdx: number,
): CreatorModeEntry[] {
  if (
    fromIdx === toIdx ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= entries.length ||
    toIdx >= entries.length
  ) {
    return entries;
  }
  const next = [...entries];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

/**
 * When a fixture has a single DMX mode, keep `modes[0].entries` channel order
 * aligned with `spec.channels` so dragging / ArrowUp / ArrowDown immediately
 * updates the Live DMX Channel Map without extra mode-chip editing.
 */
export function syncSingleModeEntriesWithChannels(
  channels: CreatorChannelSpec[],
  modes: CreatorModeSpec[],
): CreatorModeSpec[] {
  const orderedTemplates = channels
    .filter((c) => c.is_template)
    .map((c) => c.name);

  if (modes.length !== 1) {
    return modes.map((mode) => ({
      ...mode,
      entries: mode.entries.map((entry) =>
        entry.kind === "matrix_block"
          ? {
              ...entry,
              template_channels: orderedTemplates.filter((name) =>
                entry.template_channels.includes(name),
              ),
            }
          : entry,
      ),
    }));
  }

  const mode = modes[0];
  const presentChannelSet = new Set(
    mode.entries
      .filter((e): e is Extract<CreatorModeEntry, { kind: "channel" }> =>
        e.kind === "channel",
      )
      .map((e) => e.name),
  );
  const orderedChannelEntries: CreatorModeEntry[] = [];
  for (const ch of channels) {
    if (ch.is_template) continue;
    if (presentChannelSet.has(ch.name)) {
      orderedChannelEntries.push({ kind: "channel", name: ch.name });
    }
    if (ch.is_16bit) {
      const fine = ch.fine_alias || `${ch.name} fine`;
      if (presentChannelSet.has(fine)) {
        orderedChannelEntries.push({ kind: "channel", name: fine });
      }
    }
  }

  let chCursor = 0;
  const nextEntries = mode.entries.map((entry) => {
    if (entry.kind === "matrix_block") {
      return {
        ...entry,
        template_channels:
          orderedTemplates.length > 0
            ? orderedTemplates.filter((name) =>
                entry.template_channels.includes(name),
              )
            : entry.template_channels,
      };
    }
    const replacement = orderedChannelEntries[chCursor] ?? entry;
    chCursor += 1;
    return replacement;
  });

  return [{ ...mode, entries: nextEntries }];
}

/**
 * Smart Multi-Cell Matrix toggle:
 * - Enabling Matrix for the first time auto-promotes RGB/Color channels to `$pixelKey`
 *   templates and inserts a `matrix_block` into modes that do not have one yet.
 * - Disabling Matrix cleanly restores template channels back to normal channels.
 */
export function applySmartMatrixToggle(
  prev: FixtureCreatorSpec,
  enabled: boolean,
): FixtureCreatorSpec {
  if (!enabled) {
    const renameMap = new Map<string, string>();
    const nextChannels = prev.channels.map((ch) => {
      if (!ch.is_template) return ch;
      const cleanName = ch.name.replace(/\s*\$pixelKey/g, "").trim() || ch.name;
      renameMap.set(ch.name, cleanName);
      return { ...ch, is_template: false, name: cleanName };
    });
    const nextModes = prev.modes.map((mode) => {
      const expandedEntries: CreatorModeEntry[] = [];
      for (const entry of mode.entries) {
        if (entry.kind === "matrix_block") {
          for (const tc of entry.template_channels) {
            expandedEntries.push({
              kind: "channel",
              name: renameMap.get(tc) ?? tc.replace(/\s*\$pixelKey/g, "").trim(),
            });
          }
        } else {
          expandedEntries.push({
            kind: "channel",
            name: renameMap.get(entry.name) ?? entry.name,
          });
        }
      }
      return { ...mode, entries: expandedEntries };
    });
    return { ...prev, matrix: null, channels: nextChannels, modes: nextModes };
  }

  const nextMatrix = {
    enabled: true,
    pixel_count: prev.matrix?.pixel_count ?? ([8, 1, 1] as [number, number, number]),
    channel_order: prev.matrix?.channel_order ?? ("perPixel" as const),
    repeat_for: prev.matrix?.repeat_for ?? "eachPixelABC",
  };

  const alreadyHasTemplates = prev.channels.some((c) => c.is_template);
  const colorIndices = prev.channels
    .map((c, idx) => (c.role.kind === "color_intensity" ? idx : -1))
    .filter((idx) => idx >= 0);

  if (alreadyHasTemplates || colorIndices.length === 0) {
    return { ...prev, matrix: nextMatrix };
  }

  const promotedOldNames = new Set<string>();
  const templateNames: string[] = [];
  const nextChannels = prev.channels.map((ch) => {
    if (ch.role.kind !== "color_intensity") return ch;
    promotedOldNames.add(ch.name);
    if (ch.is_16bit) {
      promotedOldNames.add(ch.fine_alias || `${ch.name} fine`);
    }
    const nextName = ch.name.includes("$pixelKey")
      ? ch.name
      : `${ch.name} $pixelKey`;
    templateNames.push(nextName);
    return { ...ch, is_template: true, name: nextName };
  });

  const nextModes = prev.modes.map((mode) => {
    const hasMatrixBlock = mode.entries.some((e) => e.kind === "matrix_block");
    let inserted = hasMatrixBlock;
    const nextEntries: CreatorModeEntry[] = [];
    for (const entry of mode.entries) {
      if (entry.kind === "channel" && promotedOldNames.has(entry.name)) {
        if (!inserted) {
          nextEntries.push({
            kind: "matrix_block",
            repeat_for: nextMatrix.repeat_for,
            channel_order: nextMatrix.channel_order,
            template_channels: templateNames,
          });
          inserted = true;
        }
      } else {
        nextEntries.push(entry);
      }
    }
    if (!inserted && templateNames.length > 0) {
      nextEntries.push({
        kind: "matrix_block",
        repeat_for: nextMatrix.repeat_for,
        channel_order: nextMatrix.channel_order,
        template_channels: templateNames,
      });
    }
    return { ...mode, entries: nextEntries };
  });

  return {
    ...prev,
    matrix: nextMatrix,
    channels: nextChannels,
    modes: nextModes,
  };
}
