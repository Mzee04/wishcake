import type { GameSnapshot } from '../../game/gameSession'
import { computeFlame } from '../../game/flamePhysics'

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  size: number
  hue: number
  kind: 'smoke' | 'ember' | 'confetti' | 'spark'
}

export class CakeScene {
  private particles: Particle[] = []
  private lastOut = 0
  private wishBurst = false

  reset(): void {
    this.particles = []
    this.lastOut = 0
    this.wishBurst = false
  }

  draw(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    snap: GameSnapshot,
    tMs: number,
    pulse = 0.3,
    pulseRate = 72
  ): { extinguishedNow: number } {
    const lit = snap.candles.filter((c) => c.lit).length
    const total = Math.max(1, snap.candles.length)
    const dim = 1 - lit / total
    const out = total - lit
    let extinguishedNow = 0
    if (out > this.lastOut) {
      extinguishedNow = out - this.lastOut
      for (let i = this.lastOut; i < out; i += 1) {
        this.spawnSmoke(width, height, i, total)
      }
    }
    this.lastOut = out

    if (snap.phase === 'wishGranted' && !this.wishBurst) {
      this.wishBurst = true
      this.spawnConfetti(width, height)
    }
    if (snap.phase !== 'wishGranted') this.wishBurst = false

    this.paintRoom(ctx, width, height, dim, lit, tMs)
    this.paintTable(ctx, width, height)
    this.paintCake(ctx, width, height, snap, tMs, dim, pulse, pulseRate)
    this.stepParticles(ctx, width, height)
    return { extinguishedNow }
  }

  private paintRoom(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    dim: number,
    lit: number,
    tMs: number
  ): void {
    const g = ctx.createRadialGradient(w * 0.5, h * 0.42, 40, w * 0.5, h * 0.5, w * 0.7)
    const warm = 28 + lit * 6
    g.addColorStop(0, `rgb(${58 + warm * 0.4}, ${28 + warm * 0.15}, ${16})`)
    g.addColorStop(0.45, `rgb(${28 - dim * 10}, ${14 - dim * 6}, ${12})`)
    g.addColorStop(1, '#090605')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)

