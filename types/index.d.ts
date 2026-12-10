export type Limit = { kind: string; percentUsed: number; resetsAt?: string }
export type BurnPoint = { t: number; pct: number }
export type Burn = { resetsAt: string; points: BurnPoint[] }
export type Tally = { input: number; output: number; cacheRead: number; cacheWrite: number; turns: number }
export type Usage = {
  scannedAt: number
  today: Tally
  week: Tally
  month: Tally
  projects: { name: string; tokens: number }[]
  models: { name: string; tokens: number }[]
  days: { day: string; tokens: number }[]
}
/** Where a weekly limit stood when the day began, per limit kind. */
export type DayStart = { day: string; pct: number; resetsAt: string }

declare module 'claude-code' {
  interface PluginState {
    'limit-pacer': {
      limits: Shaped<Limit[]>
      now: number
      burn: Shaped<Burn | null>
      usage: Shaped<Usage | null>
      alerted: string[]
      guard: boolean
      dayStart: Shaped<Record<string, DayStart>>
      bandHidden: boolean
    }
  }
}
