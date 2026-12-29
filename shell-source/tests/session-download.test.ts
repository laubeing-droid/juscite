import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { createSessionDownloadController } from '../src/main/main-primitives.js'
import { findCompletedDownloadIdByPath } from '../src/main/download.js'

const { session } = vi.hoisted(() => ({ session: { defaultSession: { on: vi.fn() } } }))
vi.mock('electron', () => ({ session, Notification: { isSupported: () => false } }))

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  vi.clearAllMocks()
})

function start() {
  const root = mkdtempSync(join(tmpdir(), 'jc-download-'))
  roots.push(root)
  const chosen = join(root, '核对后的名称.xlsx')
  const item = Object.assign(new EventEmitter(), {
    getFilename: () => '计算底稿.xlsx',
    getTotalBytes: () => 120,
    getReceivedBytes: () => 120,
    getSavePath: vi.fn(() => chosen),
    setSaveDialogOptions: vi.fn()
  })
  const log = { append: vi.fn() }
  const controller = createSessionDownloadController({} as never, () => null, log as never)
  controller.install()
  controller.install()
  expect(session.defaultSession.on).toHaveBeenCalledTimes(1)
  const [name, handle] = session.defaultSession.on.mock.calls[0]
  expect(name).toBe('will-download')
  handle({}, item)
  expect(item.setSaveDialogOptions).toHaveBeenCalledOnce()
  expect(item.getSavePath).not.toHaveBeenCalled()
  return { chosen, item }
}

test('registers the chosen output only after completion, including a renamed blob', () => {
  const { chosen, item } = start()
  expect(findCompletedDownloadIdByPath(chosen)).toBeNull()
  item.emit('done', {}, 'completed')
  expect(findCompletedDownloadIdByPath(chosen)).toBeTruthy()
})

test.each(['cancelled', 'interrupted'])('%s export preserves an existing document', state => {
  const { chosen, item } = start()
  writeFileSync(chosen, 'original')
  item.emit('done', {}, state)
  expect(readFileSync(chosen, 'utf8')).toBe('original')
  expect(findCompletedDownloadIdByPath(chosen)).toBeNull()
})
