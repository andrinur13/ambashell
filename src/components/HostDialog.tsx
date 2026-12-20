import { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { Button, Field, inputClass, Modal } from "./ui";
import { api } from "../lib/api";
import type { AuthMethod, Group, Host, SshKey } from "../lib/types";

interface Props {
  host: Host;
  groups: Group[];
  keys: SshKey[];
  onClose: () => void;
  onSaved: (host: Host) => void;
  onManageKeys: () => void;
}

export default function HostDialog({
  host,
  groups,
  keys,
  onClose,
  onSaved,
  onManageKeys,
}: Props) {
  const [draft, setDraft] = useState<Host>(host);
  const [secret, setSecret] = useState("");
  const [hasStored, setHasStored] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.hasCredential(host.id).then(setHasStored).catch(() => {});
  }, [host.id]);

  const selectedKey = keys.find((k) => k.id === draft.keyId) ?? null;

  const set = <K extends keyof Host>(key: K, value: Host[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const save = async () => {
    if (!draft.hostname.trim() || !draft.username.trim()) {
      setError("Hostname and username are required.");
      return;
    }
    if (/\s/.test(draft.hostname) || /\s/.test(draft.username)) {
      setError("Hostname and username cannot contain spaces.");
      return;
    }
    if (draft.authMethod === "key" && !draft.keyId) {
      setError("Choose a key, or add one first.");
      return;
    }
    const clean: Host = {
      ...draft,
      name: draft.name.trim() || draft.hostname.trim(),
      hostname: draft.hostname.trim(),
      username: draft.username.trim(),
      port: Number(draft.port) || 22,
      keyPath: null,
      keyId: draft.authMethod === "key" ? draft.keyId : null,
      jumpHost: draft.jumpHost?.trim() || null,
    };
    try {
      await api.saveHost(clean);
      if (secret) await api.setCredential(clean.id, secret);
      onSaved(clean);
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <Modal title={host.createdAt ? "Edit host" : "New host"} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Label">
          <input
            autoFocus
            className={inputClass}
            value={draft.name}
            placeholder="Production web"
            onChange={(e) => set("name", e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-[1fr_90px] gap-3">
          <Field label="Hostname">
            <input
              className={inputClass}
              value={draft.hostname}
              placeholder="10.0.0.5"
              onChange={(e) => set("hostname", e.target.value)}
            />
          </Field>
          <Field label="Port">
            <input
              className={inputClass}
              type="number"
              min={1}
              max={65535}
              value={draft.port}
              onChange={(e) => set("port", Number(e.target.value))}
            />
          </Field>
        </div>
        <Field label="Username">
          <input
            className={inputClass}
            value={draft.username}
            placeholder="deploy"
            onChange={(e) => set("username", e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Authentication">
            <select
              className={inputClass}
              value={draft.authMethod}
              onChange={(e) => set("authMethod", e.target.value as AuthMethod)}
            >
              <option value="agent">SSH agent</option>
              <option value="key">Private key</option>
              <option value="password">Password</option>
            </select>
          </Field>
          <Field label="Group">
            <select
              className={inputClass}
              value={draft.groupId ?? ""}
              onChange={(e) => set("groupId", e.target.value || null)}
            >
              <option value="">None</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {draft.authMethod === "key" && (
          <div className="space-y-1.5">
            <Field label="Private key">
              <div className="flex gap-2">
                <select
                  className={inputClass}
                  value={draft.keyId ?? ""}
                  onChange={(e) => set("keyId", e.target.value || null)}
                >
                  <option value="">Choose a key…</option>
                  {keys.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                      {k.keyType && ` · ${k.keyType}`}
                    </option>
                  ))}
                </select>
                <Button onClick={onManageKeys} title="Manage SSH keys">
                  <KeyRound size={13} />
                  {keys.length ? "Manage" : "Add key"}
                </Button>
              </div>
            </Field>
            {selectedKey && (
              <p className="font-mono text-[10.5px] text-[var(--text-faint)]">
                {selectedKey.fingerprint || selectedKey.path}
                {selectedKey.encrypted && " · passphrase-protected"}
              </p>
            )}
            {!keys.length && (
              <p className="text-[11px] text-[var(--text-faint)]">
                No keys saved yet. Add one and its passphrase is entered once, for every host that
                uses it.
              </p>
            )}
          </div>
        )}

        {draft.authMethod === "password" && (
          <div className="space-y-1.5">
            <Field label="Password">
              <input
                className={inputClass}
                type="password"
                value={secret}
                autoComplete="off"
                placeholder={hasStored ? "Saved — type to replace" : "Stored in your OS keychain"}
                onChange={(e) => setSecret(e.target.value)}
              />
            </Field>
            <p className="text-[11px] leading-relaxed text-[var(--text-faint)]">
              {hasStored
                ? "Saved in your OS keychain and typed in for you when this host asks."
                : "Leave empty to be asked by the terminal each time you connect."}
            </p>
          </div>
        )}

        <Field label="Jump host (optional)">
          <input
            className={inputClass}
            value={draft.jumpHost ?? ""}
            placeholder="user@bastion:22"
            onChange={(e) => set("jumpHost", e.target.value)}
          />
        </Field>

        {error && <p className="text-[12px] text-red-400">{error}</p>}

        <div className="flex items-center justify-between pt-1">
          {hasStored ? (
            <Button
              variant="danger"
              onClick={() => {
                void api.deleteCredential(host.id).then(() => setHasStored(false));
              }}
            >
              Forget password
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary">
              Save host
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
