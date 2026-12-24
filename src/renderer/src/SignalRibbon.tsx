import { useEffect, useRef } from 'react'

interface RibbonProps {
  chest: number[]
  pulse: number[]
  blowStrength: number
  modeLabel: string
}

const CSS_HEIGHT = 78

export function SignalRibbon({ chest, pulse, blowStrength, modeLabel }: RibbonProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const draw = () => {
      // Size the bitmap to the displayed size times the device pixel ratio so the
      // strip is crisp and nothing is stretched from a fixed 920px bitmap.
      const dpr = window.devicePixelRatio || 1
      const cssW = Math.max(1, canvas.clientWidth)
      const cssH = Math.max(1, canvas.clientHeight || CSS_HEIGHT)
      const pxW = Math.round(cssW * dpr)
      const pxH = Math.round(cssH * dpr)
      if (canvas.width !== pxW || canvas.height !== pxH) {
        canvas.width = pxW
        canvas.height = pxH
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const w = cssW
      const h = cssH
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = 'rgba(12, 8, 6, 0.72)'
      ctx.fillRect(0, 0, w, h)

      // Wave band sits between the label row and the blow meter, with padding so
      // peaks and troughs (including the pulse line) are never clipped.
      const top = 22
      const bottom = h - 20
      const mid = (top + bottom) / 2
      const halfBand = Math.max(4, (bottom - top) / 2 - 2)

      drawWave(ctx, chest, w, mid, halfBand * 0.85, '#ffbf69')
      // Until a pulse waveform actually arrives, the pulse history is all
      // zeros. Drawing that as a min/max-normalized line pinned it flat to the
      // bottom and looked like a broken signal. Show a quiet centred line instead.
      const pulseLive = pulse.length >= 2 && Math.max(...pulse) - Math.min(...pulse) > 1e-6
      if (pulseLive) {
        drawWave(ctx, pulse, w, mid, halfBand, 'rgba(255, 120, 140, 0.7)')
      } else if (pulse.length >= 2) {
        ctx.beginPath()
        ctx.strokeStyle = 'rgba(255, 120, 140, 0.28)'
        ctx.lineWidth = 1.2
        ctx.moveTo(0, mid)
        ctx.lineTo(w, mid)
        ctx.stroke()
      }

      ctx.fillStyle = 'rgba(255, 236, 210, 0.8)'
      ctx.font = '12px Georgia, serif'
      ctx.fillText('Breath', 12, 15)
      ctx.fillStyle = 'rgba(255, 170, 180, 0.8)'
      const pulseSeen = pulse.length >= 2 && Math.max(...pulse) - Math.min(...pulse) > 1e-6
      ctx.fillText(pulseSeen || pulse.length < 2 ? 'Pulse' : 'Pulse · waiting for waveform', 68, 15)
      ctx.fillStyle = 'rgba(255, 236, 210, 0.7)'
      ctx.fillText(modeLabel, w - 12 - ctx.measureText(modeLabel).width, 15)

      const meterX = 12
      const meterY = h - 14
      const meterW = w - 24
      ctx.fillStyle = 'rgba(255,255,255,0.08)'
      ctx.fillRect(meterX, meterY, meterW, 8)
      ctx.fillStyle = blowStrength > 0.85 ? '#ff8a4a' : '#f0c27a'
      ctx.fillRect(meterX, meterY, meterW * Math.min(1, blowStrength), 8)
    }

    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    window.addEventListener('resize', draw)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', draw)
    }
  }, [chest, pulse, blowStrength, modeLabel])

  return <canvas ref={canvasRef} className="ribbon-canvas" />
}

function drawWave(
  ctx: CanvasRenderingContext2D,
  values: number[],
  w: number,
  mid: number,
  amp: number,
  color: string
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
