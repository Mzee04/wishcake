import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app } from 'electron'

export interface StoredSettings {
  apiKey?: string
  consented?: boolean
  muted?: boolean
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'wishcake-settings.json')
}

export async function readSettings(): Promise<StoredSettings> {
  try {
    const raw = await readFile(settingsPath(), 'utf8')
    const parsed = JSON.parse(raw) as StoredSettings
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export async function writeSettings(next: StoredSettings): Promise<void> {
  const path = settingsPath()
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 })
}

export function envApiKey(): string | null {
  const key = process.env.SMARTSPECTRA_API_KEY?.trim()
  return key ? key : null
}
