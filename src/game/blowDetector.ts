export interface BlowDetectorConfig {
  calibrationMs: number
  emaAlpha: number
  velocityAlpha: number
  puffMaxDurationMs: number
  deliberateMinDurationMs: number
  velocityMultiplier: number
  minDropVelocity: number
  depthThreshold: number
  recoverDepth: number
  baselineAlpha: number
}

export const DEFAULT_BLOW_CONFIG: BlowDetectorConfig = {
  calibrationMs: 3200,
  emaAlpha: 0.38,
  velocityAlpha: 0.45,
  puffMaxDurationMs: 520,
  deliberateMinDurationMs: 740,
  velocityMultiplier: 1.85,
  minDropVelocity: 1.15,
  depthThreshold: 0.82,
  recoverDepth: 0.4,
  baselineAlpha: 0.012
}

export type BlowPhase =
  | 'calibrating'
  | 'resting'
  | 'candidate'
  | 'puff'
  | 'blowing'
  | 'recovering'

export interface BlowDetectorState {
  phase: BlowPhase
  calibrated: boolean
  tMs: number
  chest: number
  smoothed: number
  baseline: number
  velocity: number
  dropVelocity: number
  depth: number
  blowStrength: number
  restingAmplitude: number
  restingDropVelocity: number
  exhaleSign: 1 | -1
  eventDurationMs: number
  isPuff: boolean
  isDeliberate: boolean
  puffStarted: boolean
  blowStarted: boolean
  blowEnded: boolean
  blowDurationMs: number
  blowEnergy: number
  lastBlowDurationMs: number
  lastBlowSteadiness: number
}

interface Sample {
  tMs: number
  chest: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = clamp(Math.floor((sorted.length - 1) * p), 0, sorted.length - 1)
  return sorted[idx] ?? 0
}

function stddev(values: number[]): number {
  if (values.length < 2) return 0
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length
  const variance =
    values.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / (values.length - 1)
  return Math.sqrt(variance)
}

export class BlowDetector {
  readonly config: BlowDetectorConfig
  private samples: Sample[] = []
  private calibrationChest: number[] = []
  private calibrationDrop: number[] = []
  private smoothed = 0
  private velocity = 0
  private baseline = 0
  private lastT: number | null = null
  private lastSmoothed: number | null = null
  private calibrated = false
  private restingAmplitude = 1
  private restingDropVelocity = 1
  private exhaleSign: 1 | -1 = -1
  private phase: BlowPhase = 'calibrating'
  private eventStartMs: number | null = null
  private blowEnergy = 0
  private blowStrengthSum = 0
  private blowStrengthSq = 0
  private blowStrengthCount = 0
  private lastBlowDurationMs = 0
  private lastBlowSteadiness = 1
  private puffStarted = false
  private blowStarted = false
  private blowEnded = false
  private lastState: BlowDetectorState

  constructor(config: Partial<BlowDetectorConfig> = {}) {
    this.config = { ...DEFAULT_BLOW_CONFIG, ...config }
    this.lastState = this.snapshot(0, 0, 0, 0, 0)
  }

  reset(): void {
    this.samples = []
    this.calibrationChest = []
    this.calibrationDrop = []
    this.smoothed = 0
    this.velocity = 0
    this.baseline = 0
    this.lastT = null
    this.lastSmoothed = null
    this.calibrated = false
    this.restingAmplitude = 1
    this.restingDropVelocity = 1
    this.exhaleSign = -1
    this.phase = 'calibrating'
    this.eventStartMs = null
    this.blowEnergy = 0
    this.blowStrengthSum = 0
    this.blowStrengthSq = 0
    this.blowStrengthCount = 0
    this.lastBlowDurationMs = 0
    this.lastBlowSteadiness = 1
    this.puffStarted = false
    this.blowStarted = false
    this.blowEnded = false
    this.lastState = this.snapshot(0, 0, 0, 0, 0)
  }

