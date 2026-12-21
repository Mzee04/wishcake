import type { Point2, SignalFrame } from '../shared/types'
import type { SampleRecording } from './sampleRecording'

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function lerpLandmarks(a: Point2[] | null, b: Point2[] | null, t: number): Point2[] | null {
  if (!a || !b || a.length !== b.length) return t < 0.5 ? a : b
  return a.map((pt, i) => {
    const other = b[i] ?? pt
    return { x: lerp(pt.x, other.x, t), y: lerp(pt.y, other.y, t) }
  })
}

export class ReplayEngine {
  readonly recording: SampleRecording

  constructor(recording: SampleRecording) {
    this.recording = recording
  }

  get durationMs(): number {
    return this.recording.durationMs
  }

  frameAt(tMs: number): SignalFrame {
    const frames = this.recording.frames
    if (frames.length === 0) {
      return { tMs, chest: 0, pulse: 0, pulseRate: 0, landmarks: null }
    }
    const clamped = Math.min(this.recording.durationMs, Math.max(0, tMs))
    const first = frames[0] as SignalFrame
    const last = frames[frames.length - 1] as SignalFrame
    if (clamped <= first.tMs) return { ...first, tMs: clamped, landmarks: cloneLandmarks(first.landmarks) }
    if (clamped >= last.tMs) return { ...last, tMs: clamped, landmarks: cloneLandmarks(last.landmarks) }

    let lo = 0
    let hi = frames.length - 1
    while (lo < hi - 1) {
      const mid = Math.floor((lo + hi) / 2)
      const sample = frames[mid] as SignalFrame
      if (sample.tMs <= clamped) lo = mid
      else hi = mid
    }
    const a = frames[lo] as SignalFrame
    const b = frames[hi] as SignalFrame
    const span = Math.max(1e-6, b.tMs - a.tMs)
    const t = (clamped - a.tMs) / span
    return {
      tMs: clamped,
      chest: lerp(a.chest, b.chest, t),
      pulse: lerp(a.pulse, b.pulse, t),
      pulseRate: lerp(a.pulseRate, b.pulseRate, t),
      landmarks: lerpLandmarks(a.landmarks, b.landmarks, t)
    }
  }

  /** Deterministic walk of every recorded sample, independent of wall clock. */
  allFrames(): SignalFrame[] {
    return this.recording.frames.map((frame) => ({
      ...frame,
      landmarks: cloneLandmarks(frame.landmarks)
    }))
  }
}

function cloneLandmarks(landmarks: Point2[] | null): Point2[] | null {
  return landmarks ? landmarks.map((p) => ({ x: p.x, y: p.y })) : null
}
