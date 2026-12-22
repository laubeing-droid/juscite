/**
 * Dedicated narrow preload for the local fallback window (`frontend-unavailable.html`).
 *
 * P13-W37 (A1065/U0148): exposes ONLY the 4-method `fallbackBridge` surface
 * (`retry`, `copySummary`, `saveSummary`, `quit`). Zero relative requires so
 * Electron sandboxing works directly, and zero `dsGui` surface exposure.
 */
import { contextBridge, ipcRenderer } from 'electron';

const fallbackBridge = {
  retry: (action: 'retry' | 'cancel' | 'return' = 'retry') =>
    ipcRenderer.invoke('fallback:retry', { action }),
  copySummary: () => ipcRenderer.invoke('fallback:copy-summary'),
  saveSummary: (format: 'txt' | 'zip' = 'txt') => ipcRenderer.invoke('fallback:save-summary', { format }),
  quit: () => ipcRenderer.invoke('fallback:quit')
};

contextBridge.exposeInMainWorld('fallbackBridge', fallbackBridge);
