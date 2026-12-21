import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelLeftClose, PanelLeftOpen, Settings as SettingsIcon } from "lucide-react";
import Sidebar from "./components/Sidebar";
import TabBar from "./components/TabBar";
import Terminal from "./components/Terminal";
import HostDialog from "./components/HostDialog";
import SettingsPanel from "./components/SettingsPanel";
import Palette, { type Command } from "./components/Palette";
import NameDialog from "./components/NameDialog";
import KeyManager from "./components/KeyManager";
import { Button, StatusDot } from "./components/ui";
import { ask } from "@tauri-apps/plugin-dialog";
import { api, newId } from "./lib/api";
import { matchAction } from "./lib/shortcuts";
import {
  DEFAULT_SETTINGS,
  type EnvInfo,
  type Group,
  type Host,
  type Pane,
  type Settings,
  type SshKey,
  type Tab,
} from "./lib/types";

const SIDEBAR_MIN = 190;
const SIDEBAR_MAX = 420;

const emptyHost = (): Host => ({
  id: newId(),
  name: "",
  hostname: "",
  username: "",
  port: 22,
  groupId: null,
  favorite: false,
  authMethod: "agent",
  keyPath: null,
  keyId: null,
  jumpHost: null,
  lastConnected: null,
  createdAt: 0,
});

