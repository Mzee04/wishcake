import type { LevelSpec } from '../shared/types'

export const LEVELS: readonly LevelSpec[] = [
  {
    id: 'three',
    name: 'Three candles',
    candles: 3,
    energyPerCandle: 0.46,
    oneBreath: false
  },
  {
    id: 'five',
    name: 'Five candles',
    candles: 5,
    energyPerCandle: 0.4,
    oneBreath: false
  },
  {
    id: 'seven',
    name: 'Seven candles',
    candles: 7,
    energyPerCandle: 0.36,
    oneBreath: false
  },
  {
    id: 'ten',
    name: 'Ten candles',
    candles: 10,
    energyPerCandle: 0.32,
    oneBreath: false
  },
  {
    id: 'one-breath',
    name: 'One Breath Challenge',
    candles: 10,
    energyPerCandle: 0.24,
    oneBreath: true
  }
]

export function levelAt(index: number): LevelSpec {
  const level = LEVELS[index]
  if (!level) {
    return LEVELS[LEVELS.length - 1] as LevelSpec
  }
  return level
}
