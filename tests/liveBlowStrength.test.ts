import { describe, expect, it } from 'vitest'
import { GameSession } from '../src/game/gameSession'

const DT = 1000 / 30
const rest = (t: number) => Math.sin((2 * Math.PI * t) / 4000)

function liveSession(): GameSession {
  const session = new GameSession()
  session.acceptConsent('live')
  return session
}

function blowTrace(opts: {
  blowStart: number
  ramp: number
  depth: number
  hold: number
  until: number
  jitterAt?: number
  jitterMs?: number
}): { tMs: number; chest: number }[] {
  const frames = []
  const e1 = opts.blowStart + opts.ramp
  const e2 = e1 + opts.hold
  for (let t = 0; t <= opts.until; t += DT) {
    let v = rest(t)
    if (t >= opts.blowStart && t < e1) v = rest(opts.blowStart) - opts.depth * ((t - opts.blowStart) / opts.ramp)
    else if (t >= e1 && t < e2) v = rest(opts.blowStart) - opts.depth
    else if (t >= e2 && t < e2 + 600) v = rest(opts.blowStart) - opts.depth * (1 - (t - e2) / 600)
    if (opts.jitterAt !== undefined && t >= opts.jitterAt && t < opts.jitterAt + (opts.jitterMs ?? 100)) {
      // Brief chest-framing jitter: the trace jumps back toward rest, then returns.
      v = rest(opts.blowStart) - opts.depth * 0.25
    }
    frames.push({ tMs: t, chest: v })
  }
  return frames
}

function play(session: GameSession, frames: { tMs: number; chest: number }[]) {
  let snap = session.snapshot()
  let maxStrength = 0
  let litWhenStrengthFull = 3
  for (const f of frames) {
    snap = session.ingest({ tMs: f.tMs, chest: f.chest, pulse: 0.2, pulseRate: 72, landmarks: null })
    maxStrength = Math.max(maxStrength, snap.blow.blowStrength)
    if (snap.blow.blowStrength >= 1) {
      litWhenStrengthFull = Math.min(litWhenStrengthFull, snap.candles.filter((c) => c.lit).length)
    }
  }
  return { snap, maxStrength, litWhenStrengthFull, lit: snap.candles.filter((c) => c.lit).length }
}

describe('live blow strength versus candles', () => {
  it('puts out all three level-1 candles on a realistic 1.2–2.0 s blow after calibration', () => {
    for (const hold of [800, 1200, 1600]) {
      const session = liveSession()
      const result = play(
        session,
        blowTrace({ blowStart: 6000, ramp: 400, depth: 3, hold, until: 6000 + 400 + hold + 1600 })
      )
      expect(result.maxStrength).toBeGreaterThanOrEqual(1)
      expect(result.lit).toBe(0)
      expect(result.snap.phase === 'smile' || result.snap.phase === 'wishGranted').toBe(true)
    }
  })

  it('puts out level-1 candles when the player blows during calibration and the bar fills', () => {
    const session = liveSession()
    const result = play(
      session,
      blowTrace({ blowStart: 2000, ramp: 400, depth: 3, hold: 2500, until: 7000 })
    )
    expect(result.maxStrength).toBeGreaterThanOrEqual(1)
    expect(result.lit).toBe(0)
  })

  it('still clears level 1 when a sustained blow has a brief signal jitter', () => {
    const session = liveSession()
    const result = play(
      session,
      blowTrace({
        blowStart: 6000,
        ramp: 400,
        depth: 3,
        hold: 1600,
        until: 9800,
        jitterAt: 6550,
        jitterMs: 80
      })
    )
    expect(result.lit).toBe(0)
  })

  it('does not extinguish candles on a quick puff even if blow strength rises', () => {
    const session = liveSession()
    const result = play(
      session,
      blowTrace({ blowStart: 6000, ramp: 180, depth: 2.4, hold: 180, until: 8200 })
    )
    expect(result.lit).toBe(3)
  })

  it('does not extinguish candles from normal resting breathing', () => {
    const session = liveSession()
    const frames = []
    for (let t = 0; t <= 16000; t += DT) frames.push({ tMs: t, chest: rest(t) })
    const result = play(session, frames)
    expect(result.lit).toBe(3)
  })
})
