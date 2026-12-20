import { useState } from "react";
import { Button, Field, inputClass, Modal } from "./ui";

interface Props {
  title: string;
  label: string;
  initial?: string;
  confirmLabel?: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}

/** Asks for a single name. Replaces window.prompt, which a Tauri webview
 *  silently ignores. */
export default function NameDialog({
  title,
  label,
  initial = "",
  confirmLabel = "Create",
  onSubmit,
  onCancel,
}: Props) {
  const [value, setValue] = useState(initial);
  const trimmed = value.trim();

  return (
    <Modal title={title} onClose={onCancel}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (trimmed) onSubmit(trimmed);
        }}
      >
        <Field label={label}>
          <input
            autoFocus
            className={inputClass}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Production"
          />
        </Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!trimmed}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
