import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Burn, DayStart, Limit, Tally, Usage } from '../types'

const PANE = 'limit-pacer'
const TITLE = 'Limit pacer'
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const GUARD_SLACK = 5 // points ahead of an even pace the 5-hour guard allows
const BYPASS = '!go '
const DASHBOARD_URL = 'https://felix1catus.github.io/claude-code-pacer/'

const limits = atom({ plugin: 'limit-pacer', key: 'limits' } as const, [], { shape: 'limits-1' })
const clock = atom({ plugin: 'limit-pacer', key: 'now' } as const, 0)
const burn = atom({ plugin: 'limit-pacer', key: 'burn' } as const, null, { shape: 'burn-1' })
const usageAtom = atom({ plugin: 'limit-pacer', key: 'usage' } as const, null, { shape: 'usage-1' })
const alerted = atom({ plugin: 'limit-pacer', key: 'alerted' } as const, [])
const guard = atom({ plugin: 'limit-pacer', key: 'guard' } as const, true)
const dayStart = atom({ plugin: 'limit-pacer', key: 'dayStart' } as const, {}, { shape: 'day-1' })
const bandHidden = atom({ plugin: 'limit-pacer', key: 'bandHidden' } as const, false)

// ---------- what each limit is ----------
type Window = { label: string; short: string; ms: number; isWeek: boolean }

function suffixOf(kind: string, base: string): string {
  const rest = kind.slice(base.length).replace(/^_+/, '')
  return rest ? rest.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : ''
}

// five_hour and seven_day, plus any model-specific window Claude reports (seven_day_fable and so on).
function windowOf(kind: string): Window | undefined {
  if (kind.startsWith('five_hour')) {
    const s = suffixOf(kind, 'five_hour')
    return { label: s ? `5-hour (${s})` : '5-hour allowance', short: s ? `5h ${s}` : '5h', ms: 5 * HOUR, isWeek: false }
  }
  if (kind.startsWith('seven_day')) {
    const s = suffixOf(kind, 'seven_day')
    return { label: s ? `Weekly (${s})` : 'Weekly allowance', short: s ? `Week ${s}` : 'Week', ms: 7 * DAY, isWeek: true }
  }
  return undefined
}

type Pace = {
  kind: string
  win: Window
  used: number
  elapsedPct: number
  leftMs: number
  resetAt: number
  perHour: number
  runsOutInMs?: number
  status: 'ok' | 'warn' | 'over'
}

function pace(l: Limit, now: number): Pace | undefined {
  const win = windowOf(l.kind)
  if (!win || !l.resetsAt) return undefined
  const resetAt = Date.parse(l.resetsAt)
  const leftMs = Math.min(win.ms, Math.max(0, resetAt - now))
  const elapsedMs = win.ms - leftMs
  const used = l.percentUsed
  const perHour = leftMs > 0 ? Math.max(0, 100 - used) / (leftMs / HOUR) : 0
  const rate = elapsedMs > MIN ? used / elapsedMs : 0
  const runsOutInMs = rate > 0 ? Math.max(0, 100 - used) / rate : undefined
  const status = used >= 100 ? 'over' : runsOutInMs !== undefined && runsOutInMs < leftMs ? 'warn' : 'ok'
  return { kind: l.kind, win, used, elapsedPct: (elapsedMs / win.ms) * 100, leftMs, resetAt, perHour, runsOutInMs, status }
}

// ---------- the weekly daily share ----------
function dayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function startOfDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

type Share = { kind: string; label: string; share: number; usedToday: number; startPct: number; daysLeft: number; resetAt: number }

// What a weekly limit allows today: what was left at the day's start, split over the days until it refills.
function shareOf(p: Pace, starts: Record<string, DayStart>, now: number): Share | undefined {
  if (!p.win.isWeek) return undefined
  const start = starts[p.kind]
  const startPct = start && start.day === dayKey(now) ? start.pct : p.used
  const daysLeft = Math.max(1, (p.resetAt - startOfDay(now)) / DAY)
  const share = Math.max(0, 100 - startPct) / daysLeft
  return { kind: p.kind, label: p.win.label, share, usedToday: Math.max(0, p.used - startPct), startPct, daysLeft, resetAt: p.resetAt }
}

