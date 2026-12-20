import { useState } from "react";
import { save as saveDialog, open as openDialog } from "@tauri-apps/plugin-dialog";
import { Button, Field, inputClass, Modal } from "./ui";
import { api } from "../lib/api";
import { SCHEME_NAMES } from "../lib/themes";
import { SHORTCUTS } from "../lib/shortcuts";
import type { EnvInfo, Settings } from "../lib/types";

interface Props {
  settings: Settings;
  env: EnvInfo | null;
  onChange: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  onClose: () => void;
  onHostsChanged: () => void;
  onManageKeys: () => void;
}

const FONT_CHOICES = [
  { label: "System mono", value: "ui-monospace, SFMono-Regular, Menlo, monospace" },
  { label: "SF Mono", value: '"SF Mono", ui-monospace, monospace' },
  { label: "Menlo", value: "Menlo, monospace" },
  { label: "JetBrains Mono", value: '"JetBrains Mono", ui-monospace, monospace' },
  { label: "Fira Code", value: '"Fira Code", ui-monospace, monospace' },
];

export default function SettingsPanel({
  settings,
  env,
  onChange,
  onClose,
  onHostsChanged,
  onManageKeys,
}: Props) {
  const [message, setMessage] = useState<string | null>(null);

  const importConfig = async () => {
    try {
      const parsed = await api.parseSshConfig();
      if (!parsed.length) {
        setMessage("No importable entries found in ~/.ssh/config.");
        return;
      }
      const added = await api.importSshConfig(parsed);
      onHostsChanged();
      setMessage(
        added ? `Imported ${added} host${added === 1 ? "" : "s"}.` : "All entries were already saved.",
      );
    } catch (err) {
      setMessage(String(err));
    }
  };

  const exportData = async () => {
    try {
      const path = await saveDialog({
        defaultPath: "ambashell-backup.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!path) return;
      await api.exportToFile(path);
      setMessage("Exported hosts, groups and settings (no secrets).");
    } catch (err) {
      setMessage(String(err));
    }
  };

  const importData = async () => {
    try {
      const path = await openDialog({ filters: [{ name: "JSON", extensions: ["json"] }] });
      if (!path || Array.isArray(path)) return;
      const count = await api.importFromFile(path);
      onHostsChanged();
      setMessage(`Imported ${count} host${count === 1 ? "" : "s"}.`);
    } catch (err) {
      setMessage(String(err));
    }
  };

  return (
    <Modal title="Settings" onClose={onClose} wide>
      <div className="grid gap-6 md:grid-cols-2">
        <section className="space-y-3">
          <h3 className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
            Appearance
          </h3>
          <Field label="Theme">
            <select
              className={inputClass}
              value={settings.theme}
              onChange={(e) => onChange("theme", e.target.value as Settings["theme"])}
            >
              <option value="dark">Dark</option>
              <option value="light">Light</option>
              <option value="system">System</option>
            </select>
          </Field>
          <Field label="Terminal color scheme">
            <select
              className={inputClass}
              value={settings.colorScheme}
              onChange={(e) => onChange("colorScheme", e.target.value)}
            >
              {SCHEME_NAMES.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Font">
            <select
              className={inputClass}
              value={settings.fontFamily}
              onChange={(e) => onChange("fontFamily", e.target.value)}
            >
              {FONT_CHOICES.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`Font size (${settings.fontSize}px)`}>
              <input
                type="range"
                min={9}
                max={22}
                value={settings.fontSize}
                onChange={(e) => onChange("fontSize", Number(e.target.value))}
                className="accent-[var(--accent)]"
              />
            </Field>
            <Field label="Scrollback lines">
              <input
                type="number"
                min={500}
                max={200000}
                step={500}
                className={inputClass}
                value={settings.scrollback}
                onChange={(e) => onChange("scrollback", Number(e.target.value) || 1000)}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-[12px] text-[var(--text-dim)]">
            <input
              type="checkbox"
              checked={settings.cursorBlink}
              onChange={(e) => onChange("cursorBlink", e.target.checked)}
              className="accent-[var(--accent)]"
            />
            Blinking cursor
          </label>
        </section>

        <section className="space-y-5">
          <div className="space-y-2">
            <h3 className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">Data</h3>
            <div className="flex flex-wrap gap-2">
              <Button onClick={onManageKeys}>SSH keys</Button>
              <Button onClick={() => void importConfig()}>Import ~/.ssh/config</Button>
              <Button onClick={() => void exportData()}>Export data</Button>
              <Button onClick={() => void importData()}>Import data</Button>
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--text-faint)]">
              Exports contain hosts, groups and settings. Passwords stay in your OS keychain and are
              never written to a file.
            </p>
            {message && <p className="text-[12px] text-[var(--accent)]">{message}</p>}
          </div>

          <div className="space-y-2">
            <h3 className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
              Keyboard shortcuts
            </h3>
            <dl className="space-y-1">
              {SHORTCUTS.map((s) => (
                <div key={s.keys} className="flex items-baseline justify-between gap-3">
                  <dt className="text-[12px] text-[var(--text-dim)]">{s.label}</dt>
                  <dd className="shrink-0 rounded border border-[var(--line)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-faint)]">
                    {s.keys}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="space-y-1">
            <h3 className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
              Environment
            </h3>
            <p className="font-mono text-[11px] text-[var(--text-faint)]">
              {env?.sshVersion ?? "checking…"}
            </p>
            <p className="text-[11px] text-[var(--text-faint)]">
              SSH agent: {env?.hasAgent ? "available" : "not detected"} · platform{" "}
              {env?.platform ?? "?"}
            </p>
          </div>
        </section>
      </div>
    </Modal>
  );
}
