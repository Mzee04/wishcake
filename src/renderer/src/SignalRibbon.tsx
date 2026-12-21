import { useEffect, useRef } from 'react'

interface RibbonProps {
  chest: number[]
  pulse: number[]
  blowStrength: number
  modeLabel: string
}

export function SignalRibbon({ chest, pulse, blowStrength, modeLabel }: RibbonProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const w = canvas.width
    const h = canvas.height
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = 'rgba(12, 8, 6, 0.72)'
    ctx.fillRect(0, 0, w, h)

    drawWave(ctx, chest, w, h * 0.58, '#ffbf69', 18)
    drawWave(ctx, pulse, w, h * 0.58, 'rgba(255, 120, 140, 0.7)', 46)

    ctx.fillStyle = 'rgba(255, 236, 210, 0.8)'
    ctx.font = '12px Georgia, serif'
    ctx.fillText('Breath', 12, 16)
    ctx.fillStyle = 'rgba(255, 170, 180, 0.8)'
    ctx.fillText('Pulse', 68, 16)
    ctx.fillStyle = 'rgba(255, 236, 210, 0.7)'
    ctx.fillText(modeLabel, w - 12 - ctx.measureText(modeLabel).width, 16)

    const meterX = 12
    const meterY = h - 16
    const meterW = w - 24
    ctx.fillStyle = 'rgba(255,255,255,0.08)'
    ctx.fillRect(meterX, meterY, meterW, 8)
    ctx.fillStyle = blowStrength > 0.85 ? '#ff8a4a' : '#f0c27a'
    ctx.fillRect(meterX, meterY, meterW * Math.min(1, blowStrength), 8)
  }, [chest, pulse, blowStrength, modeLabel])

  return <canvas ref={canvasRef} className="ribbon-canvas" width={920} height={78} />
}

function drawWave(
  ctx: CanvasRenderingContext2D,
  values: number[],
  w: number,
  mid: number,
  color: string,
  amp: number
): void {
  if (values.length < 2) return
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = Math.max(0.001, max - min)
  ctx.beginPath()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.6
  values.forEach((v, i) => {
    const x = (i / (values.length - 1)) * w
    const y = mid - ((v - min) / span - 0.5) * amp * 2
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.stroke()
}
