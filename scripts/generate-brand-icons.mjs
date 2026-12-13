import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const ROOT = process.cwd();
const MARK_SVG_PATH = path.resolve(ROOT, "docs/assets/brand/taktlight-mark.svg");

/**
 * Encodes an array of `{ size: number, png: Buffer }` entries into a standard
 * Windows multi-resolution `.ico` file using PNG-compressed frames (supported
 * since Windows Vista and by Tauri / NSIS / Windows Explorer).
 */
function buildIcoBuffer(entries) {
  const count = entries.length;
  const headerSize = 6 + count * 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type: 1 = ICO
  header.writeUInt16LE(count, 4);

  let offset = headerSize;
  const chunks = [header];

  for (let i = 0; i < count; i += 1) {
    const { size, png } = entries[i];
    const base = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, base); // Width (0 means 256)
    header.writeUInt8(size >= 256 ? 0 : size, base + 1); // Height (0 means 256)
    header.writeUInt8(0, base + 2); // Color palette count
    header.writeUInt8(0, base + 3); // Reserved
    header.writeUInt16LE(1, base + 4); // Color planes
    header.writeUInt16LE(32, base + 6); // Bits per pixel
    header.writeUInt32LE(png.length, base + 8); // Image size
    header.writeUInt32LE(offset, base + 12); // Image offset
    offset += png.length;
    chunks.push(png);
  }

  return Buffer.concat(chunks);
}

async function renderSvgToPngBuffer(browser, svgMarkup, size) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  try {
    const sizedSvg = svgMarkup.replace(
      /width="512"\s+height="512"/,
      `width="${size}" height="${size}"`,
    );
    await page.setContent(
      `<!doctype html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden;width:${size}px;height:${size}px;">${sizedSvg}</body></html>`,
    );
    return await page.screenshot({ omitBackground: true });
  } finally {
    await page.close();
  }
}

async function main() {
  const svgMarkup = fs.readFileSync(MARK_SVG_PATH, "utf8");
  const browser = await chromium.launch();
  try {
    const pngTargets = [
      { size: 512, out: "docs/assets/brand/taktlight-icon-512.png" },
      { size: 256, out: "src-tauri/icons/128x128@2x.png" },
      { size: 128, out: "src-tauri/icons/128x128.png" },
      { size: 32, out: "src-tauri/icons/32x32.png" },
    ];

    const renderedBySize = new Map();
    for (const target of pngTargets) {
      const png = await renderSvgToPngBuffer(browser, svgMarkup, target.size);
      renderedBySize.set(target.size, png);
      const outPath = path.resolve(ROOT, target.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, png);
      console.log(`Wrote ${target.out} (${target.size}x${target.size}, ${png.length} bytes)`);
    }

    const icoSizes = [16, 24, 32, 48, 64, 128, 256];
    const icoEntries = [];
    for (const size of icoSizes) {
      const png =
        renderedBySize.get(size) ??
        (await renderSvgToPngBuffer(browser, svgMarkup, size));
      icoEntries.push({ size, png });
    }
    const icoBuffer = buildIcoBuffer(icoEntries);
    const icoPath = path.resolve(ROOT, "src-tauri/icons/icon.ico");
    fs.writeFileSync(icoPath, icoBuffer);
    console.log(
      `Wrote src-tauri/icons/icon.ico (${icoSizes.join(", ")} px, ${icoBuffer.length} bytes)`,
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
