import { describe, expect, it } from 'vitest'
import { BlowDetector, type BlowDetectorConfig } from '../src/game/blowDetector'
import { GameSession } from '../src/game/gameSession'
import { LEVELS } from '../src/game/levels'
import { makeFace } from './helpers'

const DT = 1000 / 30

/**
 * Realistic resting breath, 4 s period: 1.4 s inhale (trace rises), 1.6 s exhale
 * (trace falls), 1.0 s pause at the bottom of the exhale. The pause pulls the
 * calibration mean toward the exhale end, which made the old skew guess pick +1.
 */
function pausedBreath(u: number): number {
  if (u < 0.35) return -1 + 2 * (0.5 - 0.5 * Math.cos((Math.PI * u) / 0.35))
  if (u < 0.75) return 1 - 2 * (0.5 - 0.5 * Math.cos((Math.PI * (u - 0.35)) / 0.4))
  return -1
}

function resting(tMs: number, startPhase: number): number {
  return pausedBreath((tMs / 4000 + startPhase) % 1)
}

interface Run {
  signs: Set<number>
  blows: number
  calibratedAmplitude: number
  maxAmplitude: number
  phases: string[]
}

function run(
  config: Partial<BlowDetectorConfig>,
  chestAt: (tMs: number) => number,
  endMs: number
): Run {
  const d = new BlowDetector(config)
  const out: Run = {
    signs: new Set(),
    blows: 0,
    calibratedAmplitude: 0,
    maxAmplitude: 0,
    phases: []
  }
  let prev = ''
  for (let t = 0; t <= endMs; t += DT) {
    const s = d.update(t, chestAt(t))
    if (s.phase !== prev) {
      out.phases.push(s.phase)
      prev = s.phase
    }
    if (!s.calibrated) continue
    out.signs.add(s.exhaleSign)
    if (out.calibratedAmplitude === 0) out.calibratedAmplitude = s.restingAmplitude
    out.maxAmplitude = Math.max(out.maxAmplitude, s.restingAmplitude)
    if (s.blowStarted) out.blows += 1
  }
  return out
}

/** Resting breathing, then a blow toward `blowTo` from 8 s, held until 11.4 s. */
function breathThenBlow(startPhase: number, polarity: 1 | -1, blowTo = -2.6) {
  return (t: number): number => {
    let v: number
    if (t < 8000) v = resting(t, startPhase)
    else if (t < 8400) {
      const a = resting(8000, startPhase)
      v = a + (blowTo - a) * ((t - 8000) / 400)
    } else if (t < 11400) v = blowTo
    else if (t < 11800) v = blowTo + (resting(t, startPhase) - blowTo) * ((t - 11400) / 400)
    else v = resting(t, startPhase)
    return polarity * v
  }
}

const START_PHASES = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => i / 8)

describe('pinned exhale polarity', () => {
  it('keeps exhaleSign at -1 across slow end-of-exhale-pause start phases', () => {
    for (const phase of START_PHASES) {
      const r = run({}, (t) => resting(t, phase), 12000)
      expect([...r.signs]).toEqual([-1])
    }
  })

  it('detects a real blow in every start phase of paused breathing', () => {
    for (const phase of START_PHASES) {
      const r = run({}, breathThenBlow(phase, 1), 14000)
      expect([...r.signs]).toEqual([-1])
      expect(r.blows).toBeGreaterThanOrEqual(1)
    }
  })

  it('does not let a blow held during calibration flip the pinned sign', () => {
    for (const blowStart of [1200, 1600, 2000]) {
      const heldUp = (t: number): number => {
        if (t < blowStart) return resting(t, 0)
        if (t < blowStart + 300) {
          const a = resting(blowStart, 0)
          return a + (2.6 - a) * ((t - blowStart) / 300)
        }
        return 2.6
      }
      expect([...run({}, heldUp, 9000).signs]).toEqual([-1])
      // With auto-detect restored, the held-blow direction is still honoured.
      expect([...run({ fixedExhaleSign: null }, heldUp, 9000).signs]).toEqual([1])
    }
  })

  it('still auto-detects when fixedExhaleSign is null (and flips on some pause phases)', () => {
    const picked = START_PHASES.map((phase) => [...run({ fixedExhaleSign: null }, (t) => resting(t, phase), 12000).signs])
    expect(picked.some((s) => s.includes(1))).toBe(true)
  })

  it('detects blows on an inverted trace when fixedExhaleSign is 1', () => {
    for (const phase of START_PHASES) {
      // Inverted: exhale moves the trace up, so the blow goes to +2.6.
      const r = run({ fixedExhaleSign: 1 }, breathThenBlow(phase, -1, -2.6), 14000)
      expect([...r.signs]).toEqual([1])
      expect(r.blows).toBeGreaterThanOrEqual(1)
    }
  })
})