  /** Skip live calibration and use a known resting envelope (sample replay). */
  primeCalibration(options: {
    baseline: number
    restingAmplitude: number
    restingDropVelocity: number
    exhaleSign?: 1 | -1
  }): void {
    this.calibrated = true
    this.baseline = options.baseline
    this.smoothed = options.baseline
    this.restingAmplitude = Math.max(options.restingAmplitude, 0.05)
    this.restingDropVelocity = Math.max(options.restingDropVelocity, 0.2)
    this.exhaleSign = options.exhaleSign ?? -1
    this.phase = 'resting'
  }

  update(tMs: number, chest: number): BlowDetectorState {
    this.puffStarted = false
    this.blowStarted = false
    this.blowEnded = false

    if (this.lastT === null) {
      this.smoothed = chest
      if (!this.calibrated) this.baseline = chest
      this.lastT = tMs
      this.lastSmoothed = chest
      this.calibrationChest.push(chest)
      this.samples.push({ tMs, chest })
      this.lastState = this.snapshot(tMs, chest, 0, 0, 0)
      return this.lastState
    }

    const dtMs = Math.max(1, tMs - this.lastT)
    const dt = dtMs / 1000
    this.smoothed = this.smoothed + this.config.emaAlpha * (chest - this.smoothed)
    const instantVelocity = (this.smoothed - (this.lastSmoothed ?? this.smoothed)) / dt
    this.velocity = this.velocity + this.config.velocityAlpha * (instantVelocity - this.velocity)
    this.lastT = tMs
    this.lastSmoothed = this.smoothed

    // exhaleSign -1 means a falling chest trace is an exhale.
    const dropVelocity = Math.max(0, this.velocity * this.exhaleSign)
    const depth = ((this.baseline - this.smoothed) * -this.exhaleSign) / this.restingAmplitude

    if (!this.calibrated) {
      this.calibrationChest.push(this.smoothed)
      this.calibrationDrop.push(Math.abs(this.velocity))
      const elapsed = tMs - (this.samples[0]?.tMs ?? tMs)
      this.samples.push({ tMs, chest })
      if (elapsed >= this.config.calibrationMs && this.calibrationChest.length >= 12) {
        this.finishCalibration()
      }
      const strength = this.continuousStrength(dropVelocity, Math.max(0, depth))
      this.lastState = this.snapshot(tMs, chest, dropVelocity, Math.max(0, depth), strength)
      return this.lastState
    }

    this.samples.push({ tMs, chest })
    this.advancePhase(tMs, dt, dropVelocity, depth)
    const strength = this.continuousStrength(dropVelocity, Math.max(0, depth))
    if (this.phase === 'blowing') {
      this.blowEnergy += strength * dt
      this.blowStrengthSum += strength
      this.blowStrengthSq += strength * strength
      this.blowStrengthCount += 1
    }
    this.lastState = this.snapshot(tMs, chest, dropVelocity, Math.max(0, depth), strength)
    return this.lastState
  }

  getState(): BlowDetectorState {
    return this.lastState
  }

  private finishCalibration(): void {
    const values = this.calibrationChest
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length
    const min = Math.min(...values)
    const max = Math.max(...values)
    const amplitude = Math.max(max - min, stddev(values) * 2.4, 0.08)
    this.baseline = mean
    this.restingAmplitude = amplitude
    this.restingDropVelocity = Math.max(
      percentile(this.calibrationDrop, 0.92),
      this.config.minDropVelocity * 0.45
    )
    // Resting traces that spend more time below the mean still count as
    // "down = exhale" unless the opposite excursion is clearly larger.
    const below = mean - min
    const above = max - mean
    this.exhaleSign = below >= above * 0.82 ? -1 : 1
    this.calibrated = true
    this.phase = 'resting'
  }

  private dropThreshold(): number {
    return Math.max(
      this.restingDropVelocity * this.config.velocityMultiplier,
      this.config.minDropVelocity
    )
  }

