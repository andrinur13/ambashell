import { useState } from "react";
import { Button, Field, inputClass, Modal } from "./ui";

interface Props {
  title: string;
  /** Called with the secret; it goes straight to the PTY, never to React state storage. */
  onSubmit: (secret: string, remember: boolean) => void;
  onCancel: () => void;
  canRemember: boolean;
}

export default function PasswordPrompt({ title, onSubmit, onCancel, canRemember }: Props) {
  const [value, setValue] = useState("");
  const [remember, setRemember] = useState(false);

  return (
    <Modal title={title} onClose={onCancel}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(value, remember);
        }}
      >
        <p className="text-[11px] leading-relaxed text-[var(--text-faint)]">
          The remote session asked for this. AmbaShell passes it straight to that
          session and never stores it unless you say so below.
        </p>
        <Field label="Password or passphrase">
          <input
            autoFocus
            type="password"
            className={inputClass}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
        {canRemember && (
          <label className="flex items-center gap-2 text-[12px] text-[var(--text-dim)]">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            Save in the OS keychain for this host
          </label>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="primary">
            Send
          </Button>
        </div>
      </form>
    </Modal>
  );
}
