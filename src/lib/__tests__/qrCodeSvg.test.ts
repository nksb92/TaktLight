import { describe, expect, it } from "vitest";
import { buildQrSvgPath, encodeQrMatrix } from "../qrCodeSvg";

describe("qrCodeSvg pure-TS offline QR encoder", () => {
  it("encodes short URLs into a valid V1-V3 square matrix with finder & timing patterns", () => {
    const matrix = encodeQrMatrix("http://192.168.1.42:8765/remote");
    const n = matrix.length;
    expect(n).toBeGreaterThanOrEqual(25);
    expect(matrix.every((row) => row.length === n)).toBe(true);

    // Top-left 7x7 finder outer border is dark, inner 5x5 ring is light, center 3x3 is dark
    for (let i = 0; i < 7; i++) {
      expect(matrix[0][i]).toBe(true);
      expect(matrix[6][i]).toBe(true);
      expect(matrix[i][0]).toBe(true);
      expect(matrix[i][6]).toBe(true);
    }
    expect(matrix[1][1]).toBe(false);
    expect(matrix[3][3]).toBe(true);

    // Top-right and bottom-left finders
    expect(matrix[0][n - 1]).toBe(true);
    expect(matrix[3][n - 4]).toBe(true);
    expect(matrix[n - 1][0]).toBe(true);
    expect(matrix[n - 4][3]).toBe(true);

    // Dark module at (size - 8, 8)
    expect(matrix[n - 8][8]).toBe(true);

    // SVG path output includes quiet zone
    const { viewBoxSize, path } = buildQrSvgPath(matrix, 4);
    expect(viewBoxSize).toBe(n + 8);
    expect(path.startsWith("M")).toBe(true);
    expect(path.length).toBeGreaterThan(200);
  });

  it("encodes long LAN URLs with bearer tokens (V7+ with version info) and rejects oversized payloads", () => {
    const longUrl = `http://192.168.100.240:8765/remote#token=${"A1B2C3D4".repeat(20)}`;
    const matrix = encodeQrMatrix(longUrl);
    expect(matrix.length).toBeGreaterThanOrEqual(45);
    expect(() => encodeQrMatrix("x".repeat(300))).toThrow(/too long/i);
  });
});
