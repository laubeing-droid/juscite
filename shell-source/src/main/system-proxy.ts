import { execFileSync } from 'node:child_process'

export type SystemProxy = {
  HTTP_PROXY?: string
  HTTPS_PROXY?: string
  NO_PROXY?: string
}

const NO_PROXY_EXCEPTIONS = [
  'localhost',
  '127.0.0.1',
  '::1',
  '*.local',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16'
].join(',')

/**
 * Detect the macOS system proxy for the runtime child. Returns null when
 * no HTTP or HTTPS system proxy is configured.
 */
export function detectMacSystemProxy(): SystemProxy | null {
  if (process.platform !== 'darwin') return null
  try {
    const out = execFileSync('scutil', ['--proxy'], {
      encoding: 'utf8',
      timeout: 5_000,
      windowsHide: true
    })
    const lineOf = (key: string): string => {
      const line = out.split('\n').find((l) => l.trim().startsWith(key))
      return line ?? ''
    }
    const enabled = (key: string): boolean => /:\s*(?:1|true)\s*$/i.test(lineOf(key))
    const host = (key: string): string => {
      const line = lineOf(key)
      return line ? line.split(':').slice(1).join(':').trim() : ''
    }
    const port = (key: string): string => {
      const match = lineOf(key).match(/:\s*(\d+)\s*$/)
      return match?.[1] ?? ''
    }
    const proxyFor = (enableKey: string, hostKey: string, portKey: string): string | undefined => {
      if (!enabled(enableKey)) return undefined
      const h = host(hostKey)
      const p = port(portKey)
      return h && p ? `http://${h.includes(':') && !h.startsWith('[') ? `[${h}]` : h}:${p}` : undefined
    }
    const http = proxyFor('HTTPEnable', 'HTTPProxy', 'HTTPPort')
    const https = proxyFor('HTTPSEnable', 'HTTPSProxy', 'HTTPSPort')
    if (!http && !https) return null
    return {
      ...(http ? { HTTP_PROXY: http } : {}),
      ...(https ? { HTTPS_PROXY: https } : {}),
      NO_PROXY: NO_PROXY_EXCEPTIONS
    }
  } catch {
    return null
  }
}

/**
 * Detect the Windows system proxy from the IE/registry settings. This covers
 * the common "system proxy" VPN setup (Clash, v2rayN, etc.) that writes the
 * proxy into the registry. Returns null when nothing is configured.
 */
export function detectWindowsSystemProxy(): SystemProxy | null {
  if (process.platform !== 'win32') return null
  try {
    const reg = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { encoding: 'utf8', timeout: 5_000, windowsHide: true }
    )
    const valueOf = (name: string): string => {
      for (const entry of reg.split('\n')) {
        const match = /^\s*(\S+)\s+REG_\S+\s+(.+?)\s*$/i.exec(entry)
        if (match && match[1]!.toLowerCase() === name.toLowerCase()) return match[2]!
      }
      return ''
    }
    if (valueOf('ProxyEnable') !== '0x1') return null
    const server = valueOf('ProxyServer')
    if (!server) return null
    const entries = new Map<string, string>()
    for (const part of server.split(';')) {
      const item = part.trim()
      const protocol = /^(\w+)\s*=\s*(.*)$/.exec(item)
      if (protocol) entries.set(protocol[1]!.toLowerCase(), protocol[2]!)
      else if (item) entries.set('', item)
    }
    const proxyFor = (protocol: string): string | undefined => {
      const address = entries.get(protocol) || entries.get('')
      if (!address) return undefined
      if (address.includes('://')) return address
      const lastColon = address.lastIndexOf(':')
      const host = address.slice(0, lastColon)
      const authority = host.includes(':') && !host.startsWith('[')
        ? `[${host}]` + address.slice(lastColon) : address
      return `http://${authority}`
    }
    const http = proxyFor('http')
    const https = proxyFor('https')
    if (!http && !https) return null
    const bypass = valueOf('ProxyOverride').split(';').map((entry) => entry.trim()).filter(Boolean)
    return {
      ...(http ? { HTTP_PROXY: http } : {}),
      ...(https ? { HTTPS_PROXY: https } : {}),
      NO_PROXY: [...bypass, NO_PROXY_EXCEPTIONS].join(',')
    }
  } catch {
    return null
  }
}

/**
 * Detect the system HTTP(S) proxy for the current platform, if configured.
 */
export function detectSystemProxy(): SystemProxy | null {
  if (process.platform === 'darwin') return detectMacSystemProxy()
  if (process.platform === 'win32') return detectWindowsSystemProxy()
  return null
}
