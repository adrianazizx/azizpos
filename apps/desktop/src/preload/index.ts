/**
 * The only bridge between the renderer and the main process: one invoke function and one
 * event subscription. No Node APIs are exposed.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

contextBridge.exposeInMainWorld('azizpos', {
  invoke: (method: string, args?: unknown) => ipcRenderer.invoke('api', method, args),
  onEvent: (fn: (e: unknown) => void) => {
    const listener = (_: IpcRendererEvent, e: unknown) => fn(e);
    ipcRenderer.on('event', listener);
    return () => ipcRenderer.removeListener('event', listener);
  },
});