  private continuousStrength(dropVelocity: number, depth: number): number {
    const v = dropVelocity / Math.max(this.dropThreshold(), 0.001)
    const d = depth / Math.max(this.config.depthThreshold, 0.001)
    // Depth carries a held blow after the initial drop velocity fades.
    return clamp(0.35 * v + 0.75 * d, 0, 1.6)
  }

  private advancePhase(tMs: number, dt: number, dropVelocity: number, depth: number): void {
    const fast = dropVelocity >= this.dropThreshold()
    const deep = depth >= this.config.depthThreshold
    const holding = depth >= this.config.depthThreshold * 0.78
    const recovered = depth <= this.config.recoverDepth

    if (this.phase === 'resting' || this.phase === 'puff' || this.phase === 'recovering') {
      this.baseline =
        this.baseline + this.config.baselineAlpha * (this.smoothed - this.baseline)
      // A blow starts with a faster-than-resting drop. Depth confirms it afterwards.
      if (fast && depth >= 0.28) {
        this.phase = 'candidate'
        this.eventStartMs = tMs
      } else if (this.phase !== 'resting' && recovered) {
        this.phase = 'resting'
      }
      return
    }

    const started = this.eventStartMs ?? tMs
    const duration = tMs - started

    if (this.phase === 'candidate') {
      if (holding && duration >= this.config.deliberateMinDurationMs) {
        this.phase = 'blowing'
        this.blowStarted = true
        this.blowEnergy = 0
        this.blowStrengthSum = 0
        this.blowStrengthSq = 0
        this.blowStrengthCount = 0
        return
      }
      if (recovered) {
        if (duration <= this.config.puffMaxDurationMs) {
          this.phase = 'puff'
          this.puffStarted = true
        } else {
          this.phase = 'recovering'
        }
        this.eventStartMs = null
        return
      }
      // Still displaced, but the drop was too shallow to be a blow and the
      // puff window has passed — treat it as ordinary recovery.
      if (!holding && !fast && duration > this.config.puffMaxDurationMs) {
        this.phase = 'recovering'
        this.eventStartMs = null
      }
      void deep
      return
    }

    if (this.phase === 'blowing') {
      const stillBlowing = holding || dropVelocity >= this.dropThreshold() * 0.55
      if (!stillBlowing) {
        this.phase = 'recovering'
        this.blowEnded = true
        this.lastBlowDurationMs = duration
        this.lastBlowSteadiness = this.computeSteadiness()
        this.eventStartMs = null
      }
      void dt
    }
  }

  private computeSteadiness(): number {
    if (this.blowStrengthCount < 2) return 1
    const mean = this.blowStrengthSum / this.blowStrengthCount
    const variance = Math.max(0, this.blowStrengthSq / this.blowStrengthCount - mean * mean)
    return clamp(1 - Math.sqrt(variance), 0, 1)
  }

  private snapshot(
    tMs: number,
    chest: number,
    dropVelocity: number,
    depth: number,
    blowStrength: number
  ): BlowDetectorState {
    const eventDurationMs =
      this.eventStartMs === null ? 0 : Math.max(0, tMs - this.eventStartMs)
    return {
      phase: this.phase,
      calibrated: this.calibrated,
      tMs,
      chest,
      smoothed: this.smoothed,
      baseline: this.baseline,
      velocity: this.velocity,
      dropVelocity,
      depth,
      blowStrength,
      restingAmplitude: this.restingAmplitude,
      restingDropVelocity: this.restingDropVelocity,
      exhaleSign: this.exhaleSign,
      eventDurationMs,
      isPuff: this.phase === 'puff',
      isDeliberate: this.phase === 'blowing',
      puffStarted: this.puffStarted,
      blowStarted: this.blowStarted,
      blowEnded: this.blowEnded,
      blowDurationMs: this.phase === 'blowing' ? eventDurationMs : this.lastBlowDurationMs,
      blowEnergy: this.blowEnergy,
      lastBlowDurationMs: this.lastBlowDurationMs,
      lastBlowSteadiness: this.lastBlowSteadiness
    }
  }
}
