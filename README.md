# Herdr Workbench

A dark, moss-green [Herdr](https://herdr.dev) layout for working with coding agents (Claude Code, Codex) and plain shells together: agents on the left, the terminal or a live agent view in the middle, git on the right, and a sidebar showing every shell that's running.

```
┌──────────────┬──────────────────────────────────┬────────────────┬──────────────┐
│ Workspace    │ Tabs (follow the agent's title)  │                │              │
├──────────────┼──────────────────────────────────┤  Files         │  Shells      │
│ Spaces       │                                  │  Changes       │  ─ what each │
│              │  Workbench                       │  Source        │    shell is  │
│──────────────│   • Build: terminal panes        │  Control       │    running   │
│ Agents       │   • Live:  Agent Lens view       │  (toggle)      │  ─ last lines│
│              │                                  │                │  (toggle)    │
├──────────────┼──────────────────────────────────┴────────────────┤              │
│ Footer       │ Status bar                                         │              │
└──────────────┴────────────────────────────────────────────────────┴──────────────┘
```

## What's inside

| Path | What it is |
|------|-----------|
| `layouts/my-main.json` | The layout. Based on Herdr's `main` layout (v0.1.18). |
| `mods/my-tabs` | The tab bar. A tab you didn't name shows its agent's live title, and the bar has window buttons. |
| `mods/my-menu` | Right-click menus for panes, tabs and spaces, with git worktree actions. |
| `mods/shell-watch` | Right sidebar listing every shell (not agents): what it's running and the last few lines it printed. Click a card to jump to that pane, or ⤢ to open a live copy in a floating window. It also shows Claude Code background tasks (`bg-tasks.py`). |
| `mods/source-control` | A git panel like VS Code's: branch, pull/push/fetch/stash, commit box, staged and unstaged changes, stashes and commits. |
| `mods/agent-lens` | The "Live" view in the workbench stack: agent sessions, activity, review and git in one place. |
| `themes/midnight-moss.json` | Dark theme: deep green with a brass accent. |
| `themes/terracotta-paper.json` | The matching light theme. |
| `keys.json` | Keybindings (optional). |

## Install

Requires the Herdr desktop app (v0.1.18 or later). Its config folder on Linux is `~/.config/herdr-app`.

```bash
git clone https://github.com/Abhi12028/herdr-workbench.git
cd herdr-workbench
H=~/.config/herdr-app
cp layouts/my-main.json "$H/layouts/"
cp -r mods/* "$H/mods/"
cp themes/*.json "$H/themes/"
# optional, this replaces your keybindings:
# cp keys.json "$H/keys.json"
```

Herdr picks up the changes within a second. Switch to the layout with **Ctrl+Shift+L** and choose `my-main`, then pick the **Midnight Moss** (dark) or **Terracotta Paper** (light) theme in settings (**Ctrl+,**).

## Keys

| Key | Action |
|-----|--------|
| `Ctrl+Shift+J` | Show or hide the Shells sidebar |
| `Ctrl+Shift+B` | Show or hide the left sidebar |
| `Ctrl+Shift+L` | Switch layout |
| `Ctrl+Shift+P` | Command palette (includes the Agent Lens modes) |
| `Alt+H/J/K/L` | Move focus between panes |
| `Alt+Shift+H/J/K/L` | Swap panes |
| `Ctrl+Shift+O` / `Ctrl+Shift+E` | Split the pane right / down |
| `Ctrl+1…9`, `Alt+1…9` | Go to a tab / go to a space |
| `Alt+↑ / Alt+↓` | Previous / next agent |

## Notes

- `shell-watch` polls the terminals every 2 seconds. `bg-tasks.py` reads `/proc`, so the background-task list works on Linux only.
- The mods use Herdr's built-in `tabs`, `menu`, `workspace-chrome`, `agents`, `spaces`, `files` and `changes` mods, which ship with the app.

## License

MIT
