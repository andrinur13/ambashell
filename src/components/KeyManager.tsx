import { useCallback, useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Check, FileKey, KeyRound, Plus, Trash2 } from "lucide-react";
import { Button, Field, inputClass, Modal } from "./ui";
import { api } from "../lib/api";
import type { SshKey } from "../lib/types";

interface Props {
  onClose: () => void;
  onChanged: () => void;
}

type Mode = "list" | "paste";

/** The key store: keys are saved once and reused by any number of hosts, so a
 *  passphrase is entered once rather than per host. */
export default function KeyManager({ onClose, onChanged }: Props) {
  const [keys, setKeys] = useState<SshKey[]>([]);
  const [found, setFound] = useState<SshKey[]>([]);
  const [stored, setStored] = useState<Record<string, boolean>>({});
  const [mode, setMode] = useState<Mode>("list");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [pasteLabel, setPasteLabel] = useState("");
  const [pasteBody, setPasteBody] = useState("");
  const [passphraseFor, setPassphraseFor] = useState<SshKey | null>(null);
  const [passphrase, setPassphrase] = useState("");

  const reload = useCallback(async () => {
    const list = await api.listKeys().catch(() => [] as SshKey[]);
    setKeys(list);
    const flags: Record<string, boolean> = {};
    await Promise.all(
      list.map(async (k) => {
        flags[k.id] = await api.hasKeyPassphrase(k.id).catch(() => false);
      }),
    );
    setStored(flags);
    setFound(await api.discoverKeys().catch(() => [] as SshKey[]));
    onChanged();
  }, [onChanged]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const addFromFile = () =>
    run(async () => {
      const picked = await openDialog({
        title: "Choose a private key",
        multiple: false,
        directory: false,
      });
      if (!picked || Array.isArray(picked)) return;
      const key = await api.addKeyFromPath("", picked);
      await reload();
      setMessage(`Added ${key.label}.`);
      if (key.encrypted) setPassphraseFor(key);
    });

  const addPasted = () =>
    run(async () => {
      if (!pasteBody.trim()) {
        setError("Paste the private key first.");
        return;
      }
      const key = await api.addKeyFromText(pasteLabel, pasteBody);
      setPasteBody("");
      setPasteLabel("");
      setMode("list");
      await reload();
      setMessage(`Saved ${key.label}.`);
      if (key.encrypted) setPassphraseFor(key);
    });

  const adopt = (key: SshKey) =>
    run(async () => {
      const added = await api.addKeyFromPath(key.label, key.path);
      await reload();
      setMessage(`Added ${added.label}.`);
      if (added.encrypted) setPassphraseFor(added);
    });

  const remove = (key: SshKey) =>
    run(async () => {
      await api.deleteKey(key.id);
      await reload();
      setMessage(
        key.managed ? `Deleted ${key.label} and its file.` : `Removed ${key.label} from AmbaShell.`,
      );
    });

  const savePassphrase = () =>
    run(async () => {
      if (!passphraseFor) return;
      await api.setKeyPassphrase(passphraseFor.id, passphrase);
      setPassphrase("");
      setPassphraseFor(null);
      await reload();
      setMessage("Passphrase saved to your OS keychain.");
    });

  if (passphraseFor) {
    return (
      <Modal title={`Passphrase for ${passphraseFor.label}`} onClose={() => setPassphraseFor(null)}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void savePassphrase();
          }}
        >
          <p className="text-[11px] leading-relaxed text-[var(--text-faint)]">
            Checked against the key before it is stored, then kept in your OS keychain and typed
            into the session for you. Every host using this key is covered.
          </p>
          <Field label="Passphrase">
            <input
              autoFocus
              type="password"
              className={inputClass}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
            />
          </Field>
          {error && <p className="text-[12px] text-red-400">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button
              onClick={() => {
                setPassphrase("");
                setPassphraseFor(null);
              }}
            >
              Skip
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !passphrase}>
              Save passphrase
            </Button>
          </div>
        </form>
      </Modal>
    );
  }

  if (mode === "paste") {
    return (
      <Modal title="Paste a private key" onClose={() => setMode("list")}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void addPasted();
          }}
        >
          <Field label="Name">
            <input
              autoFocus
              className={inputClass}
              value={pasteLabel}
              placeholder="Production deploy key"
              onChange={(e) => setPasteLabel(e.target.value)}
            />
          </Field>
          <Field label="Private key">
            <textarea
              className={`${inputClass} h-44 resize-none font-mono text-[11px]`}
              value={pasteBody}
              spellCheck={false}
              placeholder={"-----BEGIN OPENSSH PRIVATE KEY-----\n…"}
              onChange={(e) => setPasteBody(e.target.value)}
            />
          </Field>
          <p className="text-[11px] leading-relaxed text-[var(--text-faint)]">
            Written to AmbaShell's key directory, readable only by you.
          </p>
          {error && <p className="text-[12px] text-red-400">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button onClick={() => setMode("list")}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Save key
            </Button>
          </div>
        </form>
      </Modal>
    );
  }

  return (
    <Modal title="SSH keys" onClose={onClose} wide>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={() => void addFromFile()} disabled={busy}>
            <FileKey size={13} /> Add from file
          </Button>
          <Button onClick={() => setMode("paste")} disabled={busy}>
            <Plus size={13} /> Paste a key
          </Button>
        </div>

        {message && <p className="text-[12px] text-[var(--accent)]">{message}</p>}
        {error && <p className="text-[12px] text-red-400">{error}</p>}

        {keys.length > 0 ? (
          <ul className="divide-y divide-[var(--line)] rounded-md border border-[var(--line)]">
            {keys.map((key) => (
              <li key={key.id} className="flex items-center gap-3 px-3 py-2">
                <KeyRound size={14} className="shrink-0 text-[var(--accent)]" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[12.5px]">{key.label}</span>
                    {key.keyType && (
                      <span className="shrink-0 rounded border border-[var(--line)] px-1 text-[10px] text-[var(--text-faint)]">
                        {key.keyType}
                      </span>
                    )}
                    {key.managed && (
                      <span className="shrink-0 text-[10px] text-[var(--text-faint)]">managed</span>
                    )}
                  </div>
                  <div className="truncate font-mono text-[10.5px] text-[var(--text-faint)]">
                    {key.fingerprint || key.path}
                  </div>
                </div>
                {key.encrypted ? (
                  stored[key.id] ? (
                    <span className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--accent)]">
                      <Check size={12} /> passphrase saved
                    </span>
                  ) : (
                    <Button onClick={() => setPassphraseFor(key)} disabled={busy}>
                      Add passphrase
                    </Button>
                  )
                ) : (
                  <span className="shrink-0 text-[11px] text-[var(--text-faint)]">no passphrase</span>
                )}
                <Button
                  variant="danger"
                  title={`Remove ${key.label}`}
                  onClick={() => void remove(key)}
                  disabled={busy}
                  className="px-1 py-1"
                >
                  <Trash2 size={13} />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-md border border-dashed border-[var(--line)] px-3 py-6 text-center text-[12px] text-[var(--text-faint)]">
            No keys saved yet. Add one from a file, or paste it.
          </p>
        )}

        {found.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-[11px] uppercase tracking-wide text-[var(--text-faint)]">
              Found in ~/.ssh
            </h3>
            <ul className="divide-y divide-[var(--line)] rounded-md border border-[var(--line)]">
              {found.map((key) => (
                <li key={key.path} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] text-[var(--text-dim)]">{key.label}</div>
                    <div className="truncate font-mono text-[10.5px] text-[var(--text-faint)]">
                      {key.fingerprint}
                    </div>
                  </div>
                  {key.encrypted && (
                    <span className="shrink-0 text-[10px] text-[var(--text-faint)]">encrypted</span>
                  )}
                  <Button onClick={() => void adopt(key)} disabled={busy}>
                    Add
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="text-[11px] leading-relaxed text-[var(--text-faint)]">
          Removing a key you added from a file leaves the file untouched; a pasted key is deleted
          along with its entry. Passphrases live in your OS keychain, never in AmbaShell's database.
        </p>
      </div>
    </Modal>
  );
}
