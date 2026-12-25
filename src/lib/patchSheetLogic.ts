import type { FixtureInstance, GridPos } from "./patchLogic";
import type { UniverseConfig } from "../store/useTaktStore";

export type QuickArrangePreset =
  | "line_h"
  | "line_v"
  | "arc"
  | "grid"
  | "distribute";

function csvEscape(raw: string): string {
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

function htmlEscape(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatProtocolSummary(u: UniverseConfig | undefined): string {
  if (!u) return "Art-Net";
  if (u.protocol.protocol === "art_net") {
    return `Art-Net (${u.protocol.net}.${u.protocol.subnet}.${u.protocol.uni})`;
  }
  if (u.protocol.protocol === "sacn") {
    return `sACN U${u.protocol.sacn_universe}`;
  }
  return `USB-DMX (${u.protocol.profile === "enttec_pro" ? "ENTTEC Pro" : "Open DMX"})`;
}

export function buildPatchSheetCsv(
  showName: string,
  patch: FixtureInstance[],
  universes: UniverseConfig[],
): string {
  const uniMap = new Map<number, UniverseConfig>();
  for (const u of universes) uniMap.set(u.id, u);

  const sorted = [...patch].sort(
    (a, b) => a.universe - b.universe || a.address - b.address,
  );
  const header = [
    "Show",
    "Fixture #",
    "Name",
    "Universe",
    "Protocol",
    "Start Ch",
    "End Ch",
    "Channels",
    "Profile",
    "Mode",
    "Category",
  ];
  const rows = sorted.map((fx, idx) => [
    showName,
    String(idx + 1),
    fx.name,
    String(fx.universe),
    formatProtocolSummary(uniMap.get(fx.universe)),
    String(fx.address),
    String(fx.address + Math.max(1, fx.channel_count) - 1),
    String(fx.channel_count),
    fx.profile,
    fx.mode,
    fx.role ?? "auto",
  ]);
  return [header, ...rows]
    .map((cols) => cols.map(csvEscape).join(","))
    .join("\r\n");
}

export function buildPatchSheetHtml(
  showName: string,
  patch: FixtureInstance[],
  universes: UniverseConfig[],
): string {
  const uniMap = new Map<number, UniverseConfig>();
  for (const u of universes) uniMap.set(u.id, u);

  const sorted = [...patch].sort(
    (a, b) => a.universe - b.universe || a.address - b.address,
  );
  const totalChannels = sorted.reduce(
    (sum, fx) => sum + Math.max(1, fx.channel_count),
    0,
  );
  const rowsHtml = sorted
    .map((fx, idx) => {
      const endCh = fx.address + Math.max(1, fx.channel_count) - 1;
      const addrLabel = `U${fx.universe}.${String(fx.address).padStart(3, "0")}–${String(endCh).padStart(3, "0")}`;
      return `<tr>
        <td>${idx + 1}</td>
        <td><strong>${htmlEscape(fx.name)}</strong></td>
        <td class="mono">${htmlEscape(addrLabel)}</td>
        <td>${htmlEscape(formatProtocolSummary(uniMap.get(fx.universe)))}</td>
        <td class="mono">${fx.channel_count}ch</td>
        <td>${htmlEscape(fx.mode)}</td>
        <td>${htmlEscape(fx.role ?? "—")}</td>
      </tr>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>DMX Patch Sheet — ${htmlEscape(showName)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #111827; margin: 24px; }
  h1 { margin: 0 0 4px 0; font-size: 20px; }
  .meta { font-size: 12px; color: #4b5563; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { border: 1px solid #d1d5db; padding: 6px 8px; text-align: left; }
  th { background: #f3f4f6; font-weight: 600; }
  .mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
  @media print { body { margin: 12px; } }
</style>
</head>
<body>
  <h1>TaktLight DMX Patch Sheet — ${htmlEscape(showName)}</h1>
  <div class="meta">${sorted.length} fixtures · ${totalChannels} DMX channels</div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Fixture</th>
        <th>DMX Range</th>
        <th>Output</th>
        <th>Size</th>
        <th>Mode</th>
        <th>Category</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
</body>
</html>`;
}

export function computeQuickArrangePositions(
  fixtures: FixtureInstance[],
  preset: QuickArrangePreset,
): Array<[string, GridPos]> {
  const n = fixtures.length;
  if (n === 0) return [];
  const clamp01 = (v: number) => Math.max(0.06, Math.min(0.94, v));

  if (preset === "line_h") {
    return fixtures.map((fx, i) => {
      const t = n === 1 ? 0.5 : 0.14 + (i / (n - 1)) * 0.72;
      return [fx.id, { ...fx.grid_pos, x: clamp01(t), y: 0.5, rotation: 0 }];
    });
  }

  if (preset === "line_v") {
    return fixtures.map((fx, i) => {
      const t = n === 1 ? 0.5 : 0.14 + (i / (n - 1)) * 0.72;
      return [fx.id, { ...fx.grid_pos, x: 0.5, y: clamp01(t), rotation: 90 }];
    });
  }

  if (preset === "arc") {
    const radius = 0.34;
    return fixtures.map((fx, i) => {
      const angle =
        n === 1 ? -Math.PI / 2 : -Math.PI + (i / (n - 1)) * Math.PI;
      const x = clamp01(0.5 + Math.cos(angle) * radius);
      const y = clamp01(0.62 + Math.sin(angle) * radius);
      const rotDeg = Math.round(((angle + Math.PI / 2) * 180) / Math.PI);
      return [fx.id, { ...fx.grid_pos, x, y, rotation: rotDeg }];
    });
  }

  if (preset === "grid") {
    const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
    const rows = Math.max(1, Math.ceil(n / cols));
    return fixtures.map((fx, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x =
        cols === 1 ? 0.5 : 0.16 + (col / (cols - 1)) * 0.68;
      const y =
        rows === 1 ? 0.5 : 0.18 + (row / (rows - 1)) * 0.64;
      return [fx.id, { ...fx.grid_pos, x: clamp01(x), y: clamp01(y), rotation: 0 }];
    });
  }

  // "distribute": preserve current axis bounds & distribute evenly along dominant axis
  if (n <= 2) {
    return fixtures.map((fx) => [fx.id, { ...fx.grid_pos }]);
  }
  const xs = fixtures.map((f) => f.grid_pos.x);
  const ys = fixtures.map((f) => f.grid_pos.y);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  const byX = spanX >= spanY;
  const ordered = [...fixtures].sort((a, b) =>
    byX ? a.grid_pos.x - b.grid_pos.x : a.grid_pos.y - b.grid_pos.y,
  );
  const start = byX ? ordered[0].grid_pos.x : ordered[0].grid_pos.y;
  const end = byX
    ? ordered[n - 1].grid_pos.x
    : ordered[n - 1].grid_pos.y;
  return ordered.map((fx, i) => {
    const coord = clamp01(start + (i / (n - 1)) * (end - start));
    return [
      fx.id,
      byX ? { ...fx.grid_pos, x: coord } : { ...fx.grid_pos, y: coord },
    ];
  });
}
