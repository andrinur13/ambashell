import { useEffect, useMemo, useRef, useState } from "react";
import { inputClass } from "./ui";
import type { Host } from "../lib/types";

export interface Command {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface Props {
  hosts: Host[];
  commands: Command[];
  onConnect: (host: Host) => void;
  onClose: () => void;
}

export default function Palette({ hosts, commands, onConnect, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hostItems: Command[] = hosts
      .filter((h) =>
        !q || [h.name, h.hostname, h.username].some((v) => v.toLowerCase().includes(q)),
      )
      .map((h) => ({
        id: `host:${h.id}`,
        label: h.name,
        hint: `${h.username}@${h.hostname}:${h.port}`,
        run: () => onConnect(h),
      }));
    const cmdItems = commands.filter((c) => !q || c.label.toLowerCase().includes(q));
    // A bare query is almost always "connect me somewhere": hosts lead.
    return [...hostItems, ...cmdItems];
  }, [hosts, commands, query, onConnect]);

  useEffect(() => setIndex(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const run = (item: Command | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 p-8 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label="Command palette"
        className="mt-[12vh] w-full max-w-xl overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface-raised)] shadow-2xl"
      >
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setIndex((i) => Math.min(i + 1, items.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setIndex((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(items[index]);
            }
          }}
          placeholder="Connect to a host or run a command…"
          aria-label="Command palette query"
          className={`${inputClass} rounded-none border-0 border-b border-[var(--line)] bg-transparent px-4 py-3 text-[14px] focus:border-[var(--line)]`}
        />
        <div ref={listRef} className="max-h-80 overflow-y-auto p-1.5">
          {items.map((item, i) => (
            <button
              key={item.id}
              data-selected={i === index}
              onMouseEnter={() => setIndex(i)}
              onClick={() => run(item)}
              className={`flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left outline-none ${
                i === index ? "bg-[var(--accent)]/15 text-[var(--text)]" : "text-[var(--text-dim)]"
              }`}
            >
              <span className="min-w-0 flex-1 truncate text-[13px]">{item.label}</span>
              {item.hint && (
                <span className="shrink-0 text-[11px] text-[var(--text-faint)]">{item.hint}</span>
              )}
            </button>
          ))}
          {!items.length && (
            <p className="px-3 py-6 text-center text-[12px] text-[var(--text-faint)]">
              Nothing matches “{query}”.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
