import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function registerComputerUse(ctx, { apiRoute, json, access }) {
  // Status is passive. The native owner derives the command independently.
  const bin = new URL('./computer-use/bin/win32-x64/', import.meta.url)
  apiRoute('/computer-use/status', ['GET'], async request => {
    const auth = await access.authorizeRequest(request)
    if (!auth.ok || !auth.authenticated && (auth.enabled !== false || process.env.JUSCITE_TEAM_MODE === '1')) {
      return json({ error: 'computer_use_permission_denied' }, 403)
    }
    if (process.platform !== 'win32' || process.arch !== 'x64') return json({ error: 'computer_use_unsupported' }, 409)
    if (!['cua-driver.exe', 'cua-driver-uia.exe', 'cua_driver_sdk.dll'].every(file => existsSync(new URL(file, bin)))) {
      return json({ error: 'computer_use_driver_missing' }, 409)
    }
    return json({ command: fileURLToPath(new URL('cua-driver.exe', bin)), args: ['mcp'], prewarm: false })
  })
}
