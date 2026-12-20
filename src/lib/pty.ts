/** One listener per PTY event, fanned out to the panes that care.
 *  Avoids N Tauri listeners for N sessions. */
import { listen } from "@tauri-apps/api/event";

type OutputHandler = (bytes: Uint8Array) => void;
type VoidHandler = () => void;

const output = new Map<string, OutputHandler>();
const exits = new Map<string, VoidHandler>();
const secretWanted = new Map<string, VoidHandler>();

let started: Promise<void> | null = null;

function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function startPtyBus(): Promise<void> {
  if (started) return started;
  started = (async () => {
    await listen<{ id: string; data: string }>("pty://output", (e) => {
      output.get(e.payload.id)?.(decode(e.payload.data));
    });
    await listen<{ id: string }>("pty://exit", (e) => {
      exits.get(e.payload.id)?.();
    });
    await listen<string>("pty://secret-wanted", (e) => {
      secretWanted.get(e.payload)?.();
    });
  })();
  return started;
}

export function subscribe(
  id: string,
  handlers: { onOutput: OutputHandler; onExit: VoidHandler; onSecretWanted: VoidHandler },
) {
  output.set(id, handlers.onOutput);
  exits.set(id, handlers.onExit);
  secretWanted.set(id, handlers.onSecretWanted);
  return () => {
    output.delete(id);
    exits.delete(id);
    secretWanted.delete(id);
  };
}
