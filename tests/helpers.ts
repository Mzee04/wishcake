import type { Point2, SignalFrame } from '../src/shared/types'
import { JUDGE_SAMPLE_RECORDING } from '../src/game/sampleRecording'
import {
  CHIN,
  FOREHEAD,
  LEFT_CHEEK,
  LOWER_LIP,
  MOUTH_LEFT,
  MOUTH_RIGHT,
  RIGHT_CHEEK,
  UPPER_LIP
} from '../src/game/smileDetector'

export function restingTrace(durationMs: number, hz = 30): SignalFrame[] {
  const frames: SignalFrame[] = []
  for (let tMs = 0; tMs <= durationMs; tMs += 1000 / hz) {
    frames.push({
      tMs,
      chest: Math.sin((2 * Math.PI * tMs) / 4000),
      pulse: 0.2,
      pulseRate: 70,
      landmarks: null
    })
  }
  return frames
}

export function concatTraces(...parts: SignalFrame[][]): SignalFrame[] {
  const out: SignalFrame[] = []
  let offset = 0
  for (const part of parts) {
    for (const frame of part) {
      out.push({ ...frame, tMs: frame.tMs + offset })
    }
    const last = part[part.length - 1]
    offset += (last?.tMs ?? 0) + 1000 / 30
  }
  return out
}

export function puffAfterRest(): SignalFrame[] {
  const frames = restingTrace(3600)
  const start = 3700
  for (let tMs = start; tMs <= 4300; tMs += 1000 / 30) {
    const u = (tMs - start) / 600
    const dip = u < 0.4 ? (u / 0.4) * 1.3 : (1 - (u - 0.4) / 0.6) * 1.3
    frames.push({
      tMs,
      chest: Math.sin((2 * Math.PI * tMs) / 4000) - Math.max(0, dip),
      pulse: 0.2,
      pulseRate: 70,
      landmarks: null
    })
  }
  return frames
}

export function longExhaleAfterRest(): SignalFrame[] {
  const frames = restingTrace(3600)
  for (let tMs = 3700; tMs <= 7200; tMs += 1000 / 30) {
    let chest: number
    if (tMs < 4100) {
      const u = (tMs - 3700) / 400
      chest = Math.sin((2 * Math.PI * 3700) / 4000) * (1 - u) + -2.3 * u
    } else if (tMs < 6800) {
      chest = -2.3
    } else {
      const u = (tMs - 6800) / 400
      chest = -2.3 * (1 - u)
    }
    frames.push({
      tMs,
      chest,
      pulse: 0.2,
      pulseRate: 70,
      landmarks: null
    })
  }
  return frames
}

export function makeFace(kind: 'neutral' | 'grin' | 'smile'): Point2[] {
  const pts: Point2[] = Array.from({ length: 478 }, () => ({ x: 0, y: 0 }))
  const cx = 0.5
  const cy = 0.48
  pts[LEFT_CHEEK] = { x: 0.32, y: cy }
  pts[RIGHT_CHEEK] = { x: 0.68, y: cy }
  pts[FOREHEAD] = { x: cx, y: 0.26 }
  pts[CHIN] = { x: cx, y: 0.72 }
  pts[UPPER_LIP] = { x: cx, y: 0.58 }
  pts[LOWER_LIP] = { x: cx, y: 0.598 }
  const smile = kind === 'neutral' ? 0 : 1
  const width = kind === 'neutral' ? 0.118 : 0.168
  const lift = smile * 0.018
  pts[MOUTH_LEFT] = { x: cx - width / 2, y: 0.59 - lift }
  pts[MOUTH_RIGHT] = { x: cx + width / 2, y: 0.59 - lift }
  return pts
}

export function sampleFrames(): SignalFrame[] {
  return JUDGE_SAMPLE_RECORDING.frames
}
