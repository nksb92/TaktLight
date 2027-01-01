/**
 * Pure TypeScript offline ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level L,
 * Versions 1–10 supporting up to 271 UTF-8 bytes) for rendering venue-safe Touch Web
 * Remote QR codes as crisp inline SVG without any network or third-party dependencies.
 */

// [version]: [dataCodewords, ecCodewordsPerBlock, numBlocksGroup1, dataPerBlockG1, numBlocksGroup2, dataPerBlockG2]
const VERSION_SPECS: ReadonlyArray<
  readonly [number, number, number, number, number, number]
> = [
  [0, 0, 0, 0, 0, 0], // placeholder for 0
  [19, 7, 1, 19, 0, 0], // V1  (21x21, 17 bytes)
  [34, 10, 1, 34, 0, 0], // V2  (25x25, 32 bytes)
  [55, 15, 1, 55, 0, 0], // V3  (29x29, 53 bytes)
  [80, 20, 1, 80, 0, 0], // V4  (33x33, 78 bytes)
  [108, 26, 1, 108, 0, 0], // V5  (37x37, 106 bytes)
  [136, 18, 2, 68, 0, 0], // V6  (41x41, 134 bytes)
  [156, 20, 2, 78, 0, 0], // V7  (45x45, 154 bytes)
  [194, 24, 2, 97, 0, 0], // V8  (49x49, 192 bytes)
  [232, 30, 2, 116, 0, 0], // V9  (53x53, 230 bytes)
  [274, 18, 2, 68, 2, 69], // V10 (57x57, 271 bytes)
];

const ALIGNMENT_CENTERS: ReadonlyArray<readonly number[]> = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// Precomputed 18-bit BCH(18,6) version info strings for Versions 7..10
const VERSION_INFO_BITS: Record<number, number> = {
  7: 0x07c94,
  8: 0x085bc,
  9: 0x09a99,
  10: 0x0a4d3,
};

// Format info for ECC Level L (01) and Mask 0 (000) -> 01000 -> BCH + XOR 0x5412 = 0x77C4
const FORMAT_BITS_L_MASK0 = 0x77c4;

// GF(256) with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) {
      rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function chooseVersion(byteLen: number): number {
  for (let v = 1; v <= 10; v++) {
    const headerBytes = v <= 9 ? 2 : 3; // 4-bit mode + 8/16-bit len + 4-bit terminator
    const capacity = VERSION_SPECS[v][0] - headerBytes;
    if (byteLen <= capacity) return v;
  }
  throw new Error(`QR payload too long (${byteLen} bytes; max 271).`);
}

function encodeDataCodewords(bytes: Uint8Array, version: number): Uint8Array {
  const totalData = VERSION_SPECS[version][0];
  const bits: number[] = [];
  const pushBits = (val: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };
  // Mode 0100 = Byte mode
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) {
    pushBits(b, 8);
  }
  const maxBits = totalData * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(totalData);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    out[byteIdx++] = val;
  }
  const pads = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < totalData) {
    out[byteIdx++] = pads[padIdx++ & 1];
  }
  return out;
}

function interleaveBlocks(data: Uint8Array, version: number): Uint8Array {
  const [, ecLen, b1, d1, b2, d2] = VERSION_SPECS[version];
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < b1; i++) {
    const blk = data.slice(offset, offset + d1);
    offset += d1;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecLen));
  }
  for (let i = 0; i < b2; i++) {
    const blk = data.slice(offset, offset + d2);
    offset += d2;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecLen));
  }

  const maxData = Math.max(d1, d2);
  const out: number[] = [];
  for (let i = 0; i < maxData; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) out.push(blk[i]);
    }
  }
  for (let i = 0; i < ecLen; i++) {
    for (const ec of ecBlocks) {
      out.push(ec[i]);
    }
  }
  return new Uint8Array(out);
}

/** Encodes `text` into a square boolean QR module matrix (`true` = dark module). */
export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version = chooseVersion(bytes.length);
  const size = version * 4 + 17;
  const modules: boolean[][] = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false),
  );
  const isFunc: boolean[][] = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false),
  );

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = dark;
      isFunc[r][c] = true;
    }
  };

  // Finder patterns + separators
  const placeFinder = (row: number, col: number) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const r = row + dy;
        const c = col + dx;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
        const isDark =
          inOuter &&
          (dy === 0 ||
            dy === 6 ||
            dx === 0 ||
            dx === 6 ||
            (dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4));
        setFunc(r, c, isDark);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const centers = ALIGNMENT_CENTERS[version];
  for (const r of centers) {
    for (const c of centers) {
      if (isFunc[r][c]) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dy), Math.abs(dx));
          setFunc(r + dy, c + dx, dist !== 1);
        }
      }
    }
  }

  // Dark module
  setFunc(size - 8, 8, true);

  // Format information (ECC L, Mask 0)
  for (let i = 0; i < 15; i++) {
    const bit = ((FORMAT_BITS_L_MASK0 >> i) & 1) !== 0;
    // Copy 1 around top-left
    if (i < 6) setFunc(i, 8, bit);
    else if (i < 8) setFunc(i + 1, 8, bit);
    else setFunc(size - 15 + i, 8, bit);
    // Copy 2 across top-right & bottom-left
    if (i < 8) setFunc(8, size - 1 - i, bit);
    else if (i === 8) setFunc(8, 7, bit);
    else setFunc(8, 14 - i, bit);
  }

  // Version information for V7..V10
  if (version >= 7) {
    const vbits = VERSION_INFO_BITS[version];
    for (let i = 0; i < 18; i++) {
      const bit = ((vbits >> i) & 1) !== 0;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Data placement (zigzag upward/downward, skipping col 6) with Mask 0: (r + c) % 2 === 0
  const codewords = interleaveBlocks(encodeDataCodewords(bytes, version), version);
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r][c]) continue;
        let dark = false;
        if (bitIndex < totalBits) {
          const byte = codewords[bitIndex >> 3];
          dark = ((byte >> (7 - (bitIndex & 7))) & 1) !== 0;
          bitIndex++;
        }
        if ((r + c) % 2 === 0) dark = !dark;
        modules[r][c] = dark;
      }
    }
    upward = !upward;
  }

  return modules;
}

/** Converts a QR boolean matrix into a compact SVG `<path>` with a 4-module quiet zone. */
export function buildQrSvgPath(
  matrix: boolean[][],
  quietZone = 4,
): { viewBoxSize: number; path: string } {
  const n = matrix.length;
  const viewBoxSize = n + quietZone * 2;
  const parts: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        parts.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
      }
    }
  }
  return { viewBoxSize, path: parts.join("") };
}
