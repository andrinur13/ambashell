# AmbaShell

**Your servers. Your terminal. Your control.**

A fast, lightweight, open-source SSH client. Local-first, privacy-focused, free.
No accounts, no subscriptions, no telemetry.

Built with Tauri 2, Rust, React and xterm.js. Not Electron.

## Screenshots

Captured on macOS against a real SSH server. The hosts are made up; the
terminal output is genuine.

| Hosts and folders | A session |
| --- | --- |
| ![Host list with folders, favorites and recents](docs/images/hosts.png) | ![An SSH session showing a real login banner and shell output](docs/images/terminal.png) |

| Split panes | Command palette |
| --- | --- |
| ![One tab holding two independent SSH sessions side by side](docs/images/split-panes.png) | ![Quick connect palette listing hosts and commands](docs/images/command-palette.png) |

| SSH keys | Settings |
| --- | --- |
| ![The key store, with keys discovered in ~/.ssh offered for adding](docs/images/ssh-keys.png) | ![Settings: theme, terminal colors, font, scrollback and shortcuts](docs/images/settings.png) |

## Features

**SSH keys**
- A key store: add a key from a file or paste it, and reuse it across hosts
- Keys already in `~/.ssh` are offered for one-click adding
- A passphrase is entered once per key, checked against the key before it is saved, and typed into the session for you
- Fingerprint and key type shown for every key

**Terminal**
- Real interactive SSH sessions over your system's OpenSSH
- Password, private key and SSH agent authentication, with passwords and passphrases optionally saved
- Multiple tabs and split panes, each an independent session
- Terminal resizing, scrollback, full ANSI color and Unicode 11
- Connection status, reconnect, disconnect

**Hosts**
- Create, edit, duplicate, delete saved hosts
- Groups, favorites, recent connections, search
- Quick connect from the command palette
- Import from `~/.ssh/config`
- Jump hosts via OpenSSH `ProxyJump`

**Settings**
- Dark, light and system themes
- Terminal fonts, sizes and color schemes
- Configurable scrollback
- Local data export and import

## Security

- Passwords live in the macOS Keychain / Windows Credential Manager / Linux Secret Service. Never in SQLite, never in a file, never in the frontend.
- A stored password is typed into the session by the Rust backend, only in answer to a prompt the SSH client is waiting on, and only within the first minute of connecting. After that the window closes: the remote side controls the terminal from then on, so output that looks like a prompt no longer qualifies. If no password is stored, AmbaShell does not scan output at all — `ssh` asks in the terminal and you answer there.
- SSH arguments are passed as argv entries. Nothing is interpolated into a shell command line.
- Host key verification follows OpenSSH defaults and your `known_hosts`. AmbaShell never disables it.
- Tauri permissions are restricted to what the app actually uses.
- No external backend, no telemetry, no network calls except your own SSH connections.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Cmd/Ctrl + K` | Command palette / quick connect |
| `Cmd/Ctrl + T` | New terminal tab |
| `Cmd/Ctrl + W` | Close active tab |
| `Cmd/Ctrl + D` | Split terminal |
| `Cmd/Ctrl + Shift + F` | Search hosts |
| `Cmd/Ctrl + ,` | Settings |
| `Cmd/Ctrl + Shift + [` / `]` | Previous / next tab |

Everything else goes to the terminal untouched.

## Requirements

- Node.js 20+
- Rust 1.80+ (stable)
- macOS 11+ with Xcode Command Line Tools, or the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your platform
- `ssh` on your `PATH` (shipped with macOS and most Linux distributions; on Windows install the OpenSSH client)

## Development

```bash
npm install
npm run tauri dev
```

## Build

```bash
npm run tauri build
```

macOS artifacts land in `src-tauri/target/release/bundle/`:
- `macos/AmbaShell.app`
- `dmg/AmbaShell_<version>_<arch>.dmg`

The bundle is unsigned, so macOS refuses to open it on a double-click.
Right-click the app and choose Open, then confirm. Downloads from a release
can be checked against the `SHA256SUMS` files published alongside them.

## Tests

```bash
npm test                       # frontend unit tests
cd src-tauri && cargo test     # Rust unit tests
```

## Where your data lives

| What | Where |
| --- | --- |
| Hosts, groups, settings | `~/Library/Application Support/com.ambashell.app/ambashell.db` |
| Passwords | OS keychain, keyed by host id |
| Key passphrases | OS keychain, keyed by key id |
| Pasted keys | `~/Library/Application Support/com.ambashell.app/keys/`, mode 0600 |
| SSH keys, `known_hosts` | Your existing `~/.ssh`, untouched |

## Roadmap

SFTP file manager · port forwarding · command snippets · workspace layouts ·
serial console · encrypted backups · optional self-hosted sync · auto-updates ·
plugin system.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE).
