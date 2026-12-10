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

**In the dashboard (optional, opens in Edge or Chrome)**

- A 5-hour ring and a weekly meter, both with plain-language explanations.
- Today's share of the week, the time you're clear, and a chart of the current 5-hour window.
- **Where your use went:** pick everything, one project or one session, for this 5-hour window, today, 7 days or 30 days. See replies, active time, sessions and tokens, plus replies by hour or day.
- **Chat or Claude Code:** how much of your weekly allowance went to Claude Code and how much to chat and other use (an estimate; see [How it works](docs/HOW-IT-WORKS.md#chat-or-claude-code)).
- **Your own project names.** Give several folders one project name (say `PharmacyAI` and `pharma` as "Pharmacy Ai Agent"). The dashboard spots folders that look like the same project and offers to merge them. The plugin's pane uses the same names.
- **Sessions named the way the Claude desktop app lists them**, including desktop Code-tab sessions, sessions in worktrees and helper agents.
- **Models grouped by family** (Fable, Opus, Sonnet, Haiku), with each version listed.
- **30-day limit history** and **extra usage credits** spent, read from the desktop app's own records.
- Installable as an app from Edge or Chrome. Run as a Claude desktop artifact, it also gets a tray icon and notifications.

| Where your use went | One project, drilled down | Weekly share, credits and history |
| --- | --- | --- |
| ![Usage explorer](docs/screenshots/usage-explorer.png) | ![Project drill-down](docs/screenshots/project-drilldown.png) | ![Weekly share and credits](docs/screenshots/weekly-and-credits.png) |

![Chat or Claude Code, and your project names](docs/screenshots/chat-code-and-projects.png)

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

### The dashboard (optional)

1. Open **https://felix1catus.github.io/claude-code-pacer/** in **Microsoft Edge** or **Google Chrome**, or type `/pacer dashboard` in Claude Code.
2. Click **Pick your .claude folder** and choose the `.claude` folder in your user folder (`C:\Users\<you>\.claude` on Windows, `~/.claude` on a Mac or Linux; on a Mac press <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd> in the picker to show hidden folders).
3. Optional: choose **Install** in the browser's address bar (or **⋯ → Apps → Install**) to get it as a desktop app you can pin.

The browser reads the folder on your computer. Nothing is uploaded. It remembers the folder, so next time it opens straight to your figures (at most one **Reconnect** click).

Live limits, the guard switch, desktop session names and the 30-day history come from the plugin, so keep it installed and a Claude Code session open. Firefox and Safari can't open local folders, so they show sample figures.

<details><summary>Run it as a Claude desktop app instead</summary>

Inside the Claude desktop app, ask Claude to publish `app/limit-pacer.html` as an artifact with the desktop capability, then choose **Install**. That version also gets a tray icon and notifications, and reads the desktop app's data directly.
</details>

## Use

| Command | What it does |
| --- | --- |
| `/pacer` | Open the detail pane |
| `/pacer dashboard` | Open the dashboard in your browser |
| `/pacer guard on` / `/pacer guard off` | Turn the pace guard on or off (on by default) |
| `/pacer band on` / `/pacer band off` | Show or hide the status row above the prompt |
| `!go <prompt>` | Send one prompt even while the guard is holding |

The dashboard's **Pace guard** switch and its tray menu change the same setting as `/pacer guard`.

## How it works

See [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) for the pacing maths, the guard rules, where the data comes from and the files involved.

In short:

- Limit readings come from Claude Code itself, after each reply.
- Token figures come from Claude Code's own session logs in `~/.claude/projects`.
- The plugin writes a small status file, `~/.claude/limit-pacer/live.json`, that the dashboard reads, plus copies of the Claude desktop app's session names and usage readings. The dashboard writes `control.json` (guard switch) and `projects.json` (your project names) beside it.
- **Everything stays on your computer.** Nothing is sent anywhere.

## Privacy

Limit Pacer only reads local files: Claude Code's session logs and the Claude desktop app's session list and usage history. The dashboard page is static; opened from GitHub Pages it reads the folder you pick inside your browser and sends nothing anywhere. It collects nothing.

## Uninstall

```
claude plugin uninstall limit-pacer@claude-code-pacer
```

Delete `~/.claude/limit-pacer/` to remove its status files. Uninstall the dashboard from the Claude desktop app.

## License

[MIT](LICENSE) © Felix1Catus
