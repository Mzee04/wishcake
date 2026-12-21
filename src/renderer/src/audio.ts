export class CakeAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private crackle: GainNode | null = null
  private wind: GainNode | null = null
  private crackleNode: AudioBufferSourceNode | null = null
  private windNode: AudioBufferSourceNode | null = null
  muted = false

  async unlock(): Promise<void> {
    if (!this.ctx) {
      this.ctx = new AudioContext()
      this.master = this.ctx.createGain()
      this.master.gain.value = this.muted ? 0 : 0.7
      this.master.connect(this.ctx.destination)
      this.startBeds()
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume()
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.7, this.ctx.currentTime, 0.03)
    }
  }

  setBlow(strength: number, litCount: number): void {
    if (!this.ctx || !this.wind || !this.crackle) return
    const now = this.ctx.currentTime
    this.wind.gain.setTargetAtTime(Math.min(0.55, strength * 0.5), now, 0.05)
    this.crackle.gain.setTargetAtTime(litCount > 0 ? 0.045 + litCount * 0.006 : 0, now, 0.08)
  }

  whoosh(): void {
    this.blip(180, 90, 0.18, 0.12, 'sawtooth')
  }

  extinguish(): void {
    this.blip(420, 140, 0.16, 0.1, 'triangle')
  }

  chime(): void {
    this.blip(660, 660, 0.5, 0.12, 'sine')
    this.blip(880, 880, 0.7, 0.1, 'sine', 0.08)
    this.blip(1320, 990, 0.9, 0.08, 'sine', 0.16)
  }

  dispose(): void {
    this.crackleNode?.stop()
    this.windNode?.stop()
    void this.ctx?.close()
    this.ctx = null
  }

  private startBeds(): void {
    if (!this.ctx || !this.master) return
    this.crackle = this.ctx.createGain()
    this.crackle.gain.value = 0.04
    this.crackle.connect(this.master)
    this.wind = this.ctx.createGain()
    this.wind.gain.value = 0
    this.wind.connect(this.master)

    this.crackleNode = this.loopNoise(this.crackle, 0.35, 1800)
    this.windNode = this.loopNoise(this.wind, 1, 700)
  }

  private loopNoise(dest: GainNode, tone: number, cutoff: number): AudioBufferSourceNode | null {
    if (!this.ctx) return null
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    let last = 0
    for (let i = 0; i < data.length; i += 1) {
      const white = Math.random() * 2 - 1
      last = last * 0.96 + white * 0.04
      data[i] = last * tone + white * (1 - tone) * 0.25
    }
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    src.loop = true
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = cutoff
    src.connect(filter)
    filter.connect(dest)
    src.start()
    return src
  }

  private blip(
    freq: number,
    endFreq: number,
    dur: number,
    gain: number,
    type: OscillatorType,
    delay = 0
  ): void {
    if (!this.ctx || !this.master || this.muted) return
    const t0 = this.ctx.currentTime + delay
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, t0)
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + dur)
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    osc.connect(g)
    g.connect(this.master)
    osc.start(t0)
    osc.stop(t0 + dur + 0.02)
  }
}
