import { describe, expect, it } from "vitest";

/** Mirrors the decoder in pty.ts; guards the UTF-8-safe byte path. */
function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

describe("pty output decoding", () => {
  it("round-trips bytes, including multi-byte UTF-8 and control codes", () => {
    const bytes = new TextEncoder().encode("héllo ✓ 日本\x1b[31m\x00\xff");
    const b64 = btoa(String.fromCharCode(...bytes));
    expect(Array.from(decode(b64))).toEqual(Array.from(bytes));
  });

  it("survives a multi-byte sequence split across two chunks", () => {
    const full = new TextEncoder().encode("日本語");
    const a = full.slice(0, 4);
    const b = full.slice(4);
    const joined = new Uint8Array([
      ...decode(btoa(String.fromCharCode(...a))),
      ...decode(btoa(String.fromCharCode(...b))),
    ]);
    expect(new TextDecoder().decode(joined)).toBe("日本語");
  });
});