async function noteDayStarts($: EngineInterface, list: Limit[], now: number) {
  const today = dayKey(now)
  await update($, dayStart, starts => {
    const next: Record<string, DayStart> = { ...starts }
    for (const l of list) {
      const w = windowOf(l.kind)
      if (!w?.isWeek || !l.resetsAt) continue
      const cur = next[l.kind]
      const isNewDay = !cur || cur.day !== today
      const didReset = cur && cur.resetsAt !== l.resetsAt
      if (isNewDay || didReset) next[l.kind] = { day: today, pct: didReset ? 0 : l.percentUsed, resetsAt: l.resetsAt }
    }
    return next
  })
  await $.store.set('dayStart', await read($, dayStart))
}

// ---------- the guard ----------
type Hold = { waitMs: number; reason: string }

function holdFor(list: Limit[], starts: Record<string, DayStart>, now: number): Hold | undefined {
  let worst: Hold | undefined
  for (const l of list) {
    const p = pace(l, now)
    if (!p) continue
    let hold: Hold | undefined
    if (p.status === 'over') {
      hold = { waitMs: p.leftMs, reason: `your ${p.win.label.toLowerCase()} is used up; it refills at ${clockText(p.resetAt)}` }
    } else if (!p.win.isWeek && p.used > p.elapsedPct + GUARD_SLACK) {
      const elapsedMs = p.win.ms - p.leftMs
      const waitMs = Math.max(0, ((p.used - GUARD_SLACK) / 100) * p.win.ms - elapsedMs)
      hold = { waitMs, reason: `you're ahead of an even pace on your ${p.win.label.toLowerCase()} (${p.used}% used, ${Math.round(p.elapsedPct)}% would be even)` }
    } else if (p.win.isWeek) {
      const s = shareOf(p, starts, now)
      if (s && s.usedToday > s.share + 0.5 && p.resetAt > now) {
        const midnight = startOfDay(now) + DAY
        hold = { waitMs: Math.min(midnight, p.resetAt) - now, reason: `you've used today's share of your ${p.win.label.toLowerCase()} (${round1(s.usedToday)}% of ${round1(s.share)}%); tomorrow's share starts at midnight` }
      }
    }
    if (hold && hold.waitMs > 0 && (!worst || hold.waitMs > worst.waitMs)) worst = hold
  }
  return worst
}

// ---------- formatting ----------
function round1(n: number): string {
  return (Math.round(n * 10) / 10).toString()
}

function fmt(ms: number): string {
  const m = Math.max(0, Math.round(ms / MIN))
  const d = Math.floor(m / 1440)
  const h = Math.floor((m % 1440) / 60)
  const mm = m % 60
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${mm}m` : `${mm}m`
}

function clockText(ms: number): string {
  const d = new Date(ms)
  const h = d.getHours()
  const time = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
  if (ms - Date.now() > 20 * HOUR) return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${time}`
  return time
}

