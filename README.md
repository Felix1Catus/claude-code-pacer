# Limit Pacer

Make your Claude Code usage limits last until they refill.

Limit Pacer watches your **5-hour** and **weekly** allowances while you work. It shows where you stand in every session, warns you before you run out, and can hold new prompts when you're going too fast. A companion Windows dashboard breaks your usage down by project, session, model and day.

![Limit Pacer dashboard](docs/screenshots/overview.png)

## What it does

**In every Claude Code session (the plugin)**

- **Status row above the prompt.** One line, always visible:
  ```
  5h 18% · on track · refills 6:20 PM   Week 42% · today 3.1 of 8.3%   /pacer for details
  ```
  Green when you're on pace, yellow when you're getting close, red when you're over.
- **Even-pace tracking for the 5-hour allowance.** It compares what you've used with where an even pace would put you, and tells you how fast you can go and still last until it refills.
- **A daily share of the week.** It takes what's left of your weekly allowance at the start of the day and splits it evenly over the days until it refills. Staying inside it each day means the week never runs out early.
- **Pace guard (on by default).** New prompts are held while you're more than 5 points ahead of even pace on the 5-hour allowance, or once you've used today's share of the week. The message says which limit it's protecting and when you'll be clear. Start a prompt with `!go ` to send it anyway.
- **Alerts** as toasts and desktop notifications: 5-hour allowance at 80% and 95%, or when it will run out before it refills; weekly allowance at 50%, 75% and 90%, and at 80% of today's share.
- **Every limit Claude Code reports.** Model-specific caps, such as a separate weekly limit for one model, get their own bar, daily share and guard check automatically.
- **A detail pane** (`/pacer`) with bars, refill times, today's share and token totals by day, project and model family.

**In the Windows dashboard (optional)**

- A 5-hour ring and a weekly meter, both with plain-language explanations.
- Today's share of the week, the time you're clear, and a chart of the current 5-hour window.
- **Where your use went:** pick everything, one project or one session, for this 5-hour window, today, 7 days or 30 days. See replies, active time, sessions and tokens, plus replies by hour or day.
- **Projects named the way the Claude desktop app lists them**, including desktop Code-tab sessions, sessions in worktrees and helper agents.
- **Models grouped by family** (Fable, Opus, Sonnet, Haiku), with each version listed.
- **30-day limit history** and **extra usage credits** spent, read from the desktop app's own records.
- A tray icon showing the 5-hour ring, a guard switch, and notifications.

| Where your use went | One project, drilled down | Weekly share, credits and history |
| --- | --- | --- |
| ![Usage explorer](docs/screenshots/usage-explorer.png) | ![Project drill-down](docs/screenshots/project-drilldown.png) | ![Weekly share and credits](docs/screenshots/weekly-and-credits.png) |

_Screenshots use the dashboard's built-in sample data._

## Install

### The plugin

In a terminal Claude Code session, type:

```
/plugin install limit-pacer --marketplace Felix1Catus/claude-code-pacer
```

Answer `y` to add the marketplace, then pick a scope (**user** puts it in every session). Start a new session, or type `/reload-plugins` in an open one.

Or, from a shell:

```
claude plugin marketplace add Felix1Catus/claude-code-pacer
claude plugin install limit-pacer@claude-code-pacer --scope user
```

**Requirements:** Claude Code with plugin (mod) support, on a Pro or Max plan. Usage limits are only reported on those plans. Works on Windows, macOS and Linux.

### The Windows dashboard (optional)

The dashboard is a single page, [`app/limit-pacer.html`](app/limit-pacer.html), built to run as an installable app inside the Claude desktop app, which gives it a window, a tray icon, notifications and read access to your local Claude Code logs.

1. Open the Claude desktop app and start a session in a folder that holds this repository.
2. Ask: *"Publish app/limit-pacer.html as an artifact with the desktop capability."*
3. Open the artifact and choose **Install** to add it as a Windows app. Pin it to the taskbar if you like.

Opened in a plain browser, the page shows sample figures, because it can't read local files there.

## Use

| Command | What it does |
| --- | --- |
| `/pacer` | Open the detail pane |
| `/pacer guard on` / `/pacer guard off` | Turn the pace guard on or off (on by default) |
| `/pacer band on` / `/pacer band off` | Show or hide the status row above the prompt |
| `!go <prompt>` | Send one prompt even while the guard is holding |

The dashboard's **Pace guard** switch and its tray menu change the same setting as `/pacer guard`.

## How it works

See [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) for the pacing maths, the guard rules, where the data comes from and the files involved.

In short:

- Limit readings come from Claude Code itself, after each reply.
- Token figures come from Claude Code's own session logs in `~/.claude/projects`.
- The plugin writes a small status file, `~/.claude/limit-pacer/live.json`, that the dashboard reads. The dashboard writes `control.json` beside it to switch the guard.
- **Everything stays on your computer.** Nothing is sent anywhere.

## Privacy

Limit Pacer only reads local files: Claude Code's session logs and, for the dashboard, the Claude desktop app's session list and usage history. It makes no network requests and collects nothing.

## Uninstall

```
claude plugin uninstall limit-pacer@claude-code-pacer
```

Delete `~/.claude/limit-pacer/` to remove its status files. Uninstall the dashboard from the Claude desktop app.

## License

[MIT](LICENSE) © Felix1Catus