    ctx.fillStyle = 'rgba(255, 186, 92, 0.035)'
    for (let i = 0; i < 18; i += 1) {
      const x = ((i * 97 + tMs * 0.01) % (w + 40)) - 20
      const y = 40 + ((i * 53) % (h * 0.45))
      ctx.beginPath()
      ctx.arc(x, y, 1.2, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  private paintTable(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    ctx.fillStyle = '#2a1810'
    ctx.beginPath()
    ctx.ellipse(w * 0.5, h * 0.78, w * 0.46, h * 0.16, 0, 0, Math.PI * 2)
    ctx.fill()
    const wood = ctx.createLinearGradient(0, h * 0.64, 0, h * 0.92)
    wood.addColorStop(0, '#6a3d24')
    wood.addColorStop(1, '#3a2014')
    ctx.fillStyle = wood
    ctx.beginPath()
    ctx.ellipse(w * 0.5, h * 0.74, w * 0.42, h * 0.12, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 214, 160, 0.08)'
    ctx.lineWidth = 2
    ctx.stroke()
  }

  private paintCake(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    snap: GameSnapshot,
    tMs: number,
    dim: number,
    pulse: number,
    pulseRate: number
  ): void {
    const cx = w * 0.5
    const baseY = h * 0.8
    const scale = cakeScale(w, h)
    ctx.save()
    ctx.translate(cx, baseY)
    ctx.scale(scale, scale)
    ctx.translate(-cx, -baseY)
    ctx.fillStyle = 'rgba(0,0,0,0.28)'
    ctx.beginPath()
    ctx.ellipse(cx, baseY + 28, 168, 22, 0, 0, Math.PI * 2)
    ctx.fill()

    this.tier(ctx, cx, baseY + 8, 150, 46, '#f3d2b3', '#e7b48a')
    this.tier(ctx, cx, baseY - 28, 118, 40, '#f7dcc4', '#efc19a')
    this.tier(ctx, cx, baseY - 60, 86, 34, '#fbe6d2', '#f3cba6')

    ctx.fillStyle = '#c94b5a'
    for (let i = 0; i < 9; i += 1) {
      const a = (i / 9) * Math.PI * 2
      ctx.beginPath()
      ctx.arc(cx + Math.cos(a) * 70, baseY - 8 + Math.sin(a) * 10, 4.2, 0, Math.PI * 2)
      ctx.fill()
    }

    const n = snap.candles.length
    for (let i = 0; i < n; i += 1) {
      const spread = Math.min(150, 18 * n)
      const x = cx - spread / 2 + (n === 1 ? spread / 2 : (spread * i) / (n - 1))
      const y = baseY - 78
      this.candle(ctx, x, y, snap, i, tMs, dim, pulse, pulseRate)
    }
    ctx.restore()
  }

  private tier(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    height: number,
    top: string,
    side: string
  ): void {
    ctx.fillStyle = side
    ctx.beginPath()
    ctx.ellipse(cx, cy + height, rx, rx * 0.28, 0, 0, Math.PI)
    ctx.lineTo(cx - rx, cy)
    ctx.ellipse(cx, cy, rx, rx * 0.28, 0, Math.PI, 0, true)
    ctx.closePath()
    ctx.fill()
    ctx.fillStyle = top
    ctx.beginPath()
    ctx.ellipse(cx, cy, rx, rx * 0.28, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = 'rgba(255,255,255,0.18)'
    ctx.beginPath()
    ctx.ellipse(cx - rx * 0.25, cy - 2, rx * 0.35, rx * 0.08, 0, 0, Math.PI * 2)
    ctx.fill()
  }

  private candle(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    snap: GameSnapshot,
    index: number,
    tMs: number,
    dim: number,
    pulse: number,
    pulseRate: number
  ): void {
    const candle = snap.candles[index]
    if (!candle) return
    const blow = snap.blow
    const flame = computeFlame({
      tMs,
      candleIndex: index,
      lit: candle.lit,
      chest: blow.smoothed,
      baseline: blow.baseline,
      amplitude: blow.restingAmplitude,
      blowStrength: blow.blowStrength,
      pulse,
      pulseRate,
      extinguish: candle.extinguish
    })

    ctx.fillStyle = index % 2 === 0 ? '#f7efe4' : '#f3c6d4'
    roundRect(ctx, x - 4.5, y, 9, 34, 2)
    ctx.fill()
    ctx.fillStyle = 'rgba(80,40,20,0.25)'
    ctx.fillRect(x - 1, y + 4, 2, 26)

    if (!candle.lit) {
      ctx.strokeStyle = 'rgba(40, 28, 24, 0.9)'
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + 1, y - 6, x, y - 10)
      ctx.stroke()
      ctx.fillStyle = `rgba(255, 120, 40, ${0.35 * (1 - dim * 0.3)})`
      ctx.beginPath()
      ctx.arc(x, y - 10, 2.2, 0, Math.PI * 2)
      ctx.fill()
      return
    }

    const lean = flame.lean
    const h = 44 * flame.stretch * (1 - flame.dip * 0.45)
    const glow = ctx.createRadialGradient(x + lean * 0.3, y - h * 0.4, 2, x, y - 8, 46 + flame.glow * 18)
    glow.addColorStop(0, `rgba(255, 214, 120, ${0.28 + flame.glow * 0.2})`)
    glow.addColorStop(1, 'rgba(255, 140, 40, 0)')
    ctx.fillStyle = glow
    ctx.beginPath()
    ctx.arc(x, y - 10, 52, 0, Math.PI * 2)
    ctx.fill()

    ctx.save()
    ctx.translate(x + flame.jitterX, y + flame.jitterY)
    ctx.rotate((lean * Math.PI) / 180)
    ctx.scale(flame.flicker, 1)
    const body = ctx.createLinearGradient(0, 0, 0, -h)
    body.addColorStop(0, '#ffefb0')
    body.addColorStop(0.35, '#ffb347')
    body.addColorStop(1, 'rgba(255, 90, 30, 0.05)')
    ctx.fillStyle = body
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.bezierCurveTo(7, -h * 0.35, 5, -h * 0.75, 0, -h)
    ctx.bezierCurveTo(-5, -h * 0.75, -7, -h * 0.35, 0, 0)
    ctx.fill()
    ctx.fillStyle = 'rgba(255, 250, 230, 0.9)'
    ctx.beginPath()
    ctx.ellipse(0, -h * 0.28, 2.1, 5.5, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  private spawnSmoke(w: number, h: number, index: number, total: number): void {
    const cx = w * 0.5
    const baseY = h * 0.8
    const scale = cakeScale(w, h)
    const spread = Math.min(150, 18 * total)
    const localX = cx - spread / 2 + (total === 1 ? spread / 2 : (spread * index) / (total - 1))
    const localY = baseY - 88
    const x = cx + (localX - cx) * scale
    const y = baseY + (localY - baseY) * scale
    for (let i = 0; i < 10; i += 1) {
      this.particles.push({
        x,
        y,
        vx: (Math.random() - 0.5) * 0.4,
        vy: -0.4 - Math.random() * 0.5,
        life: 1,
        max: 1,
        size: 4 + Math.random() * 6,
        hue: 30,
        kind: 'smoke'
      })
    }
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: -0.2,
      life: 1,
      max: 1,
      size: 3,
      hue: 28,
      kind: 'ember'
    })
  }

  private spawnConfetti(w: number, h: number): void {
    for (let i = 0; i < 90; i += 1) {
      this.particles.push({
        x: w * 0.5 + (Math.random() - 0.5) * 80,
        y: h * 0.38,
        vx: (Math.random() - 0.5) * 6,
        vy: -2 - Math.random() * 4,
        life: 1,
        max: 1,
        size: 3 + Math.random() * 4,
        hue: Math.random() * 360,
        kind: i % 5 === 0 ? 'spark' : 'confetti'
      })
    }
  }

  private stepParticles(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const next: Particle[] = []
    for (const p of this.particles) {
      p.x += p.vx
      p.y += p.vy
      p.vy += p.kind === 'confetti' || p.kind === 'spark' ? 0.08 : -0.004
      p.vx += Math.sin((p.y + p.x) * 0.02) * 0.02
      p.life -= p.kind === 'smoke' ? 0.012 : 0.01
      if (p.life <= 0 || p.y > h + 20 || p.x < -20 || p.x > w + 20) continue
      next.push(p)
      ctx.globalAlpha = Math.max(0, p.life)
      if (p.kind === 'smoke') {
        ctx.fillStyle = 'rgba(220, 210, 200, 0.28)'
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size * (1.4 - p.life), 0, Math.PI * 2)
        ctx.fill()
      } else if (p.kind === 'ember') {
        ctx.fillStyle = 'rgba(255, 140, 50, 0.8)'
        ctx.beginPath()
        ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2)
        ctx.fill()
      } else if (p.kind === 'spark') {
        ctx.fillStyle = '#ffe9a8'
        ctx.fillRect(p.x, p.y, 2, 2)
      } else {
        ctx.fillStyle = `hsl(${p.hue} 80% 62%)`
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.life * 6)
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6)
        ctx.restore()
      }
      ctx.globalAlpha = 1
    }
    this.particles = next
  }
}

/** Zoomed-in cake scale so the candles and flames read clearly. */
function cakeScale(w: number, h: number): number {
  return Math.min(w / 380, h / 290, 2.9)
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