function num(n: number): string {
  return n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${n}`
}

function bar(pct: number, mark: number, width = 24): string {
  const fill = Math.round((Math.min(100, pct) / 100) * width)
  const at = Math.min(width - 1, Math.round((Math.min(100, mark) / 100) * width))
  return Array.from({ length: width }, (_, i) => (i === at ? '┃' : i < fill ? '█' : '░')).join('')
}

const SPARK = '▁▂▃▄▅▆▇█'
function spark(values: number[], max: number): string {
  return values.map(v => SPARK[Math.min(7, Math.max(0, Math.round((v / (max || 1)) * 7)))]).join('')
}

function statusWord(p: Pace): string {
  return p.status === 'ok' ? 'on track' : p.status === 'warn' ? 'too fast' : 'used up'
}

function statusLine(list: Limit[], starts: Record<string, DayStart>, now: number): string | undefined {
  const parts: string[] = []
  for (const l of list) {
    const p = pace(l, now)
    if (!p) continue
    if (!p.win.isWeek) parts.push(`${p.win.short} ${p.used}% · ${statusWord(p)} · refills ${clockText(p.resetAt)}`)
    else {
      const s = shareOf(p, starts, now)
      parts.push(`${p.win.short} ${p.used}%${s ? ` · today ${round1(s.usedToday)}/${round1(s.share)}%` : ''}`)
    }
  }
  return parts.length ? parts.join('  │  ') : 'Limit pacer · limits show after Claude\'s first reply'
}

// ---------- alerts ----------
async function alertIfNeeded($: EngineInterface, list: Limit[], now: number) {
  const starts = await read($, dayStart)
  const notes: [string, string][] = []
  for (const l of list) {
    const p = pace(l, now)
    if (!p) continue
    const tag = `${l.kind}:${l.resetsAt}`
    if (p.win.isWeek) {
      for (const at of [50, 75, 90]) {
        if (p.used >= at) notes.push([`${tag}:${at}`, `${p.win.label} at ${p.used}%. It refills ${clockText(p.resetAt)}.`])
      }
      const s = shareOf(p, starts, now)
      if (s && s.share > 0 && s.usedToday >= s.share * 0.8) {
        notes.push([`${tag}:${dayKey(now)}:share80`, `You've used ${Math.round((s.usedToday / s.share) * 100)}% of today's share of your ${p.win.label.toLowerCase()} (${round1(s.usedToday)}% of ${round1(s.share)}%).`])
      }
    } else {
      if (p.used >= 95) notes.push([`${tag}:95`, `${p.win.label} at ${p.used}%. It refills at ${clockText(p.resetAt)}.`])
      else if (p.used >= 80) notes.push([`${tag}:80`, `${p.win.label} at ${p.used}%. Keep to ${p.perHour.toFixed(0)}% an hour to last until ${clockText(p.resetAt)}.`])
      if (p.status === 'warn' && p.used >= 30) {
        notes.push([`${tag}:early`, `${p.win.label}: at this speed it runs out in ${fmt(p.runsOutInMs ?? 0)}, ${fmt(p.leftMs - (p.runsOutInMs ?? 0))} before it refills.`])
      }
    }
  }
  const seen = await read($, alerted)
  const fresh = notes.filter(([id]) => !seen.includes(id))
  if (!fresh.length) return
  await update($, alerted, a => [...a, ...fresh.map(([id]) => id)].slice(-200))
  // One message per measurement: the most urgent last-added note.
  const [, text] = fresh[fresh.length - 1] ?? ['', '']
  $.ui.toast(text)
  void $.ui.notify(text, { title: 'Limit pacer' }).catch(() => undefined)
}

// ---------- burn history ----------
async function recordBurn($: EngineInterface, list: Limit[], now: number) {
  const five = list.find(l => l.kind === 'five_hour')
  if (!five?.resetsAt) return
  const resetsAt = five.resetsAt
  await update($, burn, b => {
    const base = b && b.resetsAt === resetsAt ? b : { resetsAt, points: [] }
    const last = base.points[base.points.length - 1]
    if (last && last.pct === five.percentUsed) return base
    return { resetsAt, points: [...base.points, { t: now, pct: five.percentUsed }].slice(-300) }
  })
  const b = await read($, burn)
  if (b) await $.store.set('burn', b)
}

// ---------- the live file the Windows app reads ----------
let cachedHome: string | undefined

async function homeDir($: EngineInterface): Promise<string | undefined> {
  if (cachedHome) return cachedHome
  const { sysname } = await $.session.machine()
  const argv = /windows|mingw|msys|cygwin|nt/i.test(sysname) ? ['cmd', '/c', 'echo %USERPROFILE%'] : ['sh', '-c', 'echo $HOME']
  const out = await $.process.run(argv).catch(() => undefined)
  const home = out?.stdout?.trim()
  cachedHome = home ? home.replace(/\\/g, '/') : undefined
  return cachedHome
}

async function liveDir($: EngineInterface): Promise<string | undefined> {
  const home = await homeDir($)
  return home ? `${home}/.claude/limit-pacer` : undefined
}

async function publishLive($: EngineInterface) {
  const dir = await liveDir($)
  if (!dir) return
  const now = await $.clock.now()
  const list = await read($, limits)
  const starts = await read($, dayStart)
  const hold = holdFor(list, starts, now)
  const body = {
    version: 2,
    updatedAt: now,
    limits: list,
    guard: await read($, guard),
    guardSlack: GUARD_SLACK,
    hold: hold ? { until: now + hold.waitMs, reason: hold.reason } : null,
    dayStart: starts,
    burn: await read($, burn),
    usage: await read($, usageAtom),
  }
  await $.fs.write(`${dir}/live.json`, JSON.stringify(body)).catch(() => undefined)
}

// Picks up a guard switch made in the Windows app.
async function syncControl($: EngineInterface) {
  const dir = await liveDir($)
  if (!dir) return
  const text = await $.fs.read(`${dir}/control.json`).catch(() => undefined)
  if (!text) return
  let ctl: { guard?: unknown; at?: unknown } | undefined
  try {
    ctl = JSON.parse(text)
  } catch {
    return
  }
  const at = typeof ctl?.at === 'number' ? ctl.at : 0
  const seenAt = await $.store.get('controlAt').catch(() => undefined)
  if (typeof ctl?.guard !== 'boolean' || at <= (typeof seenAt === 'number' ? seenAt : 0)) return
  await $.store.set('controlAt', at)
  await $.store.set('guard', ctl.guard)
  await update($, guard, () => ctl?.guard === true)
}

async function refresh($: EngineInterface, list?: Limit[]) {
  const now = await $.clock.now()
  if (list) {
    await update($, limits, () => list)
    await noteDayStarts($, list, now)
    await recordBurn($, list, now)
    await alertIfNeeded($, list, now)
  }
  await update($, clock, () => now)
  await syncControl($)
  $.ui.status(statusLine(list ?? (await read($, limits)), await read($, dayStart), now))
  await publishLive($)
}

// ---------- tokens from Claude Code's own logs (for the pane) ----------
function emptyTally(): Tally {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 }
}

function addTally(t: Tally, u: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }) {
  t.input += u.input_tokens ?? 0
  t.output += u.output_tokens ?? 0
  t.cacheRead += u.cache_read_input_tokens ?? 0
  t.cacheWrite += u.cache_creation_input_tokens ?? 0
  t.turns += 1
}

function tallyTotal(t: Tally): number {
  return t.input + t.output + t.cacheRead + t.cacheWrite
}

function projectName(cwd: string | undefined, folder: string): string {
  const p = (cwd ?? '').replace(/\\/g, '/')
  if (/\/scratch-workspaces\//i.test(p) || /scratch-workspaces/i.test(folder)) return 'No folder'
  // A desktop session in its own worktree belongs to the repository that holds it.
  const wt = p.match(/^(.*?)\/\.claude\/worktrees\/[^/]+/i)
  const name = (wt?.[1] ?? p).split('/').filter(Boolean).pop()
  if (name && /^[a-z]:$/i.test(name)) return `${name.toUpperCase()} drive`
  return name ?? folder
}

// Opus, Sonnet, Haiku, Fable and so on, from a model id.
function familyOf(model: string): string {
  const m = model.match(/claude-([a-z]+)/i)
  return m?.[1] ? m[1].charAt(0).toUpperCase() + m[1].slice(1) : model
}

async function scanUsage($: EngineInterface) {
  const home = await homeDir($)
  if (!home) return
  const root = `${home}/.claude/projects`
  const now = await $.clock.now()
  const startToday = startOfDay(now)
  const since = now - 30 * DAY
  const today = emptyTally()
  const week = emptyTally()
  const month = emptyTally()
  const projects = new Map<string, number>()
  const models = new Map<string, number>()
  const days = new Map<string, number>()
  const seen = new Set<string>()
  // Project names chosen in the dashboard: folder name -> project name.
  let groups: Record<string, string> = {}
  try {
    const saved = JSON.parse((await $.fs.read(`${home}/.claude/limit-pacer/projects.json`).catch(() => '')) || '{}')
    if (saved && typeof saved.groups === 'object' && saved.groups) groups = saved.groups
  } catch {
    groups = {}
  }

  for (const folder of await $.fs.list(root).catch(() => [])) {
    if (folder.kind !== 'dir') continue
    const base = `${root}/${folder.name}`
    const files: { path: string; size: number; mtimeMs: number }[] = []
    for (const entry of await $.fs.list(base).catch(() => [])) {
      if (entry.kind === 'file' && entry.name.endsWith('.jsonl')) files.push({ path: `${base}/${entry.name}`, size: entry.size, mtimeMs: entry.mtimeMs })
      if (entry.kind === 'dir') {
        // A session's helper agents keep their own logs in <session>/subagents.
        for (const agent of await $.fs.list(`${base}/${entry.name}/subagents`).catch(() => [])) {
          if (agent.kind === 'file' && agent.name.endsWith('.jsonl')) files.push({ path: `${base}/${entry.name}/subagents/${agent.name}`, size: agent.size, mtimeMs: agent.mtimeMs })
        }
      }
    }
    for (const file of files) {
      if (file.mtimeMs < since) continue
      let text = ''
      for (let off = 0; off < file.size; off += 4 * 1024 * 1024) {
        text += await $.fs.read(file.path, { offset: off, length: 4 * 1024 * 1024 }).catch(() => '')
      }
      for (const line of text.split('\n')) {
        if (!line.includes('"usage"')) continue
        let row: any
        try {
          row = JSON.parse(line)
        } catch {
          continue
        }
        const msg = row?.message
        const u = msg?.usage
        if (row?.type !== 'assistant' || !u || msg.model === '<synthetic>') continue
        const id = `${msg.id ?? ''}:${row.requestId ?? ''}`
        if (id !== ':' && seen.has(id)) continue
        seen.add(id)
        const t = Date.parse(row.timestamp)
        if (!Number.isFinite(t) || t < since) continue
        const total = (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
        addTally(month, u)
        if (t >= now - 7 * DAY) addTally(week, u)
        if (t >= startToday) addTally(today, u)
        const folderProject = projectName(row.cwd, folder.name)
        const p = groups[folderProject] ?? folderProject
        projects.set(p, (projects.get(p) ?? 0) + total)
        const fam = familyOf(String(msg.model ?? 'unknown'))
        models.set(fam, (models.get(fam) ?? 0) + total)
        const dk = dayKey(t)
        days.set(dk, (days.get(dk) ?? 0) + total)
      }
    }
  }

  const top = (m: Map<string, number>, n: number) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, tokens]) => ({ name, tokens }))
  const dayList: { day: string; tokens: number }[] = []
  for (let i = 13; i >= 0; i--) {
    const dk = dayKey(now - i * DAY)
    dayList.push({ day: dk, tokens: days.get(dk) ?? 0 })
  }
  const result: Usage = { scannedAt: now, today, week, month, projects: top(projects, 6), models: top(models, 6), days: dayList }
  await update($, usageAtom, () => result)
  await publishLive($)
}

// The Claude desktop app keeps its session names and usage readings under AppData, which a browser
// page can't open. Copying the parts the dashboard needs into ~/.claude/limit-pacer lets the
// dashboard run in a browser with just the .claude folder.
async function mirrorDesktop($: EngineInterface) {
  const home = await homeDir($)
  const dir = await liveDir($)
  if (!home || !dir) return
  const base = `${home}/AppData/Local/Claude-Data`
  const profiles = (await $.fs.list(base).catch(() => [])).filter(d => d.kind === 'dir' && d.name.startsWith('claude_'))
  const sessions: Record<string, { title: string; cwd: string; archived: boolean; starred: boolean }> = {}
  let history: string | undefined
  for (const prof of profiles) {
    const root = `${base}/${prof.name}`
    history ??= await $.fs.read(`${root}/plan-usage-history.json`).catch(() => undefined)
    for (const a of await $.fs.list(`${root}/claude-code-sessions`).catch(() => [])) {
      if (a.kind !== 'dir') continue
      for (const b of await $.fs.list(`${root}/claude-code-sessions/${a.name}`).catch(() => [])) {
        if (b.kind !== 'dir') continue
        const folder = `${root}/claude-code-sessions/${a.name}/${b.name}`
        for (const f of await $.fs.list(folder).catch(() => [])) {
          if (f.kind !== 'file' || !f.name.startsWith('local_') || !f.name.endsWith('.json')) continue
          let j: any
          try {
            j = JSON.parse(await $.fs.read(`${folder}/${f.name}`))
          } catch {
            continue
          }
          const rec = { title: typeof j?.title === 'string' ? j.title : '', cwd: String(j?.originCwd || j?.cwd || ''), archived: !!j?.isArchived, starred: !!j?.isStarred }
          for (const id of [j?.cliSessionId, j?.lastAssistantCliSessionId]) if (typeof id === 'string' && id) sessions[id] = rec
        }
      }
    }
  }
  if (!profiles.length) return
  await $.fs.write(`${dir}/desktop-sessions.json`, JSON.stringify({ version: 1, sessions })).catch(() => undefined)
  if (history) await $.fs.write(`${dir}/desktop-usage-history.json`, history).catch(() => undefined)
}

// The latest reading any session saved, for a new session that hasn't had a reply yet.
async function savedLimits($: EngineInterface): Promise<Limit[]> {
  const dir = await liveDir($)
  if (!dir) return []
  try {
    const saved = JSON.parse((await $.fs.read(`${dir}/live.json`).catch(() => '')) || '{}')
    const now = await $.clock.now()
    const list: Limit[] = Array.isArray(saved?.limits) ? saved.limits : []
    return list.filter(l => typeof l?.kind === 'string' && typeof l?.percentUsed === 'number' && (!l.resetsAt || Date.parse(l.resetsAt) > now))
  } catch {
    return []
  }
}

// The side pane opens in every session. One the person closes by hand stays closed in that session.
let isPaneClosedByPerson = false

function openPane($: EngineInterface) {
  if (isPaneClosedByPerson) return
  void $.ui.open({ id: PANE, title: TITLE }).catch(() => undefined)
}

function toLimits(raw: readonly { kind: string; percentUsed: number; resetsAt?: string }[]): Limit[] {
  return raw.map(r => ({ kind: r.kind, percentUsed: r.percentUsed, resetsAt: r.resetsAt }))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'pacer', description: 'Limit pacer: open the pane, or "dashboard", "guard on|off", "band on|off"' })
    const savedGuard = await $.store.get('guard').catch(() => undefined)
    await update($, guard, () => savedGuard !== false)
    const savedBand = await $.store.get('bandHidden').catch(() => undefined)
    await update($, bandHidden, () => savedBand === true)
    const savedBurn = await $.store.get('burn').catch(() => undefined)
    if (savedBurn && typeof savedBurn === 'object' && 'resetsAt' in savedBurn) await update($, burn, b => b ?? (savedBurn as Burn))
    const savedDays = await $.store.get('dayStart').catch(() => undefined)
    if (savedDays && typeof savedDays === 'object') await update($, dayStart, d => ({ ...(savedDays as Record<string, DayStart>), ...d }))
    const usage = await $.session.usage()
    const fresh = toLimits(usage.rateLimits)
    await refresh($, fresh.length ? fresh : await savedLimits($))
    $.clock.every(MIN, () => void refresh($))
    $.clock.every(10 * MIN, () => {
      void scanUsage($).catch(() => undefined)
      void mirrorDesktop($).catch(() => undefined)
    })
    void scanUsage($).catch(() => undefined)
    void mirrorDesktop($).catch(() => undefined)
    openPane($)
    return next(e)
  })

  // A desktop window or phone that joins later gets the pane too.
  on('session.attach', async ($, e, next) => {
    openPane($)
    return next(e)
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') isPaneClosedByPerson = true
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) await refresh($, toLimits(e.rateLimits))
    return next(e)
  })

  on('command.run', { command: 'pacer' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'guard on' || arg === 'guard off') {
      const isOn = arg === 'guard on'
      await update($, guard, () => isOn)
      await $.store.set('guard', isOn)
      await publishLive($)
      return {
        text: isOn
          ? `Pace guard on. New prompts wait while you're more than ${GUARD_SLACK} points ahead on your 5-hour allowance, or past today's share of your weekly allowance. Start a prompt with "${BYPASS.trim()}" to send it anyway.`
          : 'Pace guard off.',
      }
    }
    if (arg === 'band on' || arg === 'band off') {
      const isHidden = arg === 'band off'
      await update($, bandHidden, () => isHidden)
      await $.store.set('bandHidden', isHidden)
      return { text: isHidden ? 'The limit row above the prompt is hidden. /pacer band on brings it back.' : 'The limit row above the prompt is back.' }
    }
    if (arg === 'dashboard') {
      const { sysname } = await $.session.machine()
      const argv = /windows|mingw|msys|cygwin|nt/i.test(sysname)
        ? ['cmd', '/c', 'start', '', DASHBOARD_URL]
        : /darwin/i.test(sysname)
          ? ['open', DASHBOARD_URL]
          : ['xdg-open', DASHBOARD_URL]
      await $.process.run(argv).catch(() => undefined)
      return { text: `Opening the dashboard in your browser: ${DASHBOARD_URL}  (Edge or Chrome; pick your .claude folder once and it shows your own figures).` }
    }
    isPaneClosedByPerson = false
    await $.ui.open({ id: PANE, title: TITLE })
    void scanUsage($).catch(() => undefined)
    return { text: 'Limit pacer opened. /pacer dashboard opens the full dashboard; /pacer guard on|off switches the guard; /pacer band on|off shows or hides the row above the prompt.' }
  })

  on('prompt.submit', async ($, e, next) => {
    if (!(await read($, guard)) || e.text.startsWith('/')) return next(e)
    if (e.text.startsWith(BYPASS)) return next({ ...e, text: e.text.slice(BYPASS.length) })
    const now = await $.clock.now()
    const hold = holdFor(await read($, limits), await read($, dayStart), now)
    if (!hold) return next(e)
    const reason = `Pace guard: ${hold.reason}. Back on track in ${fmt(hold.waitMs)} (${clockText(now + hold.waitMs)}). Start with "${BYPASS.trim()}" to send anyway, or /pacer guard off.`
    $.ui.toast(reason)
    return { drop: reason }
  })

  // One row above the prompt in every session.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, bandHidden))) return next(e)
    const list = await read($, limits)
    const now = (await read($, clock)) || (await $.clock.now())
    const starts = await read($, dayStart)
    const paces = list.map(l => pace(l, now)).filter((p): p is Pace => !!p)
    const { Box, Text } = $.ui.resolve(e)
    if (!paces.length) {
      return (
        <Box>
          <Text dimColor>Limit pacer · limits show after Claude's first reply · /pacer for details</Text>
        </Box>
      )
    }
    const hold = (await read($, guard)) ? holdFor(list, starts, now) : undefined
    return (
      <Box flexWrap="wrap">
        {paces.map(p => {
          const s = shareOf(p, starts, now)
          const color = p.status === 'ok' ? 'green' : p.status === 'warn' ? 'yellow' : 'red'
          const todayColor = s && s.usedToday > s.share ? 'red' : s && s.usedToday > s.share * 0.8 ? 'yellow' : 'green'
          return (
            <Text>
              <Text color={color}>{p.win.short} {p.used}%</Text>
              {s ? (
                <Text color={todayColor}> · today {round1(s.usedToday)} of {round1(s.share)}%</Text>
              ) : (
                <Text dimColor> · {statusWord(p)} · refills {clockText(p.resetAt)}</Text>
              )}
              <Text dimColor>{'   '}</Text>
            </Text>
          )
        })}
        {hold ? <Text color="yellow">guard holding {fmt(hold.waitMs)}</Text> : <Text dimColor>/pacer for details</Text>}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const list = await read($, limits)
    const now = (await read($, clock)) || (await $.clock.now())
    const starts = await read($, dayStart)
    const paces = list.map(l => pace(l, now)).filter((p): p is Pace => !!p)
    const other = list.filter(l => !windowOf(l.kind))
    const u = await read($, usageAtom)
    const maxDay = Math.max(1, ...(u?.days.map(d => d.tokens) ?? [1]))
    const isGuardOn = await read($, guard)
    const hold = isGuardOn ? holdFor(list, starts, now) : undefined

    return (
      <Box flexDirection="column">
        {isGuardOn ? (
          <Text color={hold ? 'yellow' : 'green'}>
            Pace guard on · {hold ? `holding prompts ${fmt(hold.waitMs)}: ${hold.reason}` : 'prompts go through'}
          </Text>
        ) : (
          <Text dimColor>Pace guard off · /pacer guard on to enforce the pace</Text>
        )}
        <Text> </Text>
        {paces.length === 0 && <Text dimColor>No limit reading yet. It shows after Claude's next reply (Pro or Max only).</Text>}
        {paces.map(p => {
          const s = shareOf(p, starts, now)
          return (
            <Box flexDirection="column" marginBottom={1}>
              <Text bold>{p.win.label}</Text>
              <Text color={p.status === 'ok' ? 'green' : p.status === 'warn' ? 'yellow' : 'red'}>
                {bar(p.used, p.elapsedPct)} {p.used}%
              </Text>
              <Text dimColor>
                Even pace by now: {Math.round(p.elapsedPct)}% · refills {clockText(p.resetAt)} (in {fmt(p.leftMs)})
              </Text>
              {s && (
                <Text color={s.usedToday > s.share ? 'red' : s.usedToday > s.share * 0.8 ? 'yellow' : 'green'}>
                  Today: {round1(s.usedToday)}% used of a {round1(s.share)}% daily share ({round1(Math.max(0, s.share - s.usedToday))}% left today)
                </Text>
              )}
              {p.status === 'over' && <Text color="red">Used up. It refills {clockText(p.resetAt)}.</Text>}
              {p.status === 'warn' && !p.win.isWeek && (
                <Text color="yellow">
                  At this speed it runs out in {fmt(p.runsOutInMs ?? 0)}, {fmt(p.leftMs - (p.runsOutInMs ?? 0))} early. Keep to {p.perHour.toFixed(0)}% an hour.
                </Text>
              )}
              {p.status === 'warn' && p.win.isWeek && (
                <Text color="yellow">
                  At this speed the week runs out {fmt(p.leftMs - (p.runsOutInMs ?? 0))} early. Stick to the daily share.
                </Text>
              )}
              {p.status === 'ok' && <Text color="green">On track to last until it refills.</Text>}
            </Box>
          )
        })}
        {other.map(l => (
          <Text>
            {l.kind.replace(/_/g, ' ')}: {l.percentUsed}% used
          </Text>
        ))}
        <Text bold>Tokens</Text>
        {!u && <Text dimColor>Reading Claude Code's logs…</Text>}
        {u && (
          <Box flexDirection="column">
            <Text>
              Today {num(tallyTotal(u.today))} · 7 days {num(tallyTotal(u.week))} · 30 days {num(tallyTotal(u.month))}
            </Text>
            <Text dimColor>Last 14 days  {spark(u.days.map(d => d.tokens), maxDay)}</Text>
            <Box flexDirection="column" marginTop={1}>
              <Text bold>Top projects (30 days)</Text>
              {u.projects.map(p => (
                <Text>
                  {num(p.tokens).padStart(7)}  {p.name}
                </Text>
              ))}
            </Box>
            <Box flexDirection="column" marginTop={1}>
              <Text bold>Models (30 days)</Text>
              {u.models.map(m => (
                <Text>
                  {num(m.tokens).padStart(7)}  {m.name}
                </Text>
              ))}
            </Box>
            <Text dimColor>The Limit Pacer Windows app has the full breakdown by project and session.</Text>
          </Box>
        )}
      </Box>
    )
  })
}
