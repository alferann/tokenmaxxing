import type { PaseoProviderUsageResult } from '@getpaseo/client'
import type { PluginHookEvents } from '@getpaseo/plugin/server'

type TurnEnd = PluginHookEvents['agent.turn.after']

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
// A clock time that passed less than this ago is a reset that already came, not tomorrow's
const JUST_PASSED_MS = 2 * HOUR_MS
// No Claude limit lasts longer than a month: a date further away is one that already passed
const FURTHEST_RESET_MS = 32 * DAY_MS

// Any window of usage, the ones of a model too ("your Opus limit"), but neither a passing rate
// limit nor a spend cap, which no reset lifts soon
const LIMIT_TEXT = /\bhit your\b(?![^·(\n]*\b(?:rate|requests?|spend)\b)[^·(\n]{0,60}\blimit\b/i
// Outside text of any length: the real message is far shorter, and a longer read could freeze us
const MAX_TEXT = 500
const RESET_TEXT =
  /\bresets (?:([a-z]{3})[a-z]* (\d{1,2})(?:,? at|,)? )?(1[0-2]|0?[1-9])(?::([0-5]\d))? ?([ap])m \(([\w+/-]+)\)/i
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** The error text of a turn stopped by a Claude usage limit, or null for any other end. */
export function quota_message({ agent, outcome }: TurnEnd): string | null {
  if (agent.provider !== 'claude' || outcome.kind !== 'failed') return null
  // The code alone also covers a passing 429, the text alone looks like the one of Codex
  const { code } = outcome.error
  const message = outcome.error.message.slice(0, MAX_TEXT)
  return code === 'rate_limit' && LIMIT_TEXT.test(message) ? message : null
}

/** When the exhausted windows of the only Claude account are all back, or null if unsure. */
export function reset_from_usage(usage: PaseoProviderUsageResult, now: number): number | null {
  const accounts = usage.providers.filter(({ providerId }) => providerId === 'claude')
  // With several accounts nothing tells which one serves the session
  if (accounts.length !== 1) return null
  const resets = accounts[0].windows
    // Windows of a single model would hold back a session that does not use it
    .filter(({ id, usedPct }) => ['five_hour', 'weekly'].includes(id) && (usedPct ?? 0) >= 100)
    .map(({ resetsAt }) => Date.parse(resetsAt ?? ''))
    .filter((reset) => reset > now)
  return resets.length > 0 ? Math.max(...resets) : null
}

/** Reads "resets 12:50pm (UTC)" or "resets Oct 14, 3pm (Europe/Paris)", null if it cannot. */
export function reset_from_text(message: string, now: number): number | null {
  const match = RESET_TEXT.exec(message)
  if (!match) return null
  const [, month_name, day, hour_12, minute = '0', half, zone] = match
  const hour = (Number(hour_12) % 12) + (half.toLowerCase() === 'p' ? 12 : 0)
  const month = month_name ? MONTHS.indexOf(month_name.toLowerCase()) : null
  if (month === -1) return null

  let today: Date
  try {
    today = new Date(now + zone_offset(now, zone))
  } catch {
    return null // unknown time zone
  }
  // The text gives neither the year nor, for the 5-hour limit, the day: take the nearest one
  const reset = [-1, 0, 1]
    .map((shift) =>
      month === null
        ? Date.UTC(
            today.getUTCFullYear(),
            today.getUTCMonth(),
            today.getUTCDate() + shift,
            hour,
            Number(minute),
          )
        : Date.UTC(today.getUTCFullYear() + shift, month, Number(day), hour, Number(minute)),
    )
    .map((wall_time) => zoned_time(wall_time, zone))
    .find((time) => time > now - JUST_PASSED_MS)
  // The text rounds the minute down: until it is over, the reset may still be to come
  return reset !== undefined && reset > now - MINUTE_MS && reset < now + FURTHEST_RESET_MS
    ? reset
    : null
}

/** The instant a clock of the zone shows this wall time, itself written as if it were UTC. */
function zoned_time(wall_time: number, zone: string): number {
  // The offset read near a clock change can be the one of the other side: read it again there
  const guess = wall_time - zone_offset(wall_time, zone)
  return wall_time - zone_offset(guess, zone)
}

function zone_offset(time: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(time)
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  const wall_time = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour'),
    read('minute'),
  )
  return wall_time - Math.floor(time / 60_000) * 60_000
}
