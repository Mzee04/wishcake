export interface BlowDetectorConfig {
  calibrationMs: number
  emaAlpha: number
  velocityAlpha: number
  puffMaxDurationMs: number
  deliberateMinDurationMs: number
  velocityMultiplier: number
  /**
   * Floor for the blow-start drop-velocity threshold, as a multiple of the
   * calibrated resting-breath amplitude (trace units per second per unit of
   * peak-to-peak resting amplitude). Relative, so a ±0.1 trace and a ±1.0
   * trace behave the same.
   */
  minDropVelocityPerAmplitude: number
  /** Relative safety floor for the resting amplitude, as a fraction of the calibration peak magnitude. */
  amplitudeFloorFraction: number
  /** Absolute safety floor for the resting amplitude (guards a flat/zero trace). */
  amplitudeFloorAbsolute: number
  /**
   * While resting, the resting envelope adapts toward breathing that is a bit
   * faster or deeper than calibration (e.g. ~24 bpm after a 15 bpm calibration).
   */
  restingAdaptAlpha: number
  depthThreshold: number
  recoverDepth: number
  baselineAlpha: number
}

export const DEFAULT_BLOW_CONFIG: BlowDetectorConfig = {
  calibrationMs: 3200,
  emaAlpha: 0.38,
  velocityAlpha: 0.45,
  puffMaxDurationMs: 520,
  deliberateMinDurationMs: 1100,
  velocityMultiplier: 1.85,
  minDropVelocityPerAmplitude: 0.575,
  amplitudeFloorFraction: 0.04,
  amplitudeFloorAbsolute: 1e-4,
  restingAdaptAlpha: 0.6,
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
  /** Steadiness of the blow in progress (or of the last blow once it ended). */
  blowSteadiness: number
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
  private restingPeak = 0
  private restMax = -Infinity
  private restMin = Infinity
  private restPrevSmoothed: number | null = null
  private debug = readDebugFlag()
  private puffStarted = false
  private blowStarted = false
  private blowEnded = false
  private lastState: BlowDetectorState
  private chest = 0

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
    this.restingPeak = 0
    this.resetRestTracking()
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
    this.restingAmplitude = Math.max(options.restingAmplitude, this.config.amplitudeFloorAbsolute)
    this.restingDropVelocity = Math.max(options.restingDropVelocity, 0)
    this.restingPeak = Math.abs(options.baseline) + this.restingAmplitude
    this.exhaleSign = options.exhaleSign ?? -1
    this.phase = 'resting'
    this.resetRestTracking()
  }

  /** Turn the debug readout on or off (also enabled by WISHCAKE_DEBUG=1 or ?debug=1). */
  setDebug(enabled: boolean): void {
    this.debug = enabled
  }

  private resetRestTracking(): void {
    this.restMax = -Infinity
    this.restMin = Infinity
    this.restPrevSmoothed = null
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
    this.chest = chest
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
    this.restingPeak = Math.max(Math.abs(min), Math.abs(max))
    const amplitude = Math.max(
      max - min,
      stddev(values) * 2.4,
      this.restingPeak * this.config.amplitudeFloorFraction,
      this.config.amplitudeFloorAbsolute
    )
    this.baseline = mean
    this.restingAmplitude = amplitude
    this.restingDropVelocity = percentile(this.calibrationDrop, 0.92)
    // Resting traces that spend more time below the mean still count as
    // "down = exhale" unless the opposite excursion is clearly larger.
    const below = mean - min
    const above = max - mean
    this.exhaleSign = below >= above * 0.82 ? -1 : 1
    this.calibrated = true
    this.phase = 'resting'
    this.resetRestTracking()
    if (this.debug) {
      console.info(
        '[wishcake debug] calibration',
        JSON.stringify({
          baseline: round4(this.baseline),
          restingAmplitude: round4(this.restingAmplitude),
          restingPeakToPeak: round4(max - min),
          restingDropVelocity: round4(this.restingDropVelocity),
          dropThreshold: round4(this.dropThreshold()),
          exhaleSign: this.exhaleSign,
          samples: values.length
        })
      )
    }
  }

  private dropThreshold(): number {
    return Math.max(
      this.restingDropVelocity * this.config.velocityMultiplier,
      this.restingAmplitude * this.config.minDropVelocityPerAmplitude
    )
  }

  /**
   * Track one resting half-cycle. When the trace turns back up from an exhale,
   * fold that breath's swing and peak exhale speed into the resting envelope.
   */
  private trackRestingBreath(): void {
    const prev = this.restPrevSmoothed
    this.restPrevSmoothed = this.smoothed
    const rising = prev !== null && (this.smoothed - prev) * this.exhaleSign < 0
    if (rising) this.finishRestingBreath()
  }

  /**
   * A breath that did not become a deliberate blow counts as resting breathing.
   * If it swung deeper or moved faster than the current resting envelope, grow
   * the envelope toward it, so faster/deeper normal breathing does not keep
   * looking like a blow. The envelope never shrinks below calibration.
   */
  private finishRestingBreath(): void {
    const swing = this.restMax - this.restMin
    this.restMax = -Infinity
    this.restMin = Infinity
    if (!(swing > 0) || swing < this.restingAmplitude * 0.3) return
    const a = this.config.restingAdaptAlpha
    if (swing > this.restingAmplitude) {
      this.restingAmplitude += a * (swing - this.restingAmplitude)
    }
    // restingDropVelocity is intentionally not adapted: a short puff is a fast
    // drop, and folding it in would raise the blow-start speed threshold so far
    // that a real blow is missed. Depth (amplitude) adaptation handles deeper
    // breathing; speed scales with amplitude through minDropVelocityPerAmplitude.
  }

  private continuousStrength(dropVelocity: number, depth: number): number {
    const v = dropVelocity / Math.max(this.dropThreshold(), 0.001)
    const d = depth / Math.max(this.config.depthThreshold, 0.001)
    // Depth carries a held blow after the initial drop velocity fades.
    return clamp(0.35 * v + 0.75 * d, 0, 1.6)
  }

  private advancePhase(tMs: number, dt: number, dropVelocity: number, depth: number): void {
    const fast = dropVelocity >= this.dropThreshold()
    const holding = depth >= this.config.depthThreshold * 0.78
    const recovered = depth <= this.config.recoverDepth

    if (this.phase === 'resting' || this.phase === 'puff' || this.phase === 'recovering') {
      this.restMax = Math.max(this.restMax, this.smoothed)
      this.restMin = Math.min(this.restMin, this.smoothed)
      this.trackRestingBreath()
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
      this.restMax = Math.max(this.restMax, this.smoothed)
      this.restMin = Math.min(this.restMin, this.smoothed)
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
        this.finishRestingBreath()
        return
      }
      // Still displaced, but the drop was too shallow to be a blow and the
      // puff window has passed — treat it as ordinary recovery.
      if (!holding && !fast && duration > this.config.puffMaxDurationMs) {
        this.phase = 'recovering'
        this.eventStartMs = null
      }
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
        if (this.debug) {
          console.info(
            '[wishcake debug] blow ended',
            JSON.stringify({
              durationMs: Math.round(duration),
              peakDepth: round4(depth),
              chest: round4(this.chest),
              restingAmplitude: round4(this.restingAmplitude),
              steadiness: round4(this.lastBlowSteadiness),
              energy: round4(this.blowEnergy)
            })
          )
        }
      }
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
      lastBlowSteadiness: this.lastBlowSteadiness,
      blowSteadiness: this.phase === 'blowing' ? this.computeSteadiness() : this.lastBlowSteadiness
    }
  }
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function readDebugFlag(): boolean {
  try {
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    if (proc?.env?.WISHCAKE_DEBUG === '1') return true
    const loc = (globalThis as { location?: { search?: string; hash?: string } }).location
    if (loc && `${loc.search ?? ''}${loc.hash ?? ''}`.includes('debug=1')) return true
  } catch {
    // Debug output is optional.
  }
  return false
}
