/** Typed wrappers over the Tauri command surface. One place, no stringly-typed calls. */
import { invoke } from "@tauri-apps/api/core";
import type { EnvInfo, Group, Host, KeyInfo, ParsedHost, SshKey, SshParams } from "./types";

export const api = {
  envInfo: () => invoke<EnvInfo>("env_info"),

  openSsh: (
    id: string,
    params: SshParams,
    cols: number,
    rows: number,
    hostId: string | null,
    keyId: string | null,
  ) => invoke<void>("open_ssh", { req: { id, params, cols, rows, hostId, keyId } }),
  openLocal: (id: string, cols: number, rows: number) =>
    invoke<void>("open_local", { id, cols, rows }),
  write: (id: string, data: string) => invoke<void>("write_session", { id, data }),
  resize: (id: string, cols: number, rows: number) =>
    invoke<void>("resize_session", { id, cols, rows }),
  close: (id: string) => invoke<void>("close_session", { id }),
  alive: (id: string) => invoke<boolean>("session_alive", { id }),

  listHosts: () => invoke<Host[]>("list_hosts"),
  saveHost: (host: Host) => invoke<void>("save_host", { host }),
  deleteHost: (id: string) => invoke<void>("delete_host", { id }),
  touchHost: (id: string) => invoke<void>("touch_host", { id }),

  listGroups: () => invoke<Group[]>("list_groups"),
  saveGroup: (group: Group) => invoke<void>("save_group", { group }),
  deleteGroup: (id: string) => invoke<void>("delete_group", { id }),

  setCredential: (hostId: string, secret: string) =>
    invoke<void>("set_credential", { hostId, secret }),
  hasCredential: (hostId: string) => invoke<boolean>("has_credential", { hostId }),
  deleteCredential: (hostId: string) => invoke<void>("delete_credential", { hostId }),

  listKeys: () => invoke<SshKey[]>("list_keys"),
  inspectKey: (path: string) => invoke<KeyInfo>("inspect_key", { path }),
  addKeyFromPath: (label: string, path: string) =>
    invoke<SshKey>("add_key_from_path", { label, path }),
  addKeyFromText: (label: string, pem: string) =>
    invoke<SshKey>("add_key_from_text", { label, pem }),
  renameKey: (id: string, label: string) => invoke<void>("rename_key", { id, label }),
  deleteKey: (id: string) => invoke<void>("delete_key", { id }),
  setKeyPassphrase: (id: string, passphrase: string) =>
    invoke<void>("set_key_passphrase", { id, passphrase }),
  hasKeyPassphrase: (id: string) => invoke<boolean>("has_key_passphrase", { id }),
  deleteKeyPassphrase: (id: string) => invoke<void>("delete_key_passphrase", { id }),
  discoverKeys: () => invoke<SshKey[]>("discover_keys"),

  getSettings: () => invoke<Record<string, unknown>>("get_settings"),
  setSetting: (key: string, value: unknown) => invoke<void>("set_setting", { key, value }),

  parseSshConfig: () => invoke<ParsedHost[]>("parse_ssh_config"),
  importSshConfig: (hosts: ParsedHost[]) => invoke<number>("import_ssh_config", { hosts }),
  exportToFile: (path: string) => invoke<void>("export_to_file", { path }),
  importFromFile: (path: string) => invoke<number>("import_from_file", { path }),
};

export const newId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
