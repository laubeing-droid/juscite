import { describe, expect, it } from 'vitest'
import {
  isAllowedDevPreviewHostname,
  isAllowedDevPreviewUrl,
  normalizeDevPreviewUrlInput
} from './dev-preview-url'

// #154 U5 内置浏览器：导航准入合同（合成验收——fail-closed）。
// 现行准入面=回环/私有网段 HTTP(S) 白名单（本地 HTML 须经回环 HTTP 源提供，
// 等价「签名准入」守卫）；裸 file:// 与公网地址一律拒。

describe('dev-preview-url admission (U5)', () => {
  it('回环 HTTP(S) 导航准入', () => {
    expect(normalizeDevPreviewUrlInput('http://127.0.0.1:5173/')).toBe('http://127.0.0.1:5173/')
    expect(normalizeDevPreviewUrlInput('http://localhost:3000/app')).toBe('http://localhost:3000/app')
    expect(isAllowedDevPreviewUrl('https://127.0.0.1:8443/')).toBe(true)
  })

  it('裸 file:// 一律拒绝（负向验收）', () => {
    expect(normalizeDevPreviewUrlInput('file:///C:/Users/x/index.html')).toBeNull()
    expect(normalizeDevPreviewUrlInput('file://localhost/report.html')).toBeNull()
    expect(isAllowedDevPreviewUrl('file:///etc/hosts')).toBe(false)
  })

  it('公网与非回环主机拒绝', () => {
    expect(normalizeDevPreviewUrlInput('http://example.com/')).toBeNull()
    expect(normalizeDevPreviewUrlInput('http://8.8.8.8/')).toBeNull()
    expect(isAllowedDevPreviewHostname('example.com')).toBe(false)
  })

  it('私有网段准入（内网预览源）', () => {
    expect(isAllowedDevPreviewHostname('192.168.1.10')).toBe(true)
    expect(isAllowedDevPreviewHostname('10.0.0.5')).toBe(true)
    expect(isAllowedDevPreviewHostname('172.16.0.9')).toBe(true)
    expect(isAllowedDevPreviewHostname('172.32.0.9')).toBe(false)
  })

  it('纯端口输入归一到 127.0.0.1', () => {
    expect(normalizeDevPreviewUrlInput('5173')).toBe('http://127.0.0.1:5173/')
  })

  it('0.0.0.0/:: 通配主机归一为回环', () => {
    expect(normalizeDevPreviewUrlInput('http://0.0.0.0:5173/')).toBe('http://127.0.0.1:5173/')
  })
})
