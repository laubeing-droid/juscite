import { lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

export function listDiskUsageTargets() {
  return [
    { id:'video-frames', name:'视频画面识别缓存', folder:'cache' },
    { id:'video-audio', name:'音频转写缓存', folder:'audio-cache' },
  ]
}

export function createMaintenanceService({ dataDir, busy, timeoutMs = 2000 }) {
  const targets = listDiskUsageTargets()
  function scan(target, clean) {
    const { id, name, folder } = target
    let bytes = 0, removed = 0, checked = false
    const start = performance.now()
    const check = () => {
      if (performance.now() - start >= timeoutMs) throw new Error('maintenance_timeout')
      if (clean && !checked) {
        checked = true
        if (busy()) throw new Error('maintenance_busy')
      }
    }
    const directory = path => {
      check()
      if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) throw new Error('maintenance_protected')
      return path
    }
    try {
      const root = directory(join(directory(join(realpathSync(dataDir), 'video')), folder))
      const items = []
      for (const key of readdirSync(root)) {
        check()
        const path = join(root,key)
        const frames = folder === 'cache'
        if (!(frames ? /^[a-f0-9]{64}$/ : /^[a-f0-9]{64}-[\w.-]+\.json$/).test(key)) throw new Error('maintenance_unrecognized')
        if (frames && readdirSync(directory(path)).join() !== 'frames.json') throw new Error('maintenance_in_use')
        const file = frames ? join(path,'frames.json') : path
        const stat = lstatSync(file)
        if (!stat.isFile() || stat.nlink !== 1) throw new Error('maintenance_protected')
        bytes += stat.size
        items.push({file,path})
      }
      if (clean) for (const {file,path} of items) {
        check()
        if (realpathSync(file) !== file) throw new Error('maintenance_protected')
        unlinkSync(file)
        removed++
        if (folder === 'cache') rmdirSync(path)
      }
      return { id, name, bytes, removed, state: clean ? 'cleaned' : 'measured' }
    } catch (error) {
      const reason = error.code || error.message
      const skip = ['maintenance_busy','maintenance_protected','maintenance_in_use','maintenance_unrecognized','EBUSY','ENOENT','EPERM'].includes(reason)
      return { id,name,bytes:'unknown',reason,removed,state:clean ? (skip && !removed ? 'skipped' : 'failed') : 'unknown' }
    }
  }
  return {
    getDiskUsage: () => ({ ok:true, items:targets.map(item => scan(item,false)) }),
    cleanCache(id) {
      const target = targets.find(item => item.id === id)
      return { ok:true, item:target ? scan(target,true) : {state:'skipped',reason:'maintenance_protected'} }
    },
  }
}
