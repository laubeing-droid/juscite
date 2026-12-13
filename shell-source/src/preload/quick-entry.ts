import { contextBridge, ipcRenderer } from 'electron';
import type { QuickEntryApi } from '../shared/ds-gui-api.js';

const api: QuickEntryApi = {
  submit: draft => ipcRenderer.invoke('quick-entry:submit', draft) as ReturnType<QuickEntryApi['submit']>,
  dismiss: () => ipcRenderer.invoke('quick-entry:dismiss') as Promise<void>,
};
contextBridge.exposeInMainWorld('quickEntry', api);
