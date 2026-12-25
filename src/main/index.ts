import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, ipcMain, screen, session, shell } from 'electron'
import { bindSmartSpectraIpc } from '@smartspectra/node-sdk/main'
import { envApiKey, readSettings, writeSettings } from './settings'

const mainDir = dirname(fileURLToPath(import.meta.url))

/**
 * True when a top-level navigation stays inside the app: the same origin as
 * ELECTRON_RENDERER_URL during development, or the packaged renderer HTML file.
 * Hash and query changes on that page are allowed.
 */
export function isAppNavigation(target: string, rendererFile: string): boolean {
  try {
    const url = new URL(target)
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl) {
      return url.origin === new URL(devUrl).origin
    }
    if (url.protocol !== 'file:') return false
    return resolve(fileURLToPath(url)) === resolve(rendererFile)
  } catch {
    return false
  }
}

function preloadPath(): string {
  // Prefer the CommonJS preload, which works with sandbox: true.
  const cjs = join(mainDir, '../preload/index.cjs')
  const mjs = join(mainDir, '../preload/index.mjs')
  const js = join(mainDir, '../preload/index.js')
  if (existsSync(cjs)) return cjs
  return existsSync(mjs) ? mjs : js
}

function createWindow(): BrowserWindow {
  // Fit inside the display's work area so nothing (Retry button, webcam preview,
  // signal strip) is pushed off-screen on smaller laptop displays.
  const work = screen.getPrimaryDisplay().workAreaSize
  const width = Math.max(800, Math.min(1280, work.width - 16))
  const height = Math.max(560, Math.min(840, work.height - 16))
  const win = new BrowserWindow({
    width,
    height,
    minWidth: Math.min(960, width),
    minHeight: Math.min(620, height),
    backgroundColor: '#140c09',
    title: 'Wishcake',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  bindSmartSpectraIpc(win)

  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  // Block unexpected top-level navigation away from the local app (the dev
  // server origin in development, the packaged renderer file otherwise).
  const rendererFile = join(mainDir, '../renderer/index.html')
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppNavigation(url, rendererFile)) event.preventDefault()
  })
  win.webContents.on('will-redirect', (event, url) => {
    if (!isAppNavigation(url, rendererFile)) event.preventDefault()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(mainDir, '../renderer/index.html'))
  }

  return win
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = details.requestingUrl || wc.getURL() || ''
    const allowedOrigin =
      url.startsWith('file://') ||
      url.startsWith('http://localhost:') ||
      url.startsWith('http://127.0.0.1:')
    callback(permission === 'media' && allowedOrigin)
  })

  ipcMain.handle('wishcake:getBootstrap', async () => {
    const settings = await readSettings()
    return {
      envApiKeyPresent: Boolean(envApiKey()),
      storedApiKeyPresent: Boolean(settings.apiKey),
      consented: Boolean(settings.consented),
      muted: Boolean(settings.muted)
    }
  })

  ipcMain.handle('wishcake:getApiKey', async () => {
    const fromEnv = envApiKey()
    if (fromEnv) return fromEnv
    const settings = await readSettings()
    return settings.apiKey ?? null
  })

  ipcMain.handle('wishcake:saveApiKey', async (_event, key: unknown) => {
    if (typeof key !== 'string') return
    const trimmed = key.trim()
    const settings = await readSettings()
    if (!trimmed) {
      delete settings.apiKey
    } else {
      settings.apiKey = trimmed
    }
    await writeSettings(settings)
  })

  ipcMain.handle('wishcake:clearApiKey', async () => {
    const settings = await readSettings()
    delete settings.apiKey
    await writeSettings(settings)
  })

  ipcMain.handle('wishcake:setConsented', async (_event, value: unknown) => {
    const settings = await readSettings()
    settings.consented = Boolean(value)
    await writeSettings(settings)
  })

  ipcMain.handle('wishcake:setMuted', async (_event, value: unknown) => {
    const settings = await readSettings()
    settings.muted = Boolean(value)
    await writeSettings(settings)
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
