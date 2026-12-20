export type AuthMethod = "agent" | "key" | "password";

export interface Host {
  id: string;
  name: string;
  hostname: string;
  username: string;
  port: number;
  groupId: string | null;
  favorite: boolean;
  authMethod: AuthMethod;
  keyPath: string | null;
  /** A key from the key store; takes precedence over keyPath. */
  keyId: string | null;
  jumpHost: string | null;
  lastConnected: number | null;
  createdAt: number;
}

export interface SshKey {
  id: string;
  label: string;
  path: string;
  fingerprint: string;
  keyType: string;
  encrypted: boolean;
  /** True when AmbaShell wrote the file and owns its lifetime. */
  managed: boolean;
  createdAt: number;
}

export interface KeyInfo {
  fingerprint: string;
  keyType: string;
  encrypted: boolean;
}

export interface Group {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: number;
}

export interface ParsedHost {
  name: string;
  hostname: string;
  username: string;
  port: number;
  keyPath: string | null;
  jumpHost: string | null;
}

export interface EnvInfo {
  sshVersion: string;
  hasAgent: boolean;
  platform: string;
}

export type SessionStatus = "connecting" | "connected" | "disconnected" | "error";

export interface SshParams {
  hostname: string;
  username: string;
  port: number;
  keyPath: string | null;
  jumpHost: string | null;
  authMethod: AuthMethod;
}

export interface Pane {
  id: string;
  /** Session id used by the Rust backend. */
  sessionId: string;
  title: string;
  hostId: string | null;
  status: SessionStatus;
  kind: "ssh" | "local";
  /** Present when kind is "ssh"; drives reconnect without re-reading the host. */
  sshParams?: SshParams;
  /** The saved key this session authenticates with, if any. */
  keyId?: string | null;
}

export interface Tab {
  id: string;
  panes: Pane[];
  activePaneId: string;
  split: "row" | "col";
}

export interface Settings {
  theme: "dark" | "light" | "system";
  fontFamily: string;
  fontSize: number;
  scrollback: number;
  colorScheme: string;
  cursorBlink: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "dark",
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: 13,
  scrollback: 5000,
  colorScheme: "graphite",
  cursorBlink: true,
};
