import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Folder,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
} from "lucide-react";
import { Button, inputClass, StatusDot } from "./ui";
import type { Group, Host } from "../lib/types";

interface Props {
  hosts: Host[];
  groups: Group[];
  activeHostIds: Set<string>;
  query: string;
  searchRef: React.RefObject<HTMLInputElement | null>;
  onQuery: (q: string) => void;
  onConnect: (host: Host) => void;
  onEdit: (host: Host) => void;
  onDuplicate: (host: Host) => void;
  onDelete: (host: Host) => void;
  onToggleFavorite: (host: Host) => void;
  onNewHost: () => void;
  onNewGroup: () => void;
  onDeleteGroup: (group: Group) => void;
  /** Moves a host into a folder, or out of one when groupId is null. */
  onMoveToGroup: (host: Host, groupId: string | null) => void;
}

export default function Sidebar({
  hosts,
  groups,
  activeHostIds,
  query,
  searchRef,
  onQuery,
  onConnect,
  onEdit,
  onDuplicate,
  onDelete,
  onToggleFavorite,
  onNewHost,
  onNewGroup,
  onDeleteGroup,
  onMoveToGroup,
}: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dragOver, setDragOver] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return hosts;
    return hosts.filter((h) =>
      [h.name, h.hostname, h.username].some((v) => v.toLowerCase().includes(q)),
    );
  }, [hosts, query]);

  const favorites = filtered.filter((h) => h.favorite);
  const recent = useMemo(
    () =>
      [...filtered]
        .filter((h) => h.lastConnected)
        .sort((a, b) => (b.lastConnected ?? 0) - (a.lastConnected ?? 0))
        .slice(0, 5),
    [filtered],
  );
  const ungrouped = filtered.filter((h) => !h.groupId);

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const row = (host: Host) => (
    <div
      key={host.id}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/ambashell-host", host.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      className="group flex cursor-default items-center gap-2 rounded-md px-2 py-1 hover:bg-[var(--surface-raised)]"
    >
      <StatusDot status={activeHostIds.has(host.id) ? "connected" : "idle"} />
      {/* One connect per activation. The row used to carry onDoubleClick as
          well, and a double click fires click, click, dblclick — so one
          impatient double click opened three SSH sessions. */}
      <button
        onClick={() => onConnect(host)}
        className="min-w-0 flex-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
        title={`Connect to ${host.username}@${host.hostname}:${host.port}`}
      >
        <div className="truncate text-[12.5px] text-[var(--text)]">{host.name}</div>
        <div className="truncate text-[11px] text-[var(--text-faint)]">
          {host.username}@{host.hostname}
          {host.port !== 22 && `:${host.port}`}
        </div>
      </button>
      <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <Button onClick={() => onToggleFavorite(host)} title="Toggle favorite" className="px-1 py-1">
          <Star
            size={13}
            className={host.favorite ? "fill-[var(--accent)] text-[var(--accent)]" : ""}
          />
        </Button>
        <Button onClick={() => onEdit(host)} title="Edit host" className="px-1 py-1">
          <Pencil size={13} />
        </Button>
        <Button onClick={() => onDuplicate(host)} title="Duplicate host" className="px-1 py-1">
          <Copy size={13} />
        </Button>
        <Button
          onClick={() => onDelete(host)}
          title="Delete host"
          variant="danger"
          className="px-1 py-1"
        >
          <Trash2 size={13} />
        </Button>
      </div>
    </div>
  );

  const section = (
    id: string,
    label: string,
    icon: React.ReactNode,
    items: Host[],
    extra?: React.ReactNode,
    /** When set, dropping a host here files it into this group. */
    dropTarget?: string | null,
  ) => {
    // A folder stays visible while empty, so there is somewhere to drop into.
    if (!items.length && dropTarget === undefined) return null;
    const isOpen = !collapsed.has(id);
    const droppable = dropTarget !== undefined;
    return (
      <div
        key={id}
        className={`mb-1 rounded-md ${dragOver === id ? "bg-[var(--accent)]/10 ring-1 ring-[var(--accent)]/40" : ""}`}
        onDragOver={
          droppable
            ? (e) => {
                if (!e.dataTransfer.types.includes("text/ambashell-host")) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                setDragOver(id);
              }
            : undefined
        }
        onDragLeave={droppable ? () => setDragOver((v) => (v === id ? null : v)) : undefined}
        onDrop={
          droppable
            ? (e) => {
                e.preventDefault();
                setDragOver(null);
                const hostId = e.dataTransfer.getData("text/ambashell-host");
                const host = hosts.find((h) => h.id === hostId);
                if (host && host.groupId !== dropTarget) onMoveToGroup(host, dropTarget);
              }
            : undefined
        }
      >
        <div className="group flex items-center gap-1">
          <button
            onClick={() => toggle(id)}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-1 text-[11px] uppercase tracking-wide text-[var(--text-faint)] hover:text-[var(--text-dim)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {icon}
            <span className="truncate">{label}</span>
            <span className="ml-auto tabular-nums">{items.length}</span>
          </button>
          {extra}
        </div>
        {isOpen && <div className="mt-0.5 space-y-0.5 pl-1">{items.map(row)}</div>}
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col bg-[var(--surface)]">
      <div className="flex items-center gap-1 px-2 pb-2">
        <div className="relative flex-1">
          <Search
            size={13}
            className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-faint)]"
          />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Search hosts"
            aria-label="Search hosts"
            className={`${inputClass} pl-7`}
          />
        </div>
        <Button onClick={onNewHost} title="New host">
          <Plus size={14} />
        </Button>
        <Button onClick={onNewGroup} title="New group">
          <FolderPlus size={14} />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {section("favorites", "Favorites", <Star size={12} />, favorites)}
        {section("recent", "Recent", <Clock size={12} />, recent)}
        {groups.map((g) =>
          section(
            g.id,
            g.name,
            <Folder size={12} />,
            filtered.filter((h) => h.groupId === g.id),
            <Button
              onClick={() => onDeleteGroup(g)}
              title={`Delete group ${g.name}`}
              variant="danger"
              className="px-1 py-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            >
              <Trash2 size={12} />
            </Button>,
            g.id,
          ),
        )}

        {/* A host that belongs to no folder is a host, not leftovers: it sits
            at the top level. Dropping one here takes it out of its folder. */}
        {ungrouped.length > 0 && (
          <div
            className={`mt-1 space-y-0.5 rounded-md ${
              dragOver === "__root" ? "bg-[var(--accent)]/10 ring-1 ring-[var(--accent)]/40" : ""
            }`}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes("text/ambashell-host")) return;
              e.preventDefault();
              setDragOver("__root");
            }}
            onDragLeave={() => setDragOver((v) => (v === "__root" ? null : v))}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(null);
              const host = hosts.find(
                (h) => h.id === e.dataTransfer.getData("text/ambashell-host"),
              );
              if (host?.groupId) onMoveToGroup(host, null);
            }}
          >
            {groups.length > 0 && (
              <div className="px-1 pt-1 text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
                Hosts
              </div>
            )}
            {ungrouped.map(row)}
          </div>
        )}

        {!hosts.length && (
          <p className="px-2 py-6 text-center text-[12px] leading-relaxed text-[var(--text-faint)]">
            No saved hosts yet.
            <br />
            Add one, or import <code className="text-[var(--text-dim)]">~/.ssh/config</code> from
            Settings.
          </p>
        )}
        {hosts.length > 0 && !filtered.length && (
          <p className="px-2 py-6 text-center text-[12px] text-[var(--text-faint)]">
            No hosts match “{query}”.
          </p>
        )}
      </div>
    </div>
  );
}
