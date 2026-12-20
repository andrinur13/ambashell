import { useEffect, useState } from "react";
import { Button, Field, inputClass, Modal } from "./ui";
import { api } from "../lib/api";
import type { AuthMethod, Group, Host } from "../lib/types";

interface Props {
  host: Host;
  groups: Group[];
  onClose: () => void;
  onSaved: (host: Host) => void;
}

export default function HostDialog({ host, groups, onClose, onSaved }: Props) {
  const [draft, setDraft] = useState<Host>(host);
  const [secret, setSecret] = useState("");
  const [hasStored, setHasStored] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.hasCredential(host.id).then(setHasStored).catch(() => {});
  }, [host.id]);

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
    if (draft.authMethod === "key" && !draft.keyPath?.trim()) {
      setError("Key authentication needs a private key path.");
      return;
    }
    const clean: Host = {
      ...draft,
      name: draft.name.trim() || draft.hostname.trim(),
      hostname: draft.hostname.trim(),
      username: draft.username.trim(),
      port: Number(draft.port) || 22,
      keyPath: draft.authMethod === "key" ? (draft.keyPath?.trim() ?? null) : null,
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
          <Field label="Private key path">
            <input
              className={inputClass}
              value={draft.keyPath ?? ""}
              placeholder="~/.ssh/id_ed25519"
              onChange={(e) => set("keyPath", e.target.value)}
            />
          </Field>
        )}

        {draft.authMethod === "password" && (
          <Field label={hasStored ? "Password (stored in keychain)" : "Password"}>
            <input
              className={inputClass}
              type="password"
              value={secret}
              placeholder={hasStored ? "•••••••• saved — type to replace" : "Stored in your OS keychain"}
              onChange={(e) => setSecret(e.target.value)}
            />
          </Field>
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