describe('failed blow candidates', () => {
  /** Resting breathing for 6 s, a fast drop to `depth` held `holdMs`, then back and resting again. */
  function attempt(depth: number, holdMs: number) {
    return (t: number): number => {
      const t0 = 6000 + DT
      const start = resting(t0, 0)
      if (t < t0) return resting(t, 0)
      if (t < t0 + 250) return start + (depth - start) * ((t - t0) / 250)
      if (t < t0 + 250 + holdMs) return depth
      if (t < t0 + 250 + holdMs + 400) {
        return depth + (start - depth) * ((t - t0 - 250 - holdMs) / 400)
      }
      return resting(t, 0)
    }
  }

  it('does not raise restingAmplitude when a candidate recovers without becoming a blow', () => {
    for (const [depth, holdMs] of [
      [-2.6, 200],
      [-2.6, 500],
      [-1.7, 600],
      [-1.9, 600]
    ] as const) {
      const r = run({}, attempt(depth, holdMs), 12000)
      expect(r.phases).toContain('candidate')
      expect(r.phases).not.toContain('blowing')
      expect(r.blows).toBe(0)
      expect(r.maxAmplitude).toBeCloseTo(r.calibratedAmplitude, 6)
    }
  })

  it('lets a second attempt right after a missed one still register as a blow', () => {
    const first = attempt(-2.6, 500)
    const secondStart = 6000 + DT + 250 + 500 + 400 + 1500
    const trace = (t: number): number => {
      if (t < secondStart) return first(t)
      const a = first(secondStart)
      if (t < secondStart + 300) return a + (-2.6 - a) * ((t - secondStart) / 300)
      return -2.6
    }
    const r = run({}, trace, secondStart + 3000)
    expect(r.blows).toBe(1)
    expect(r.maxAmplitude).toBeCloseTo(r.calibratedAmplitude, 6)
  })
})

describe('One Breath Challenge stays energy-based', () => {
  it('fails when a confirmed blow ends before enough blow energy clears all 10 candles', () => {
    const session = new GameSession()
    session.acceptConsent('live')
    for (let i = 0; i <= 4000; i += DT) {
      session.ingest({ tMs: i, chest: Math.sin((2 * Math.PI * i) / 4000), pulse: 0.2, pulseRate: 72, landmarks: null })
    }
    const smile = makeFace('smile')
    let t = session.snapshot().blow.tMs + 40
    const feed = (chest: number, ms: number, face: 'neutral' | 'smile' = 'neutral') => {
      for (let e = 0; e < ms; e += 33) {
        session.ingest({ tMs: t, chest, pulse: 0.3, pulseRate: 72, landmarks: makeFace(face) })
        t += 33
      }
    }
    const calibrate = () => {
      for (let i = 0; i < 200 && session.snapshot().phase !== 'blowing'; i += 1) {
        session.ingest({
          tMs: t,
          chest: Math.sin((2 * Math.PI * t) / 4000),
          pulse: 0.2,
          pulseRate: 72,
          landmarks: makeFace('neutral')
        })
        t += 33
      }
      expect(session.snapshot().phase).toBe('blowing')
    }
    for (let level = 0; level < 4; level += 1) {
      for (let i = 0; i < 150 && !session.snapshot().candles.every((c) => !c.lit); i += 1) {
        session.ingest({ tMs: t, chest: -2.4, pulse: 0.3, pulseRate: 72, landmarks: makeFace('neutral') })
        t += 33
      }
      expect(session.snapshot().candles.every((c) => !c.lit)).toBe(true)
      for (let i = 0; i < 40 && session.snapshot().phase !== 'wishGranted'; i += 1) {
        session.ingest({ tMs: t, chest: 0, pulse: 0.2, pulseRate: 72, landmarks: smile })
        t += 40
      }
      expect(session.snapshot().phase).toBe('wishGranted')
      session.nextLevel()
      t = 0
      calibrate()
    }
    expect(session.snapshot().levelIndex).toBe(4)
    expect(LEVELS[session.snapshot().levelIndex]?.id).toBe('one-breath')

    // Confirmed deliberate blow, held well past level 1's 180 ms timed cascade,
    // but ended before the energy for 10 candles accumulated.
    let confirmedAt: number | null = null
    let outAtConfirm = 0
    for (let i = 0; i < 45; i += 1) {
      session.ingest({ tMs: t, chest: -2.4, pulse: 0.3, pulseRate: 72, landmarks: makeFace('neutral') })
      t += 33
      const snap = session.snapshot()
      if (confirmedAt === null && snap.blow.isDeliberate) {
        confirmedAt = t
        outAtConfirm = snap.candles.filter((c) => !c.lit).length
      }
    }
    expect(confirmedAt).not.toBeNull()
    const held = session.snapshot()
    const outWhileHeld = held.candles.filter((c) => !c.lit).length
    expect(outWhileHeld).toBeGreaterThanOrEqual(outAtConfirm)
    expect(held.candles.some((c) => c.lit)).toBe(true)
    feed(0.2, 660)
    const end = session.snapshot()
    expect(end.candles.some((c) => c.lit)).toBe(true)
    expect(end.phase).toBe('challengeFailed')
  })
})
