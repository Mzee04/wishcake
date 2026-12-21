export interface FlameVisual {
  lean: number
  stretch: number
  flicker: number
  glow: number
  dip: number
  jitterX: number
  jitterY: number
}

export interface FlameInput {
  tMs: number
  candleIndex: number
  lit: boolean
  chest: number
  baseline: number
  amplitude: number
  blowStrength: number
  pulse: number
  pulseRate: number
  extinguish: number
}

function hash(n: number): number {
  const x = Math.sin(n * 127.1) * 43758.5453
  return x - Math.floor(x)
}

export function computeFlame(input: FlameInput): FlameVisual {
  if (!input.lit) {
    return {
      lean: 0,
      stretch: 0,
      flicker: 0,
      glow: 0.08 * (1 - input.extinguish),
      dip: 1,
      jitterX: 0,
      jitterY: 0
    }
  }

  const amp = Math.max(input.amplitude, 0.08)
  const breath = (input.chest - input.baseline) / amp
  const t = input.tMs / 1000
  const n1 = hash(input.candleIndex * 17.3 + Math.floor(t * 18))
  const n2 = hash(input.candleIndex * 9.1 + Math.floor(t * 27) + 3)
  const flicker = 0.82 + 0.18 * Math.sin(t * 13 + input.candleIndex) + 0.08 * (n1 - 0.5)
  const heartbeat = 0.5 + 0.5 * Math.sin((t * Math.max(input.pulseRate, 48) * Math.PI) / 30)
  const pulse = input.pulse
  const lean =
    breath * 7 +
    input.blowStrength * 22 +
    Math.sin(t * 3.1 + input.candleIndex) * 1.4
  const stretch =
    1 +
    breath * 0.12 -
    input.blowStrength * 0.38 +
    pulse * 0.05 +
    (n2 - 0.5) * 0.04
  const dip = Math.min(1, input.blowStrength * 0.55)
  return {
    lean,
    stretch: Math.max(0.35, stretch),
    flicker: Math.max(0.55, flicker),
    glow: 0.55 + 0.25 * heartbeat + 0.2 * pulse,
    dip,
    jitterX: pulse * 1.8 + (n1 - 0.5) * 0.8,
    jitterY: -pulse * 1.2
  }
}
