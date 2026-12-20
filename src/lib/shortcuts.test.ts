import { describe, expect, it } from "vitest";
import { matchAction } from "./shortcuts";

const key = (init: Partial<KeyboardEvent> & { key: string }) =>
  ({ metaKey: false, ctrlKey: false, shiftKey: false, ...init }) as KeyboardEvent;

const isMac = navigator.platform.toLowerCase().includes("mac");
const mod = (extra: Partial<KeyboardEvent> & { key: string }) =>
  key(isMac ? { metaKey: true, ...extra } : { ctrlKey: true, ...extra });

describe("matchAction", () => {
  it("maps the documented app shortcuts", () => {
    expect(matchAction(mod({ key: "k" }))).toBe("palette");
    expect(matchAction(mod({ key: "t" }))).toBe("newTab");
    expect(matchAction(mod({ key: "w" }))).toBe("closeTab");
    expect(matchAction(mod({ key: "d" }))).toBe("split");
    expect(matchAction(mod({ key: "," }))).toBe("settings");
    expect(matchAction(mod({ key: "F", shiftKey: true }))).toBe("searchHosts");
  });

  it("leaves terminal keys alone", () => {
    // Bare keys and control characters the shell needs must pass through.
    expect(matchAction(key({ key: "c" }))).toBeNull();
    expect(matchAction(key({ key: "d", ctrlKey: isMac }))).toBeNull();
    expect(matchAction(key({ key: "Enter" }))).toBeNull();
    expect(matchAction(mod({ key: "z" }))).toBeNull();
    // Shift + an unmapped key is not an app shortcut either.
    expect(matchAction(mod({ key: "t", shiftKey: true }))).toBeNull();
  });
});
