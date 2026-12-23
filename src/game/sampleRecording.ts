import type { Point2, SignalFrame } from '../shared/types'
import {
  CHIN,
  FOREHEAD,
  LEFT_CHEEK,
  LOWER_LIP,
  MOUTH_LEFT,
  MOUTH_RIGHT,
  RIGHT_CHEEK,
  UPPER_LIP
} from './smileDetector'

export const SAMPLE_RECORDING_LABEL = 'Sample Recording (Replay)'
export const SAMPLE_HZ = 30
export const SAMPLE_DURATION_MS = 13000

export interface SampleRecording {
  id: string
  label: string
  hz: number
  durationMs: number
  frames: SignalFrame[]
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

function restingChest(tMs: number): number {
  const period = 4000
  return Math.sin((2 * Math.PI * tMs) / period)
}

const EXHALE_HOLD_END_MS = 9900

function chestAt(tMs: number): number {
  const rest = restingChest(tMs)
  // Short puff: 2100–2480 ms, flames dip and recover.
  if (tMs >= 2100 && tMs < 2680) {
    const dip =
      tMs < 2320
        ? lerp(0, 1.35, smoothstep(2100, 2320, tMs))
        : lerp(1.35, 0, smoothstep(2320, 2680, tMs))
    return rest - dip
  }
  // Long deliberate exhale: 4300 ms until EXHALE_HOLD_END_MS. Held long enough
  // that the one recorded breath clears every level, including Ten candles and
  // the One Breath Challenge.
  if (tMs >= 4300 && tMs < EXHALE_HOLD_END_MS + 400) {
    if (tMs < 4780) {
      return lerp(restingChest(4300), -2.35, smoothstep(4300, 4780, tMs))
    }
    if (tMs < EXHALE_HOLD_END_MS) {
      const wobble = 0.04 * Math.sin(tMs / 90)
      return -2.35 + wobble
    }
    return lerp(-2.35, restingChest(EXHALE_HOLD_END_MS + 400), smoothstep(EXHALE_HOLD_END_MS, EXHALE_HOLD_END_MS + 400, tMs))
  }
  return rest
}

function pulseAt(tMs: number): number {
  const bpm = 72
  const phase = ((tMs / 1000) * bpm) / 60
  const beat = phase - Math.floor(phase)
  const systole = Math.exp(-Math.pow((beat - 0.18) / 0.07, 2))
  const dicrotic = 0.28 * Math.exp(-Math.pow((beat - 0.38) / 0.05, 2))
  return systole + dicrotic
}

function blankLandmarks(): Point2[] {
  return Array.from({ length: 478 }, () => ({ x: 0, y: 0 }))
}

function faceLandmarks(smileAmount: number): Point2[] {
  const pts = blankLandmarks()
  const cx = 0.5
  const cy = 0.48
  pts[LEFT_CHEEK] = { x: cx - 0.18, y: cy }
  pts[RIGHT_CHEEK] = { x: cx + 0.18, y: cy }
  pts[FOREHEAD] = { x: cx, y: cy - 0.22 }
  pts[CHIN] = { x: cx, y: cy + 0.24 }
  pts[UPPER_LIP] = { x: cx, y: cy + 0.1 }
  pts[LOWER_LIP] = { x: cx, y: cy + 0.118 }

  const width = lerp(0.118, 0.168, smileAmount)
  const lift = lerp(0.0, 0.018, smileAmount)
  pts[MOUTH_LEFT] = { x: cx - width / 2, y: cy + 0.11 - lift }
  pts[MOUTH_RIGHT] = { x: cx + width / 2, y: cy + 0.11 - lift }
  return pts
}

function smileAmountAt(tMs: number): number {
  // Neutral through the blow, then a held smile after the exhale recovers.
  if (tMs < 10500) return 0
  if (tMs < 10700) return smoothstep(10500, 10700, tMs)
  return 1
}

export function buildJudgeSampleRecording(): SampleRecording {
  const frames: SignalFrame[] = []
  const step = 1000 / SAMPLE_HZ
  for (let tMs = 0; tMs <= SAMPLE_DURATION_MS; tMs += step) {
    frames.push({
      tMs,
      chest: chestAt(tMs),
      pulse: pulseAt(tMs),
      pulseRate: 72,
      landmarks: faceLandmarks(smileAmountAt(tMs))
    })
  }
  return {
    id: 'judge-replay-v1',
    label: SAMPLE_RECORDING_LABEL,
    hz: SAMPLE_HZ,
    durationMs: SAMPLE_DURATION_MS,
    frames
  }
}

export const JUDGE_SAMPLE_RECORDING = buildJudgeSampleRecording()
