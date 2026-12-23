import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { PaseoProviderUsageResult } from '@getpaseo/client'
import type { PluginHookEvents } from '@getpaseo/plugin/server'

import { quota_message, reset_from_text, reset_from_usage } from './quota.ts'

const NOW = Date.parse('2026-10-14T10:00:00Z')

function turn(message: string, code?: string, provider = 'claude') {
  return {
    agent: { provider },
    turnId: null,
    outcome: { kind: 'failed', error: { message, code } },
  } as PluginHookEvents['agent.turn.after']
}

function usage(...providers: object[]) {
  return { requestId: '', fetchedAt: '', providers } as PaseoProviderUsageResult
}

function account(...windows: [id: string, usedPct: number | null, resetsAt: string | null][]) {
  return {
    providerId: 'claude',
    windows: windows.map(([id, usedPct, resetsAt]) => ({ id, usedPct, resetsAt })),
  }
}

function read(text: string, now = NOW): string | null {
  const reset = reset_from_text(`You've hit your limit · resets ${text} · out of credits`, now)
  return reset === null ? null : new Date(reset).toISOString()
}

test('a quota needs the Claude provider, the rate_limit code and the text of a limit', () => {
  for (const limit of ['5-hour limit', 'weekly limit', 'limit']) {
    const message = `You've hit your ${limit} · resets 3pm (UTC)`
    assert.equal(quota_message(turn(message, 'rate_limit')), message)
    assert.equal(quota_message(turn(message, 'overloaded')), null)
    assert.equal(quota_message(turn(message)), null)
    assert.equal(quota_message(turn(message, 'rate_limit', 'codex')), null)
  }
  assert.equal(quota_message(turn('Too many requests, HTTP 429', 'rate_limit')), null)
  assert.equal(quota_message(turn('API Error: 529 overloaded', 'overloaded')), null)
  const completed = { ...turn(''), outcome: { kind: 'completed' as const } }
  assert.equal(quota_message(completed), null)
})

test('neither a passing rate limit nor a spend cap is a usage limit, even with the same wording', () => {
  for (const limit of ['rate limit', 'requests per minute limit', 'monthly spend limit']) {
    const message = `You've hit your ${limit} · retry later`
    assert.equal(quota_message(turn(message, 'rate_limit')), null, message)
  }
  for (const limit of ['limit', 'session limit', 'weekly limit', 'Opus limit', 'usage limit']) {
    const message = `You've hit your ${limit} · resets 3pm (UTC)`
    assert.equal(quota_message(turn(message, 'rate_limit')), message)
  }
})

test('the details Claude Code adds after the text do not hide a limit, with or without a reset', () => {
  const details =
    '(error type rate_limit, HTTP 429, request id req_test, model sent to the API: claude-test)'
  for (const text of ['limit · resets 3:38pm (UTC)', 'limit']) {
    const message = `You've hit your 5-hour ${text} ${details}`
    assert.equal(quota_message(turn(message, 'rate_limit')), message)
  }
})

test('the text gives a time of today, or of tomorrow once midnight is passed', () => {
  assert.equal(read('12:50pm (UTC)'), '2026-10-14T12:50:00.000Z')
  assert.equal(read('3pm (Europe/Paris)'), '2026-10-14T13:00:00.000Z')
  assert.equal(read('12am (UTC)'), '2026-10-15T00:00:00.000Z')
  assert.equal(read('2am (UTC)', Date.parse('2026-10-14T23:30:00Z')), '2026-10-15T02:00:00.000Z')
  // Already the 15th in Tokyo
  const evening = Date.parse('2026-10-14T16:00:00Z')
  assert.equal(read('4am (Asia/Tokyo)', evening), '2026-10-14T19:00:00.000Z')
})

test('the text can carry a date, across a new year too', () => {
  assert.equal(read('Oct 16, 3pm (UTC)'), '2026-10-16T15:00:00.000Z')
  assert.equal(read('Oct 16 at 3:30pm (Europe/Paris)'), '2026-10-16T13:30:00.000Z')
  const december = Date.parse('2026-12-30T10:00:00Z')
  assert.equal(read('Jan 2, 9am (UTC)', december), '2027-01-02T09:00:00.000Z')
  assert.equal(read('Oct 10, 3pm (UTC)'), null, 'a date already passed is not next year')
})

test('the text follows a change of clock between now and the reset', () => {
  const before_change = Date.parse('2026-10-24T20:00:00Z')
  assert.equal(read('Oct 25, 9am (Europe/Paris)', before_change), '2026-10-25T08:00:00.000Z')
  assert.equal(read('9am (Europe/Paris)', before_change), '2026-10-25T08:00:00.000Z')
})

test('a time that just passed is a reset already come, not the one of tomorrow', () => {
  assert.equal(read('9:30am (UTC)'), null)
  assert.equal(read('9:59am (UTC)'), null)
  assert.equal(read('11:50pm (UTC)', Date.parse('2026-10-14T00:30:00Z')), null)
  assert.equal(read('7am (UTC)'), '2026-10-15T07:00:00.000Z')
})

test('a limit hit in the very minute of its reset waits for the end of that minute', () => {
  const now = Date.parse('2026-10-14T12:50:20Z')
  assert.equal(read('12:50pm (UTC)', now), '2026-10-14T12:50:00.000Z')
})

test('a very long error cannot freeze the plugin', () => {
  const started = performance.now()
  assert.equal(quota_message(turn('hit your '.repeat(100_000), 'rate_limit')), null)
  assert.ok(performance.now() - started < 1000)
})

test('a text without a readable time gives nothing', () => {
  for (const text of ['3pm (Mars/Olympus)', '3pm', '15:00 (UTC)', 'Foo 14, 3pm (UTC)', 'soon']) {
    assert.equal(read(text), null, text)
  }
})

test('the usage gives the latest reset of the exhausted windows', () => {
  const five_hour = '2026-10-14T12:50:00.000Z'
  const weekly = '2026-10-16T15:00:00.000Z'
  const other = { providerId: 'codex', windows: [] }
  const both = account(['five_hour', 100, five_hour], ['weekly', 100, weekly])
  assert.equal(reset_from_usage(usage(other, both), NOW), Date.parse(weekly))
  const first = account(['five_hour', 100, five_hour], ['weekly', 80, weekly])
  assert.equal(reset_from_usage(usage(first), NOW), Date.parse(five_hour))
})

test('the usage gives nothing when it does not explain the limit', () => {
  const reset = '2026-10-16T15:00:00.000Z'
  const exhausted = account(['five_hour', 100, reset])
  assert.equal(reset_from_usage(usage(), NOW), null)
  assert.equal(reset_from_usage(usage(exhausted, exhausted), NOW), null, 'several accounts')
  for (const window of [
    ['weekly_opus', 100, reset],
    ['five_hour', 99, reset],
    ['five_hour', null, reset],
    ['five_hour', 100, null],
    ['five_hour', 100, '2026-10-14T09:59:00.000Z'],
  ] as [string, number | null, string | null][]) {
    assert.equal(reset_from_usage(usage(account(window)), NOW), null, String(window))
  }
})
