/** Shared primitives. Small on purpose — one place for focus rings and spacing. */
import type { ReactNode } from "react";

export function Button({
  children,
  onClick,
  variant = "ghost",
  title,
  type = "button",
  disabled,
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "ghost" | "primary" | "danger";
  title?: string;
  type?: "button" | "submit";
  disabled?: boolean;
  className?: string;
}) {
  const base =
    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-40 disabled:pointer-events-none";
  const styles = {
    ghost: "text-[var(--text-dim)] hover:bg-[var(--surface-raised)] hover:text-[var(--text)]",
    primary: "bg-[var(--accent)] text-[#06120d] font-medium hover:brightness-110",
    danger: "text-red-400 hover:bg-red-500/10",
  }[variant];
  return (
    <button
      type={type}
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={`${base} ${styles} ${className}`}
    >
      {children}
    </button>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">{label}</span>
      {children}
    </label>
  );
}

export const inputClass =
  "w-full rounded-md border border-[var(--line)] bg-[var(--surface-sunken)] px-2.5 py-1.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]";

export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 p-8 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label={title}
        className={`mt-10 w-full ${wide ? "max-w-3xl" : "max-w-md"} overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface-raised)] shadow-2xl`}
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-2.5">
          <h2 className="text-[13px] font-medium">{title}</h2>
          <Button onClick={onClose} title="Close">
            Esc
          </Button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

export function StatusDot({ status }: { status: string }) {
  const color =
    status === "connected"
      ? "bg-[var(--accent)]"
      : status === "connecting"
        ? "bg-amber-400 animate-pulse"
        : status === "error"
          ? "bg-red-400"
          : "bg-[var(--text-faint)]";
  return <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${color}`} />;
}
