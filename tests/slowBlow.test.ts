import { describe, expect, it } from 'vitest'
import { BlowDetector } from '../src/game/blowDetector'

function slowBlow(blowStart: number, ramp: number, depth: number) {
  const frames: { tMs: number; chest: number }[] = []
  const rest = (t: number) => Math.sin((2 * Math.PI * t) / 4000)
  for (let t = 0; t <= 16000; t += 1000 / 30) {
    let v = rest(t)
    const e1 = blowStart + ramp
    const e2 = e1 + 2500
    if (t >= blowStart && t < e1) v = rest(blowStart) - depth * ((t - blowStart) / ramp)
    else if (t >= e1 && t < e2) v = rest(blowStart) - depth
    else if (t >= e2 && t < e2 + 600) v = rest(blowStart) - depth * (1 - (t - e2) / 600)
    frames.push({ tMs: t, chest: v })
  }
  return frames
}

function countBlows(frames: { tMs: number; chest: number }[]) {
  const d = new BlowDetector()
  let n = 0
  for (const f of frames) if (d.update(f.tMs, f.chest).blowStarted) n += 1
  return n
}

describe('slow steady blows and slow resting breathing', () => {
  it('detects a slow, deep, steady exhale that never reaches the fast-drop speed', () => {
    expect(countBlows(slowBlow(6000, 1200, 3))).toBe(1)
  })

  it('does not treat slow resting breathing (~10 bpm) as a blow', () => {
    for (const off of [0, 1.5, 3.1, 4.7]) {
      const frames = []
      for (let t = 0; t <= 30000; t += 1000 / 30) {
        frames.push({ tMs: t, chest: Math.sin((2 * Math.PI * 10 * (t / 1000)) / 60 + off) })
      }
      expect(countBlows(frames)).toBe(0)
    }
  })
})
