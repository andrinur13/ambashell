import { useEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "../lib/api";
import { startPtyBus, subscribe } from "../lib/pty";
import { COLOR_SCHEMES } from "../lib/themes";
import type { Pane, Settings } from "../lib/types";

interface Props {
  pane: Pane;
  settings: Settings;
  active: boolean;
  /** Called when the pane's session ends or fails to start. */
  onStatus: (status: Pane["status"], detail?: string) => void;
  onSecretWanted: () => void;
  onFocus: () => void;
}

/** xterm.js lives outside React state: the DOM node and the terminal instance
 *  are created once per pane, and React never re-renders their contents. */
export default function Terminal({
  pane,
  settings,
  active,
  onStatus,
  onSecretWanted,
  onFocus,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const statusRef = useRef(onStatus);
  const secretRef = useRef(onSecretWanted);
  statusRef.current = onStatus;
  secretRef.current = onSecretWanted;

  // Create the terminal and its session exactly once.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let disposed = false;

    const term = new XTerm({
      fontFamily: settings.fontFamily,
      fontSize: settings.fontSize,
      scrollback: settings.scrollback,
      cursorBlink: settings.cursorBlink,
      allowProposedApi: true,
      macOptionIsMeta: true,
      theme: COLOR_SCHEMES[settings.colorScheme] ?? COLOR_SCHEMES.graphite,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(
      new WebLinksAddon((_event, uri) => {
        void openUrl(uri);
      }),
    );
    const unicode = new Unicode11Addon();
    term.loadAddon(unicode);
    term.unicode.activeVersion = "11";

    term.open(el);
    termRef.current = term;
    fitRef.current = fit;
    try {
      fit.fit();
    } catch {
      /* element not laid out yet; the observer below retries */
    }

    const unsubscribe = subscribe(pane.sessionId, {
      onOutput: (bytes) => term.write(bytes),
      onExit: () => {
        statusRef.current("disconnected");
        term.write("\r\n\x1b[38;5;245m[session ended]\x1b[0m\r\n");
      },
      onSecretWanted: () => secretRef.current(),
    });

    const onData = term.onData((data) => {
      void api.write(pane.sessionId, data).catch(() => {});
    });

    (async () => {
      await startPtyBus();
      if (disposed) return;
      const cols = term.cols || 80;
      const rows = term.rows || 24;
      try {
        if (pane.kind === "local") {
          await api.openLocal(pane.sessionId, cols, rows);
        } else {
          await api.openSsh(
            pane.sessionId,
            {
              hostname: pane.sshParams!.hostname,
              username: pane.sshParams!.username,
              port: pane.sshParams!.port,
              keyPath: pane.sshParams!.keyPath,
              jumpHost: pane.sshParams!.jumpHost,
              authMethod: pane.sshParams!.authMethod,
            },
            cols,
            rows,
            pane.hostId,
          );
        }
        if (!disposed) statusRef.current("connected");
      } catch (err) {
        if (disposed) return;
        statusRef.current("error", String(err));
        term.write(`\r\n\x1b[31m${String(err)}\x1b[0m\r\n`);
      }
    })();

    const ro = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return;
      try {
        fit.fit();
        void api.resize(pane.sessionId, term.cols, term.rows).catch(() => {});
      } catch {
        /* ignore transient layout errors */
      }
    });
    ro.observe(el);

    return () => {
      disposed = true;
      ro.disconnect();
      onData.dispose();
      unsubscribe();
      term.dispose();
      void api.close(pane.sessionId).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.sessionId]);

  // Live-apply appearance changes without recreating the session.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontFamily = settings.fontFamily;
    term.options.fontSize = settings.fontSize;
    term.options.scrollback = settings.scrollback;
    term.options.cursorBlink = settings.cursorBlink;
    term.options.theme = COLOR_SCHEMES[settings.colorScheme] ?? COLOR_SCHEMES.graphite;
    try {
      fitRef.current?.fit();
      void api.resize(pane.sessionId, term.cols, term.rows).catch(() => {});
    } catch {
      /* ignore */
    }
  }, [
    settings.fontFamily,
    settings.fontSize,
    settings.scrollback,
    settings.cursorBlink,
    settings.colorScheme,
    pane.sessionId,
  ]);

  useEffect(() => {
    if (active) termRef.current?.focus();
  }, [active]);

  return (
    <div
      className="h-full w-full overflow-hidden px-2 py-1"
      onMouseDown={onFocus}
      style={{ background: (COLOR_SCHEMES[settings.colorScheme] ?? COLOR_SCHEMES.graphite).background }}
    >
      <div ref={hostRef} className="h-full w-full" />
    </div>
  );
}
