import { describe, expect, it } from "vitest";

const sources = import.meta.glob("../*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** React invokes a state updater twice in development to surface impure ones.
 *  An updater that mints an id, opens a session or schedules another state
 *  change therefore does that work twice: one click on a host opened three
 *  tabs, each with its own ssh process and PTY. */
describe("state updaters stay pure", () => {
  it("does not schedule state changes from inside setTabs", () => {
    const app = sources["../App.tsx"];
    expect(app, "App.tsx was not scanned").toBeTruthy();

    // Walk each setTabs(...) updater body and check it schedules nothing.
    const bodies: string[] = [];
    let from = 0;
    for (;;) {
      const at = app.indexOf("setTabs((prev)", from);
      if (at === -1) break;
      let depth = 0;
      let i = app.indexOf("{", at);
      const start = i;
      for (; i < app.length; i++) {
        if (app[i] === "{") depth++;
        else if (app[i] === "}" && --depth === 0) break;
      }
      bodies.push(app.slice(start, i));
      from = i;
    }
    expect(bodies.length, "no setTabs updater found").toBeGreaterThan(0);

    for (const body of bodies) {
      expect(body, "an updater schedules a state change").not.toMatch(/queueMicrotask|setTimeout/);
      expect(body, "an updater sets other state").not.toMatch(/setActiveTabId|setHosts|setKeys/);
      expect(body, "an updater mints an id, so a re-run makes a second tab").not.toMatch(
        /newId\(\)/,
      );
    }
  });

  it("does not carry a flag out of an updater", () => {
    const app = sources["../App.tsx"];
    // React runs updaters during render, so a variable assigned inside one and
    // read straight after setTabs can still hold its initial value.
    expect(app).not.toMatch(/let \w+(: [^=]+)? = (null|false);\s*\n\s*setTabs\(/);
  });

  it("shows what the impure updater did", () => {
    let ids = 0;
    const newId = () => "t" + ++ids;
    const impure = (prev: string[]) => [...prev, newId()];
    // StrictMode double-invoke: both runs execute, only the last is kept.
    impure([]);
    const kept = impure([]);
    expect(ids).toBe(2);
    expect(kept).toHaveLength(1);
  });
});
