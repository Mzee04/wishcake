import type { Point2 } from '../shared/types'

/** MediaPipe / SmartSpectra face-mesh indices used for a landmark smile. */
export const MOUTH_LEFT = 61
export const MOUTH_RIGHT = 291
export const UPPER_LIP = 13
export const LOWER_LIP = 14
export const LEFT_CHEEK = 234
export const RIGHT_CHEEK = 454
export const FOREHEAD = 10
export const CHIN = 152

export interface SmileDetectorConfig {
  holdMs: number
  scoreThreshold: number
  minWidthRatio: number
  minCornerLift: number
  dropoutGraceMs: number
}

export const DEFAULT_SMILE_CONFIG: SmileDetectorConfig = {
  holdMs: 900,
  scoreThreshold: 0.58,
  minWidthRatio: 0.4,
  minCornerLift: 0.012,
  dropoutGraceMs: 140
}

export interface SmileFeatures {
  widthRatio: number
  cornerLift: number
  score: number
  smiling: boolean
}

export interface SmileDetectorState {
  features: SmileFeatures | null
  smiling: boolean
  held: boolean
  holdMs: number
  briefGrin: boolean
  justGranted: boolean
}

function dist(a: Point2, b: Point2): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return Math.hypot(dx, dy)
}

function landmark(points: Point2[], index: number): Point2 | null {
  return points[index] ?? null
}

export function measureSmile(landmarks: Point2[] | null): SmileFeatures | null {
  if (!landmarks || landmarks.length < 292) return null
  const left = landmark(landmarks, MOUTH_LEFT)
  const right = landmark(landmarks, MOUTH_RIGHT)
  const upper = landmark(landmarks, UPPER_LIP)
  const lower = landmark(landmarks, LOWER_LIP)
  const cheekL = landmark(landmarks, LEFT_CHEEK)
  const cheekR = landmark(landmarks, RIGHT_CHEEK)
  const forehead = landmark(landmarks, FOREHEAD)
  const chin = landmark(landmarks, CHIN)
  if (!left || !right || !upper || !lower || !cheekL || !cheekR) return null

  const faceWidth = Math.max(dist(cheekL, cheekR), 1e-6)
  const faceHeight =
    forehead && chin ? Math.max(dist(forehead, chin), faceWidth * 0.8) : faceWidth * 1.15
  const mouthWidth = dist(left, right)
  const widthRatio = mouthWidth / faceWidth
  const lipCenterY = (upper.y + lower.y) / 2
  // Image y grows downward, so a lifted corner sits above the lip center.
  const leftLift = (lipCenterY - left.y) / faceHeight
  const rightLift = (lipCenterY - right.y) / faceHeight
  const cornerLift = (leftLift + rightLift) / 2

  const widthScore = clamp01((widthRatio - 0.34) / 0.14)
  const liftScore = clamp01((cornerLift - 0.004) / 0.028)
  const score = 0.48 * widthScore + 0.52 * liftScore
  const smiling = score >= 0.58 && widthRatio >= 0.4 && cornerLift >= 0.012
  return { widthRatio, cornerLift, score, smiling }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

export class SmileDetector {
  readonly config: SmileDetectorConfig
  private smileStartMs: number | null = null
  private lastSmileMs: number | null = null
  private held = false
  private briefGrin = false
  private justGranted = false
  private lastFeatures: SmileFeatures | null = null

  constructor(config: Partial<SmileDetectorConfig> = {}) {
    this.config = { ...DEFAULT_SMILE_CONFIG, ...config }
  }

  reset(): void {
    this.smileStartMs = null
    this.lastSmileMs = null
    this.held = false
    this.briefGrin = false
    this.justGranted = false
    this.lastFeatures = null
  }

  update(tMs: number, landmarks: Point2[] | null): SmileDetectorState {
    this.justGranted = false
    this.briefGrin = false
    const features = measureSmile(landmarks)
    this.lastFeatures = features
    const smilingNow = Boolean(features?.smiling)

    if (smilingNow) {
      if (this.smileStartMs === null) this.smileStartMs = tMs
      this.lastSmileMs = tMs
      const holdMs = tMs - this.smileStartMs
      if (!this.held && holdMs >= this.config.holdMs) {
        this.held = true
        this.justGranted = true
      }
      return this.snapshot(true, holdMs)
    }

    if (
      this.smileStartMs !== null &&
      this.lastSmileMs !== null &&
      tMs - this.lastSmileMs <= this.config.dropoutGraceMs
    ) {
      const holdMs = tMs - this.smileStartMs
      return this.snapshot(true, holdMs)
    }

    if (this.smileStartMs !== null && this.lastSmileMs !== null) {
      const heldFor = this.lastSmileMs - this.smileStartMs
      if (!this.held && heldFor > 80 && heldFor < this.config.holdMs) {
        this.briefGrin = true
      }
    }
    this.smileStartMs = null
    this.lastSmileMs = null
    return this.snapshot(false, 0)
  }

  getState(): SmileDetectorState {
    return this.snapshot(Boolean(this.lastFeatures?.smiling), this.currentHold(this.lastSmileMs ?? 0))
  }

  private currentHold(tMs: number): number {
    if (this.smileStartMs === null) return 0
    return Math.max(0, tMs - this.smileStartMs)
  }

  private snapshot(smiling: boolean, holdMs: number): SmileDetectorState {
    return {
      features: this.lastFeatures,
      smiling,
      held: this.held,
      holdMs,
      briefGrin: this.briefGrin,
      justGranted: this.justGranted
    }
  }
}
