import { contextBridge, ipcRenderer } from 'electron'
import '@smartspectra/node-sdk/preload'
import type { BootstrapState, WishcakeBridge } from '../shared/types'

const bridge: WishcakeBridge = {
  getBootstrap: () => ipcRenderer.invoke('wishcake:getBootstrap') as Promise<BootstrapState>,
  getApiKey: () => ipcRenderer.invoke('wishcake:getApiKey') as Promise<string | null>,
  saveApiKey: (key: string) => ipcRenderer.invoke('wishcake:saveApiKey', key) as Promise<void>,
  clearApiKey: () => ipcRenderer.invoke('wishcake:clearApiKey') as Promise<void>,
  setConsented: (value: boolean) => ipcRenderer.invoke('wishcake:setConsented', value) as Promise<void>,
  setMuted: (value: boolean) => ipcRenderer.invoke('wishcake:setMuted', value) as Promise<void>
}

contextBridge.exposeInMainWorld('wishcake', bridge)