export default function App() {
  const [hosts, setHosts] = useState<Host[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [keys, setKeys] = useState<SshKey[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [env, setEnv] = useState<EnvInfo | null>(null);

  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState("");

  const [sidebarWidth, setSidebarWidth] = useState(248);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const [editing, setEditing] = useState<Host | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [namingGroup, setNamingGroup] = useState(false);
  const [showKeys, setShowKeys] = useState(false);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const activePane = activeTab?.panes.find((p) => p.id === activeTab.activePaneId) ?? null;

  // ---- data loading ----

  const reloadHosts = useCallback(() => {
    void api.listHosts().then(setHosts).catch(() => {});
    void api.listGroups().then(setGroups).catch(() => {});
    void api.listKeys().then(setKeys).catch(() => {});
  }, []);

  useEffect(() => {
    reloadHosts();
    void api.envInfo().then(setEnv).catch(() => {});
    void api
      .getSettings()
      .then((stored) => setSettings((s) => ({ ...s, ...(stored as Partial<Settings>) })))
      .catch(() => {});
  }, [reloadHosts]);

  // ---- theme ----

  useEffect(() => {
    const apply = () => {
      const dark =
        settings.theme === "dark" ||
        (settings.theme === "system" &&
          window.matchMedia("(prefers-color-scheme: dark)").matches);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
    };
    apply();
    if (settings.theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [settings.theme]);

  const updateSetting = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => {
    setSettings((s) => ({ ...s, [key]: value }));
    void api.setSetting(key, value).catch(() => {});
  }, []);

  // Terminal colors follow the UI theme unless the user picked a scheme explicitly.
  const effectiveSettings = useMemo<Settings>(() => {
    const uiIsLight = document.documentElement.dataset.theme === "light";
    if (settings.colorScheme === "graphite" && uiIsLight) {
      return { ...settings, colorScheme: "light" };
    }
    return settings;
  }, [settings]);

  // ---- panes & tabs ----

  const patchPane = useCallback((paneId: string, patch: Partial<Pane>) => {
    setTabs((prev) =>
      prev.map((t) => ({
        ...t,
        panes: t.panes.map((p) => (p.id === paneId ? { ...p, ...patch } : p)),
      })),
    );
  }, []);

  // Focus follows a tab that was added here; a tab that goes away is handled by
  // the effect below. Neither path carries a flag out of a state updater: React
  // runs updaters during render, so a flag read straight after setTabs can still
  // hold its initial value while a previous update is pending.
  useEffect(() => {
    if (!activeTabId || tabs.some((t) => t.id === activeTabId)) return;
    setActiveTabId(tabs[tabs.length - 1]?.id ?? "");
  }, [tabs, activeTabId]);

  const addPane = useCallback(
    (pane: Pane, mode: "tab" | "split") => {
      // Which branch applies is decided out here, from the tab already derived
      // from state, so each updater does one pure thing.
      const target = mode === "split" ? activeTab : null;
      if (target) {
        setTabs((prev) =>
          prev.map((t) => {
            // Re-running must not append the same pane twice.
            if (t.id !== target.id || t.panes.some((p) => p.id === pane.id)) return t;
            return { ...t, panes: [...t.panes, pane], activePaneId: pane.id };
          }),
        );
        return;
      }
      // The tab id is minted here, not inside the updater. React invokes a
      // state updater twice in development to surface impure ones, and this
      // updater used to create a tab and schedule a focus change, so one
      // click produced several tabs and several PTYs.
      const tabId = newId();
      setTabs((prev) => {
        if (prev.some((t) => t.id === tabId)) return prev;
        return [...prev, { id: tabId, panes: [pane], activePaneId: pane.id, split: "row" }];
      });
      setActiveTabId(tabId);
    },
    [activeTab],
  );

  const connect = useCallback(
    (host: Host, mode: "tab" | "split" = "tab") => {
      const pane: Pane = {
        id: newId(),
        sessionId: newId(),
        title: host.name || host.hostname,
        hostId: host.id,
        status: "connecting",
        kind: "ssh",
        sshParams: {
          hostname: host.hostname,
          username: host.username,
          port: host.port,
          keyPath: host.keyPath,
          jumpHost: host.jumpHost,
          authMethod: host.authMethod,
        },
        keyId: host.keyId,
      };
      addPane(pane, mode);
      void api.touchHost(host.id).then(reloadHosts).catch(() => {});
    },
    [addPane, reloadHosts],
  );

  const newLocalTab = useCallback(() => {
    addPane(
      {
        id: newId(),
        sessionId: newId(),
        title: "Local shell",
        hostId: null,
        status: "connecting",
        kind: "local",
      },
      "tab",
    );
  }, [addPane]);

  const splitActive = useCallback(() => {
    if (!activePane) {
      newLocalTab();
      return;
    }
    const clone: Pane = {
      ...activePane,
      id: newId(),
      sessionId: newId(),
      status: "connecting",
    };
    addPane(clone, "split");
  }, [activePane, addPane, newLocalTab]);

  const reconnectActive = useCallback(() => {
    if (!activePane) return;
    // A fresh session id makes Terminal tear down the old PTY and open a new one.
    patchPane(activePane.id, { sessionId: newId(), status: "connecting" });
  }, [activePane, patchPane]);

  const closeTab = useCallback((tabId: string) => {
    setTabs((prev) => prev.filter((t) => t.id !== tabId));
  }, []);

  const closePane = useCallback((tabId: string, paneId: string) => {
    setTabs((prev) =>
      prev.flatMap((t) => {
        if (t.id !== tabId) return [t];
        const panes = t.panes.filter((p) => p.id !== paneId);
        if (!panes.length) return [];
        return [{ ...t, panes, activePaneId: panes[panes.length - 1].id }];
      }),
    );
  }, []);

  const cycleTab = useCallback(
    (delta: number) => {
      if (tabs.length < 2) return;
      const idx = tabs.findIndex((t) => t.id === activeTabId);
      const next = (idx + delta + tabs.length) % tabs.length;
      setActiveTabId(tabs[next].id);
    },
    [tabs, activeTabId],
  );

  // ---- host actions ----

  const saveHostAndClose = useCallback(
    (host: Host) => {
      setEditing(null);
      setHosts((prev) => {
        const exists = prev.some((h) => h.id === host.id);
        return exists ? prev.map((h) => (h.id === host.id ? host : h)) : [...prev, host];
      });
      reloadHosts();
    },
    [reloadHosts],
  );

  const duplicateHost = useCallback(
    (host: Host) => {
      const copy: Host = { ...host, id: newId(), name: `${host.name} copy`, createdAt: 0, lastConnected: null };
      void api.saveHost(copy).then(reloadHosts).catch(() => {});
    },
    [reloadHosts],
  );

  const removeHost = useCallback(
    (host: Host) => {
      void (async () => {
        const yes = await ask(`Delete “${host.name}” and any saved password for it?`, {
          title: "Delete host",
          kind: "warning",
          okLabel: "Delete",
          cancelLabel: "Cancel",
        });
        if (!yes) return;
        await api.deleteHost(host.id).catch(() => {});
        reloadHosts();
      })();
    },
    [reloadHosts],
  );

  const moveToGroup = useCallback(
    (host: Host, groupId: string | null) => {
      const next = { ...host, groupId };
      setHosts((prev) => prev.map((h) => (h.id === host.id ? next : h)));
      void api.saveHost(next).catch(() => reloadHosts());
    },
    [reloadHosts],
  );

  const toggleFavorite = useCallback(
    (host: Host) => {
      const next = { ...host, favorite: !host.favorite };
      setHosts((prev) => prev.map((h) => (h.id === host.id ? next : h)));
      void api.saveHost(next).catch(() => reloadHosts());
    },
    [reloadHosts],
  );

  const createGroup = useCallback(
    (name: string) => {
      setNamingGroup(false);
      void api
        .saveGroup({ id: newId(), name, parentId: null, createdAt: 0 })
        .then(reloadHosts)
        .catch(() => {});
    },
    [reloadHosts],
  );

  const removeGroup = useCallback(
    (group: Group) => {
      void (async () => {
        const yes = await ask(`Delete group “${group.name}”? Its hosts are kept.`, {
          title: "Delete group",
          kind: "warning",
          okLabel: "Delete",
          cancelLabel: "Cancel",
        });
        if (!yes) return;
        await api.deleteGroup(group.id).catch(() => {});
        reloadHosts();
      })();
    },
    [reloadHosts],
  );

  // ---- keyboard shortcuts ----

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowPalette(false);
        setShowSettings(false);
        setEditing(null);
        setNamingGroup(false);
        setShowKeys(false);
        return;
      }
      const action = matchAction(e);
      if (!action) return;
      e.preventDefault();
      switch (action) {
        case "palette":
          setShowPalette(true);
          break;
        case "newTab":
          newLocalTab();
          break;
        case "closeTab":
          if (activeTabId) closeTab(activeTabId);
          break;
        case "split":
          splitActive();
          break;
        case "searchHosts":
          setSidebarOpen(true);
          queueMicrotask(() => searchRef.current?.focus());
          break;
        case "settings":
          setShowSettings(true);
          break;
        case "nextTab":
          cycleTab(1);
          break;
        case "prevTab":
          cycleTab(-1);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTabId, closeTab, cycleTab, newLocalTab, splitActive]);

  // ---- sidebar resize ----

  const startResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const move = (ev: MouseEvent) =>
      setSidebarWidth(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, ev.clientX)));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }, []);

  const commands = useMemo<Command[]>(
    () => [
      { id: "cmd:new-tab", label: "New local terminal", run: newLocalTab },
      { id: "cmd:split", label: "Split terminal", run: splitActive },
      { id: "cmd:reconnect", label: "Reconnect active pane", run: reconnectActive },
      { id: "cmd:new-host", label: "New host…", run: () => setEditing(emptyHost()) },
      { id: "cmd:new-group", label: "New group…", run: () => setNamingGroup(true) },
      { id: "cmd:keys", label: "SSH keys…", run: () => setShowKeys(true) },
      { id: "cmd:settings", label: "Settings", run: () => setShowSettings(true) },
      {
        id: "cmd:sidebar",
        label: sidebarOpen ? "Hide sidebar" : "Show sidebar",
        run: () => setSidebarOpen((v) => !v),
      },
    ],
    [newLocalTab, splitActive, reconnectActive, sidebarOpen],
  );

  const activeHostIds = useMemo(
    () =>
      new Set(
        tabs.flatMap((t) =>
          t.panes.filter((p) => p.hostId && p.status === "connected").map((p) => p.hostId!),
        ),
      ),
    [tabs],
  );

  return (
    <div className="flex h-full flex-col bg-[var(--surface)] text-[var(--text)]">
      <div className="flex min-h-0 flex-1">
        {sidebarOpen && (
          <>
            <aside
              style={{ width: sidebarWidth }}
              className="flex shrink-0 flex-col border-r border-[var(--line)]"
            >
              <div data-tauri-drag-region className="h-10 shrink-0" />
              <div className="min-h-0 flex-1">
                <Sidebar
                  hosts={hosts}
                  groups={groups}
                  activeHostIds={activeHostIds}
                  query={query}
                  searchRef={searchRef}
                  onQuery={setQuery}
                  onConnect={(h) => connect(h)}
                  onEdit={setEditing}
                  onDuplicate={duplicateHost}
                  onDelete={removeHost}
                  onToggleFavorite={toggleFavorite}
                  onNewHost={() => setEditing(emptyHost())}
                  onNewGroup={() => setNamingGroup(true)}
                  onDeleteGroup={removeGroup}
                  onMoveToGroup={moveToGroup}
                />
              </div>
            </aside>
            <div
              onMouseDown={startResize}
              role="separator"
              aria-orientation="vertical"
              className="w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-[var(--accent)]/40"
            />
          </>
        )}

        <main className="flex min-w-0 flex-1 flex-col">
          <TabBar
            tabs={tabs}
            activeTabId={activeTabId}
            onSelect={setActiveTabId}
            onClose={closeTab}
            onNewTab={newLocalTab}
            onSplit={splitActive}
            onReconnect={reconnectActive}
            canReconnect={!!activePane}
          />

          <div className="min-h-0 flex-1">
            {tabs.map((tab) => (
              <div
                key={tab.id}
                className={`h-full ${tab.id === activeTabId ? "flex" : "hidden"} ${
                  tab.split === "row" ? "flex-row" : "flex-col"
                } gap-px bg-[var(--line)]`}
              >
                {tab.panes.map((pane) => (
                  <div
                    key={pane.id}
                    className={`relative min-h-0 min-w-0 flex-1 ${
                      tab.panes.length > 1 && pane.id === tab.activePaneId
                        ? "ring-1 ring-inset ring-[var(--accent)]/40"
                        : ""
                    }`}
                  >
                    <Terminal
                      pane={pane}
                      settings={effectiveSettings}
                      active={tab.id === activeTabId && pane.id === tab.activePaneId}
                      onStatus={(status) => patchPane(pane.id, { status })}
                      onFocus={() =>
                        setTabs((prev) =>
                          prev.map((t) => (t.id === tab.id ? { ...t, activePaneId: pane.id } : t)),
                        )
                      }
                    />
                    {tab.panes.length > 1 && (
                      <Button
                        onClick={() => closePane(tab.id, pane.id)}
                        title="Close pane"
                        className="absolute right-1 top-1 bg-[var(--surface-raised)]/80"
                      >
                        ✕
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            ))}

            {!tabs.length && (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
                <h1 className="text-[15px] font-medium">AmbaShell</h1>
                <p className="max-w-sm text-[12.5px] leading-relaxed text-[var(--text-faint)]">
                  Your servers. Your terminal. Your control.
                  <br />
                  Pick a host from the sidebar, or open a local shell.
                </p>
                <div className="flex gap-2">
                  <Button variant="primary" onClick={newLocalTab}>
                    Local shell
                  </Button>
                  <Button onClick={() => setShowPalette(true)}>Quick connect</Button>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>

      <footer className="flex h-6 shrink-0 items-center gap-3 border-t border-[var(--line)] bg-[var(--surface)] px-2 text-[11px] text-[var(--text-faint)]">
        <Button
          onClick={() => setSidebarOpen((v) => !v)}
          title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
          className="px-1 py-0"
        >
          {sidebarOpen ? <PanelLeftClose size={12} /> : <PanelLeftOpen size={12} />}
        </Button>
        {activePane ? (
          <span className="flex items-center gap-1.5">
            <StatusDot status={activePane.status} />
            {activePane.kind === "ssh" && activePane.sshParams
              ? `${activePane.sshParams.username}@${activePane.sshParams.hostname}:${activePane.sshParams.port}`
              : "local shell"}
            <span className="text-[var(--text-faint)]">· {activePane.status}</span>
          </span>
        ) : (
          <span>No active session</span>
        )}
        <span className="ml-auto flex items-center gap-3">
          <span>
            {tabs.length} tab{tabs.length === 1 ? "" : "s"}
          </span>
          <span>{hosts.length} hosts</span>
          <Button onClick={() => setShowSettings(true)} title="Settings" className="px-1 py-0">
            <SettingsIcon size={12} />
          </Button>
        </span>
      </footer>

      {editing && (
        <HostDialog
          host={editing}
          groups={groups}
          keys={keys}
          onClose={() => setEditing(null)}
          onSaved={saveHostAndClose}
          onManageKeys={() => setShowKeys(true)}
        />
      )}
      {showSettings && (
        <SettingsPanel
          settings={settings}
          env={env}
          onChange={updateSetting}
          onClose={() => setShowSettings(false)}
          onHostsChanged={reloadHosts}
          onManageKeys={() => setShowKeys(true)}
        />
      )}
      {/* After the settings panel: the key manager opens from inside it, and a
          later sibling paints on top. Rendered first, it was hidden behind. */}
      {showKeys && <KeyManager onClose={() => setShowKeys(false)} onChanged={reloadHosts} />}
      {namingGroup && (
        <NameDialog
          title="New group"
          label="Group name"
          onSubmit={createGroup}
          onCancel={() => setNamingGroup(false)}
        />
      )}
      {showPalette && (
        <Palette
          hosts={hosts}
          commands={commands}
          onConnect={(h) => connect(h)}
          onClose={() => setShowPalette(false)}
        />
      )}
    </div>
  );
}
