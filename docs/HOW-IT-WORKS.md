# How Limit Pacer works

## The two allowances

Claude Code reports how much of each usage limit you've used, and when it refills:

| Limit | Window | What Limit Pacer does with it |
| --- | --- | --- |
| `five_hour` | 5 hours | Even-pace tracking and the 5-hour guard |
| `seven_day` | 7 days | Daily share and the weekly guard |
| `five_hour_*`, `seven_day_*` | 5 hours / 7 days | The same, labelled with the suffix, for example "Weekly (Opus)" |
| anything else | – | Shown as a percentage only |

A reading arrives after each reply. The plugin also refreshes once a minute so refill times stay current.

## Even pace (5-hour allowance)

```
elapsed%   = time since the window started / 5 hours
even pace  = elapsed%            (where you'd be if you spread it evenly)
per hour   = (100 − used%) / hours left
runs out   = (100 − used%) / (used% per ms so far)
```

- **On track:** at your current speed it lasts until it refills.
- **Too fast:** at your current speed it runs out before it refills. The pane and dashboard say how early.
- **Used up:** 100%.

## Daily share (weekly allowance)

The first reading of each day is saved as that day's starting point.

```
days left   = (refill time − start of today) / 24 h      (at least 1)
today share = (100 − used% at the start of today) / days left
used today  = used% now − used% at the start of today
```

If the weekly allowance refills during the day, the starting point resets to 0.

## The pace guard

On by default. When you submit a prompt, it checks every limit and holds the prompt if any of these is true:

1. A limit is used up. It holds until that limit refills.
2. The 5-hour allowance is more than **5 points** ahead of even pace. It holds until even pace catches up to `used − 5`.
3. A weekly allowance is past **today's share**. It holds until midnight, or the refill if that's sooner.

When more than one applies, the longest wait wins. The message names the limit and the time you'll be clear.

- Start a prompt with `!go ` to send it anyway.
- Slash commands are never held.
- Turn the guard off with `/pacer guard off`, or with the dashboard switch.

## Alerts

Each alert fires once per window:

| Limit | When |
| --- | --- |
| 5-hour | 80%, 95%, and when at least 30% is used and it will run out before it refills |
| Weekly | 50%, 75%, 90%, and when you reach 80% of today's share (once a day) |

## Where the data comes from

| Data | Source |
| --- | --- |
| Limit readings | Claude Code, after each reply |
| Tokens, models, projects, sessions | Session logs, `~/.claude/projects/<folder>/<session>.jsonl`, including helper agents in `<session>/subagents/` |
| Session titles | `custom-title` rows in the logs |
| Desktop project names and titles (dashboard) | The Claude desktop app's session records, matched to logs by session id |
| 30-day limit history and extra usage credits (dashboard) | The Claude desktop app's `plan-usage-history.json` |

Replies are counted once, even when a log repeats a reply, by message id and request id.

**Projects:** a session is grouped under the folder it started in. Sessions in a `.claude/worktrees/<name>` folder count toward the repository that holds the worktree. Sessions started with no folder are grouped as "No folder".

## Files

| File | Written by | Read by | Holds |
| --- | --- | --- | --- |
| `~/.claude/limit-pacer/live.json` | plugin | dashboard | latest limits, guard state and hold, daily starting points, burn history, token totals |
| `~/.claude/limit-pacer/control.json` | dashboard | plugin | `{ "guard": true/false, "at": <time> }` |

The plugin also keeps its own settings (guard on or off, status row shown or hidden, daily starting points) in Claude Code's per-plugin store.

## Repository layout

```
.claude-plugin/
  plugin.json        plugin manifest
  marketplace.json   makes this repository installable with /plugin install
hooks/
  hooks.json         points to the hooks module
  register.tsx       the plugin: pacing, guard, alerts, status row, pane, log scan
types/
  index.d.ts         types for the plugin's saved state
app/
  limit-pacer.html   the Windows dashboard (single file)
docs/
  HOW-IT-WORKS.md    this file
  screenshots/
```

## Developing

```
claude plugin validate .
claude --plugin-dir .
```

`--plugin-dir` loads the plugin from this folder for one session, and saving a file reloads it.
