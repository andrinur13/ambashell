import { describe, expect, it } from "vitest";

// Vite exposes the sources as raw strings, so this test needs no Node types.
const sources = import.meta.glob("../**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** A Tauri webview ignores window.prompt and replaces window.confirm with a
 *  function returning a Promise. A Promise is always truthy, so a guard like
 *  `if (!window.confirm(...)) return;` never fires and the destructive action
 *  runs even when the user cancels. */
describe("native browser dialogs", () => {
  it("are not used anywhere in the UI", () => {
    const files = Object.entries(sources);
    expect(files.length, "no components were scanned").toBeGreaterThan(5);
    for (const [file, code] of files) {
      // Comments may mention them; calls must not exist.
      const calls = code.match(/\bwindow\.(prompt|confirm|alert)\s*\(/g);
      expect(calls, `${file} calls a native dialog`).toBeNull();
    }
  });

  it("shows why the confirm guard failed", () => {
    // What Tauri substitutes: a Promise, whatever the user chose.
    const tauriConfirm = (_msg: string) => Promise.resolve(false);
    let deleted = false;
    if (!tauriConfirm("Delete?")) deleted = false;
    else deleted = true;
    expect(deleted, "a cancelled confirm still deleted").toBe(true);

    // Awaiting it is what makes the guard work.
    return tauriConfirm("Delete?").then((yes) => expect(yes).toBe(false));
  });
});

/** The key manager opens from inside the settings panel. Both are plain
 *  siblings with the same stacking context, so the one rendered last paints on
 *  top: the key manager must come after the settings panel, or it opens behind
 *  it and the app looks frozen. */
describe("modal order", () => {
  it("renders the key manager after the settings panel", () => {
    const app = sources["../App.tsx"];
    expect(app, "App.tsx was not scanned").toBeTruthy();
    const settings = app.indexOf("{showSettings && (");
    const keys = app.indexOf("{showKeys && <KeyManager");
    expect(settings, "settings panel not found").toBeGreaterThan(-1);
    expect(keys, "key manager not found").toBeGreaterThan(-1);
    expect(keys, "key manager renders before the settings panel").toBeGreaterThan(settings);
  });
});
