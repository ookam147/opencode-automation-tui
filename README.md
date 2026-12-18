# OpenCode Automations Center

[简体中文](./README.zh-CN.md) · [npm](https://www.npmjs.com/package/@ookam147/opencode-automation-tui) · [Changelog](./CHANGELOG.md)

A TUI plugin for viewing and managing OpenCode's **native Automations** from inside a session: see when each automation runs, what it does and how its last run went, and pause, resume or delete it.

Requires OpenCode **2.4.6** or later (verified on 2.6.3). OpenCode owns timing, storage and execution; this plugin only reads and manages. It installs no system timers, spawns no processes and registers no competing scheduler tools.

![Automations window](https://raw.githubusercontent.com/ookam147/opencode-automation-tui/main/docs/screenshots/window-en.png)

## Install

```sh
opencode plugin add @ookam147/opencode-automation-tui
```

This installs the plugin from npm and adds it to `plugins` in the global `~/.config/opencode/opencode.json`. Restart OpenCode to load it.

Or add it by hand:

```json
{
  "plugins": ["@ookam147/opencode-automation-tui"]
}
```

Automations are on by default. To turn them off for a directory, set `"automations": false` in its config; its automations are then not listed.

## Quick start

1. **Create automations** by asking the agent, e.g. “Summarize yesterday's commits at 9 on weekdays” or “Remind me to drink water in 30 minutes”. It uses the `automation` tools or the built-in `/automation` command. The plugin has no creation form.
2. **Open the window**: run `/automation_status` in a session, or choose **Show or hide automations** in the command palette (`ctrl+p`). It opens above the message box.
3. **Review and manage**: `↑↓` selects, the right pane shows details; `p` pauses or resumes, `d` deletes, `o` opens the session its prompt goes to (usually the one that created it).
4. **Unsure what a marker means?** Press `h` for help; `h` or `Esc` returns.
5. **Close** with `/automation_status` again or `Esc`; the keyboard returns to the message box.

## List markers

| Marker | Meaning |
|---|---|
| `●` | Active: runs on schedule |
| `‖` | Paused: will not run until resumed |
| `✓` | Done: will not run again |
| (none) | Prompt: sent to a session, wakes an agent |
| `↳` | Subagent: sent to a subagent, wakes an agent |
| `λ` | Code Mode script: wakes an agent only when needed |
| `$` | Shell command: no AI call |
| red `failed` | The last run failed |
| `running` | A run has not finished yet: a scheduled run, or a shell command or script run now (refreshes every 2 seconds until it ends) |

The same explanations are one keypress away (`h`):

![Help](https://raw.githubusercontent.com/ookam147/opencode-automation-tui/main/docs/screenshots/help-en.png)

## Triggers and actions

**Triggers** (the Trigger column):

| Trigger | Example | Shown as |
|---|---|---|
| `at` | once, in 30 minutes | Once Today 15:30 |
| `every` | every 10 minutes | Every 10 minutes |
| `cron` | 9:00 on weekdays | Cron 0 9 * * 1-5 |
| `event` | when an MCP server pushes an event | Event server/event |

**Actions** (the Action line in the details):

| Action | Calls AI | What it does |
|---|---|---|
| Prompt | yes | Sends the prompt into the target session; the agent there handles it and replies in that session |
| Subagent `↳` | yes | Each run opens a new child session for the named subagent (e.g. `explore`, `general`). The result stays in that child session and the original session gets no message; find it in the original session's Subagents panel |
| Code Mode `λ` | when needed | Runs a script without calling AI. It can read data (e.g. with `fetch`); returning `send` wakes an agent, `done` ends the automation, and `state` is kept for the next run |
| Shell `$` | no | Runs one fixed command and records its exit code and output |

A prompt uses the target session's current model. A subagent automation may name a `model` (`providerID/modelID[#variant]`, OpenCode 2.4.6+); without one, the subagent uses its own configured model.

## Details

| Field | Content |
|---|---|
| Next / Time zone / Expires | When it runs next, its time zone, when it stops |
| Runs | Total run count |
| Last | When it last ran and how. For Code Mode, whether that run woke an agent |
| Action | Its kind and content; a subagent reads “Subagent name” |
| Model | The model a subagent automation asks for, when set |
| Sends to | Shown only when a prompt goes to a session other than the one that created it |
| Last output | A shell's exit code and output, a script's logs, or why it paused |
| Saved state | Data a Code Mode script keeps for its next run |
| Timeout | How long one Code Mode or shell run may take before it is recorded as failed; “No limit” when unset (OpenCode 2.6+) |
| Created in | The session and directory it was created in |

OpenCode keeps only the **last** run's result, not a per-run history, so “Runs” counts woken and quiet runs together. To track them, count in a Code Mode script's `state`, e.g. `wakes + 1` whenever it returns `send`.

## Keys

| Key | Action |
|---|---|
| `↑↓` / `j k` | Select |
| `←→` / `Tab` | Status filter (All / Active / Paused / Done) |
| `s` | Current session / all sessions |
| `/` | Search names, prompts, commands, scripts, sessions, directories and last output |
| `r` | Refresh now |
| `p` | Pause / resume |
| `n` | Run now (asks first; active timers only — not paused, done or event watches; the next run time stays put). It runs in the background, so the window stays usable |
| `e` | Edit in place (OpenCode 2.6+, see below) |
| `d` | Delete (asks first; deletes the automation only, not its session or messages). It also stops a run stuck as running |
| `o` | Open the session the prompt goes to; for subagent, code and shell automations, the creating session |
| `c` | Settings |
| `h` | Help (`h` or `Esc` returns) |
| `PgUp` / `PgDn` | Scroll details |
| `Esc` | Close (clears the search first) |

“Current session” includes automations created in it and those whose prompt is sent to it.

## Editing

`e` opens a list of what can change: pick one, enter the new value, and the list comes back until `Esc`. Edits go through OpenCode's `experimental.automation.update` (OpenCode 2.6+; earlier versions show no `e`), which keeps the automation's ID, run count and saved state instead of deleting and recreating it.

| Field | For | Notes |
|---|---|---|
| Name | All | |
| Trigger | Timers | Once / interval / cron, and the time zone (empty uses the configured default) |
| Prompt | Prompt and subagent automations | The target session or subagent stays |
| Shell command | Shell | |
| Script / script args | Code Mode | Args are JSON passed to every run as `input.args`; empty passes none |
| Expires | All | Such as `2027-01-02T09:00` or `in 8 hours`; empty means no expiry |
| Timeout | Code Mode, shell | Such as `10 minutes`; empty means no limit |
| Saved state | Code Mode | JSON; empty resets it to `null` |

A run in progress finishes with the old settings; a paused automation stays paused; a done one runs again after a new trigger or expiry.

OpenCode checks permissions again when a shell command, a script, a shell or Code Mode trigger, or a subagent's prompt changes. With default permissions the edit saves right away; where permissions are set to `ask`, nobody is present here to approve it, so OpenCode refuses. The plugin then offers to hand the change to the agent in the creating session: it sends an `/automation` request there, and the agent makes the change and asks for your approval. For what cannot change here, such as an event watch's trigger or action, a subagent or another kind of action, choose “Ask the agent…” in the list and describe the change.

## Settings

Press `c` in the window, or choose **Automations settings** in the command palette. Pick a setting, then its value; you return to the list until you press `Esc`.

| Setting | Values | Default |
|---|---|---|
| Language | 简体中文 / English | 简体中文 |
| Auto refresh | every 5 / 10 / 30 / 60 seconds, or off (refresh with `r`) | 5 seconds |
| Sort by | Created (oldest first) / Next run (soonest first) / Name | Created |
| Time display | Relative (in 3 minutes) / Clock time (Today 09:05), for the list's “Next” column | Relative |
| Default scope | Current session / All sessions | Current session |
| Default status | All / Active / Paused / Done | All |

Language, refresh, sort and time display apply at once; the default scope and status apply the next time the window opens. Settings live in `~/.local/state/opencode/<channel>/tui/plugin.opencode-scheduler.settings.json` and sync across running TUIs.

## Data and refresh

- Each refresh is one request for every automation; “Current” and “All sessions” are filtered locally.
- Session titles come from OpenCode's own session cache, never an extra request; an uncached session (for example, a deleted one) shows its ID. Deleting a session does not delete its automations.
- While open, the list refreshes silently at the configured interval without overlapping requests, and every 2 seconds while a run is in progress; pause, run now, delete and `r` refresh at once; closing the window cancels requests and timers.
- No in-place editing or per-run history: the native API offers none.

## From source

```sh
npm install
npm run build
```

Building and testing need Bun 1.3.14+. `@opencode/plugin` and OpenTUI are optional peers provided by OpenCode (`@opencode/plugin >=2.4.6 <3`, OpenTUI `>=0.9.4`). Add the checkout's **directory** to `plugins`, keeping existing entries:

```json
{
  "plugins": ["/absolute/path/to/opencode-automation-tui"]
}
```

Development:

```sh
npm run typecheck
npm test
npm run build
npm run check:exports
npm run screenshots   # regenerate the HTML frames behind the README screenshots
```

Entrypoints are `dist/native/server.js` (an empty server part that lets OpenCode discover the plugin) and `dist/native/tui.js`.

## More

- [Changelog](./CHANGELOG.md)
- [Migration notes](./docs/native-migration.md): from 2.x (native schedules) to 3.0 (native Automations)
- [Legacy documentation](./docs/legacy-readme.md): the 1.x system-timer implementation, no longer used

## License

MIT
