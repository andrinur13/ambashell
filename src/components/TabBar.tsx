import { Columns2, Plus, RotateCw, Terminal as TermIcon, X } from "lucide-react";
import { Button, StatusDot } from "./ui";
import type { Pane, Tab } from "../lib/types";

interface Props {
  tabs: Tab[];
  activeTabId: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onNewTab: () => void;
  onSplit: () => void;
  onReconnect: () => void;
  canReconnect: boolean;
}

const tabTitle = (tab: Tab): Pane =>
  tab.panes.find((p) => p.id === tab.activePaneId) ?? tab.panes[0];

export default function TabBar({
  tabs,
  activeTabId,
  onSelect,
  onClose,
  onNewTab,
  onSplit,
  onReconnect,
  canReconnect,
}: Props) {
  return (
    <div
      data-tauri-drag-region
      className="flex h-10 shrink-0 items-center gap-1 border-b border-[var(--line)] bg-[var(--surface)] pr-2"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {tabs.map((tab) => {
          const pane = tabTitle(tab);
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              onMouseDown={() => onSelect(tab.id)}
              className={`group flex h-7 min-w-0 max-w-52 shrink-0 items-center gap-1.5 rounded-md pl-2.5 pr-1 text-[12px] ${
                isActive
                  ? "bg-[var(--surface-raised)] text-[var(--text)]"
                  : "text-[var(--text-dim)] hover:bg-[var(--surface-raised)]/60"
              }`}
            >
              <StatusDot status={pane?.status ?? "disconnected"} />
              <span className="min-w-0 flex-1 truncate">{pane?.title ?? "Terminal"}</span>
              {tab.panes.length > 1 && (
                <span className="shrink-0 text-[10px] text-[var(--text-faint)]">
                  {tab.panes.length}
                </span>
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onClose(tab.id);
                }}
                title="Close tab"
                aria-label="Close tab"
                className="shrink-0 rounded p-0.5 text-[var(--text-faint)] opacity-0 hover:bg-[var(--surface-sunken)] hover:text-[var(--text)] group-hover:opacity-100 focus-visible:opacity-100 outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
        <Button onClick={onNewTab} title="New local terminal tab">
          <Plus size={14} />
        </Button>
      </div>
      <Button onClick={onReconnect} title="Reconnect active pane" disabled={!canReconnect}>
        <RotateCw size={14} />
      </Button>
      <Button onClick={onSplit} title="Split terminal" disabled={!tabs.length}>
        <Columns2 size={14} />
      </Button>
      <span className="ml-1 flex items-center gap-1.5 pl-1 text-[11px] text-[var(--text-faint)]">
        <TermIcon size={12} className="text-[var(--accent)]" />
        AmbaShell
      </span>
    </div>
  );
}
