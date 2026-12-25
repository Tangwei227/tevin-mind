<div align="center">

<img src="public/favicon.svg" width="72" alt="" />

# Tevin Mind

**Local-first mind mapping with built-in MCP support.**

[简体中文](README.md) · [English](README.en.md)

[Website](https://pages.xiaotangtevin.top/tevin-mind/en/) · [Open the editor](https://pages.xiaotangtevin.top/tevin-mind/app/?lang=en) · [Desktop downloads](https://github.com/Tangwei227/tevin-mind/releases) · [Connect an agent](#connect-an-agent) · [Build from source](#build-from-source)

</div>

Sketch a plan with your keyboard, then switch between the canvas and the outline. Give Codex, Claude Code or Cursor permission to read your selection, organize branches, create tasks and export images from the desktop app.

[![A recording plan in Tevin Mind, from street interviews to podcast release](docs/screenshots/canvas-en.png)](https://pages.xiaotangtevin.top/tevin-mind/app/?lang=en)

## Try a map

[Open the editor](https://pages.xiaotangtevin.top/tevin-mind/app/?lang=en) and choose **New map**, or download [City sound walks](https://pages.xiaotangtevin.top/tevin-mind/sound-walk-en.json) and choose **Import**. No account is required. The browser stores maps locally by default. Export a backup before clearing site data.

Select **Gear check** and press `Tab` to add a child. In the outline, type `[] Pack a spare memory card` to turn the node into a task. Use `[x]` to mark it complete.

![The same map in the outline and canvas](docs/screenshots/outline-en.png)

## Connect an agent

1. In the desktop app, open **Settings → Agents & connections**. The installed app runs MCP locally without Node.js, a terminal or a checkout.
2. Choose **Configure** for Codex, Claude Code or Cursor, review the permissions and confirm. Other MCP clients can use **Copy config**.
3. Open a map and start a new session in your client. Start with a read-only request.

> Look at the selected field trips. List the gear I need for each stop. Leave the map unchanged.

After turning on **Edit maps**, try a follow-up.

> Add the missing items as tasks under Gear check. Skip duplicates and group the changes into one undo step.

The service listens on loopback. Agents have no map access until you grant it. Editing and library-wide access are separate permissions shared by local MCP clients. Clients may send content to their model providers. See the [20 MCP tools and permission guide in Chinese](docs/mcp.md).

## Where maps live

| Environment | Storage and sync |
| --- | --- |
| Public web editor | Browser storage with file import and export. This site has no direct access to the desktop library. |
| Desktop | One JSON Lines file per map, with separate images and attachments. |
| Browser on the same computer | Enable **Web sync** on desktop, choose **Open Web app**, then **Pair and merge**. This local page syncs the entire library, templates, attachments and selected display preferences. Offline edits sync on reconnect. Restore any of the last 50 local snapshots as a copy. |
| Other devices | Choose a [private Git repository](docs/sync.md), [cloud sync](docs/sync-cloud.md) or a [compatible self-hosted service](docs/sync-protocol.md). |

## Keyboard and mouse

Choose Chinese or English in **Settings → General**. Select **Customize shortcuts** on the same page to change bindings. On Windows and Linux, replace `⌘` with `Ctrl`.

| Action | Default |
| --- | --- |
| Add a child / sibling | `Tab` / `Enter` |
| Edit at the end of the text / add a link | `Space` / `⌘ K` |
| Open commands / find in map | `⌘ P` / `⌘ F` |
| Toggle the outline / collapse or expand a branch | `⌘ B` / `⌘ Enter` |
| Select a range in visible outline order / toggle an individual node | `Shift + click` / `⌘ + click` |
| Copy PNG to the clipboard / export | `⌘ Shift C` / `⌘ E` |

Use the arrow to drag a selection box and the hand to pan. Explore six layouts, a monochrome theme, Markdown notes, tasks, tags and presentations. Import XMind, FreeMind, OPML, Markdown or Obsidian Canvas. Export PNG, SVG, PDF and more. See the [feature guide](docs/features.md).

## Build from source

Get installers and manual updates from [GitHub Releases](https://github.com/Tangwei227/tevin-mind/releases). Check the platform, architecture and checksum before installing.

Use Node.js 24, pnpm and Git. Desktop builds also require Rust and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```sh
git clone https://github.com/Tangwei227/tevin-mind.git
cd tevin-mind
pnpm install --frozen-lockfile
pnpm dev
```

| Command | Purpose |
| --- | --- |
| `pnpm tauri dev` | Run the desktop app in development |
| `pnpm tauri build --no-bundle` | Compile a native executable for this platform |
| `pnpm build:pages` | Build the bilingual project site and web editor |
| `pnpm typecheck`, `pnpm test`, `pnpm e2e` | Run type checks, unit tests and browser tests |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Test desktop storage, local services and client configuration |

## Credits

Tevin Mind is a fork of [Mindroot by Farhad](https://github.com/falhad/mindroot), released under the [MIT license](LICENSE). The desktop app name and MCP tool prefix retain Mindroot for compatibility with existing libraries and clients.

[Plugin API](docs/plugins.md) · [Collaboration](docs/collab.md) · [AI assistant](docs/ai.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
