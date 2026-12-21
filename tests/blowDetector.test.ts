import { describe, expect, it } from 'vitest'
import { BlowDetector } from '../src/game/blowDetector'
import { longExhaleAfterRest, puffAfterRest, restingTrace } from './helpers'

function run(detector: BlowDetector, frames: { tMs: number; chest: number }[]) {
  const states = frames.map((frame) => detector.update(frame.tMs, frame.chest))
  return states
}

describe('BlowDetector', () => {
  it('does not treat normal resting breathing as a deliberate blow', () => {
    const detector = new BlowDetector()
    const states = run(detector, restingTrace(9000))
    const afterCal = states.filter((s) => s.calibrated)
    expect(afterCal.length).toBeGreaterThan(20)
    expect(afterCal.some((s) => s.isDeliberate || s.blowStarted)).toBe(false)
    expect(afterCal.some((s) => s.blowEnded)).toBe(false)
  })

  it('treats a short puff as a puff that recovers, without a deliberate blow', () => {
    const detector = new BlowDetector()
    const states = run(detector, puffAfterRest())
    expect(states.some((s) => s.calibrated)).toBe(true)
    expect(states.some((s) => s.blowStarted || s.isDeliberate)).toBe(false)
    const puffOrCandidate = states.some(
      (s) => s.puffStarted || s.phase === 'puff' || s.phase === 'candidate' || s.blowStrength > 0.7
    )
    expect(puffOrCandidate).toBe(true)
    const last = states[states.length - 1]
    expect(last?.phase === 'resting' || last?.phase === 'recovering' || last?.phase === 'puff').toBe(
      true
    )
  })

  it('detects a long deliberate exhale after calibration', () => {
    const detector = new BlowDetector()
    const states = run(detector, longExhaleAfterRest())
    expect(states.some((s) => s.blowStarted || s.isDeliberate)).toBe(true)
    const blowing = states.filter((s) => s.isDeliberate)
    expect(blowing.length).toBeGreaterThan(8)
    expect(Math.max(...blowing.map((s) => s.blowDurationMs))).toBeGreaterThan(740)
    expect(Math.max(...states.map((s) => s.blowEnergy))).toBeGreaterThan(0.8)
  })

  it('accumulates energy across a sustained blow so candles can go out progressively', () => {
    const detector = new BlowDetector()
    detector.primeCalibration({
      baseline: 0,
      restingAmplitude: 2,
      restingDropVelocity: 1.7,
      exhaleSign: -1
    })
    const energies: number[] = []
    for (let tMs = 0; tMs <= 2800; tMs += 1000 / 30) {
      const chest = tMs < 350 ? -2.3 * (tMs / 350) : -2.3
      const state = detector.update(tMs, chest)
      if (state.isDeliberate) energies.push(state.blowEnergy)
    }
    expect(energies.length).toBeGreaterThan(10)
    expect(energies[energies.length - 1] ?? 0).toBeGreaterThan(energies[0] ?? 0)
    const first = energies.find((e) => e >= 0.46) ?? 0
    const later = energies.find((e) => e >= 0.92) ?? 0
    expect(later).toBeGreaterThan(first)
  })
})
