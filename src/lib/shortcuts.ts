/** Platform-appropriate accelerator matching. Terminal keys stay untouched:
 *  only the documented app shortcuts are intercepted. */
export type Action =
  | "palette"
  | "newTab"
  | "closeTab"
  | "split"
  | "searchHosts"
  | "settings"
  | "nextTab"
  | "prevTab";

const isMac = navigator.platform.toLowerCase().includes("mac");

export const modLabel = isMac ? "⌘" : "Ctrl";

export function matchAction(e: KeyboardEvent): Action | null {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (!mod) return null;
  const key = e.key.toLowerCase();
  if (e.shiftKey && key === "f") return "searchHosts";
  if (e.shiftKey && key === "[") return "prevTab";
  if (e.shiftKey && key === "]") return "nextTab";
  if (e.shiftKey) return null;
  switch (key) {
    case "k":
      return "palette";
    case "t":
      return "newTab";
    case "w":
      return "closeTab";
    case "d":
      return "split";
    case ",":
      return "settings";
    default:
      return null;
  }
}

export const SHORTCUTS: { keys: string; label: string }[] = [
  { keys: `${modLabel} K`, label: "Command palette / quick connect" },
  { keys: `${modLabel} T`, label: "New terminal tab" },
  { keys: `${modLabel} W`, label: "Close active tab" },
  { keys: `${modLabel} D`, label: "Split terminal" },
  { keys: `${modLabel} ⇧ F`, label: "Search hosts" },
  { keys: `${modLabel} ,`, label: "Settings" },
  { keys: `${modLabel} ⇧ [ / ]`, label: "Previous / next tab" },
];
