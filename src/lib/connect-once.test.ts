import { describe, expect, it } from "vitest";

const sources = import.meta.glob("../components/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** A double click dispatches click, click, then dblclick. A row that wires
 *  onConnect to both an onClick and an onDoubleClick therefore opens three
 *  SSH sessions — three ssh processes and three PTYs — from one impatient
 *  double click on a host. */
describe("host rows connect once per activation", () => {
  it("does not wire connect to both click and double click", () => {
    const sidebar = sources["../components/Sidebar.tsx"];
    expect(sidebar, "Sidebar.tsx was not scanned").toBeTruthy();
    const handlers = sidebar.match(/onDoubleClick=\{/g);
    expect(handlers, "a double-click handler would duplicate the connect").toBeNull();
    // The single click path must still exist, or nothing connects at all.
    expect(sidebar).toMatch(/onClick=\{\(\) => onConnect\(host\)\}/);
  });

  it("shows why the pair duplicated", () => {
    let connects = 0;
    const onConnect = () => connects++;
    // What the browser dispatches, against the old wiring.
    for (const ev of ["click", "click", "dblclick"]) {
      if (ev === "click") onConnect(); // inner button
      if (ev === "dblclick") onConnect(); // outer row
    }
    expect(connects).toBe(3);
  });
});
