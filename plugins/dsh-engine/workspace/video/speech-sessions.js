import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { atomic, failure } from './speech-models.js'

const script = new URL('./vendor/speech-sidecar/worker.cjs', import.meta.url)

function readSessionLog(h, id, owner) {
  const file = h.path(id)
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || !existsSync(file)) failure('speech_session_missing', 404)
  const log = h.live?.log.id === id ? h.live.log : JSON.parse(readFileSync(file))
  if (log.owner !== owner) failure('speech_owner_denied', 403)
  if (log !== h.live?.log && ['running', 'opening', 'finishing'].includes(log.state)) {
    log.state = 'interrupted'; log.error = 'speech_interrupted'; atomic(file, log)
  }
  return log
}

function recordEvent(h, s, row) {
  if (s.stopping) return
  const value = { ...row, cursor: ++s.cursor, startMs: Math.floor(row.start / 16), endMs: Math.ceil(row.end / 16) }
  delete value.start; delete value.end
  if (row.type === 'partial') { s.partial = value; return }
  s.partial = null; s.floor = row.end
  s.log.events.push(value)
  s.failures = row.type === 'error' ? s.failures + 1 : 0
  h.save(s)
}

async function killChild(s) {
  if (!s.child) return
  const child = s.child
  if (s.retiring !== child) {
    s.retiring = child
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
  await s.exit
  s.child = null
}

function sendIpc(h, s, input) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => s.reply?.({ type: 'fault', error: 'speech_segment_timeout' }), h.decodeMs)
    s.reply = value => { clearTimeout(timer); s.reply = null; value.type === 'fault' ? reject(Error(value.error)) : resolve(value) }
    const fail = () => s.reply?.({ type: 'fault', error: 'speech_worker_failed' })
    try { s.child.send(input, error => { if (error) fail() }) } catch { fail() }
  })
}

function stopSession(h, s, state, error) {
  if (s.stopping) return s.stopping
  s.queue.length = 0; s.partial = null
  s.stopping = Promise.resolve().then(async () => {
    s.reply?.({ type: 'fault', error: 'speech_cancelled' })
    await killChild(s)
    s.log.state = state; s.log.error = error
    if (h.live === s) { h.live = null; h.onBusy?.(false) }
    h.save(s)
    return { state, error }
  })
  return s.stopping
}

async function launchWorker(h, s) {
  const child = h.spawn(script, [], {
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced', windowsHide: true,
    execArgv: ['--permission', '--allow-fs-read=*', '--allow-addons'],
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, ELECTRON_RUN_AS_NODE: '1' },
  })
  s.child = child; child.stderr.resume(); s.base = s.consumed
  const died = () => {
    if (s.child !== child || s.stopping || s.retiring === child) return
    if (s.reply) s.reply({ type: 'fault', error: 'speech_worker_exited' })
    else if (s.log.state === 'running') void stopSession(h, s, 'interrupted', 'speech_worker_exited')
  }
  s.exit = new Promise(resolve => { child.once('exit', () => { died(); resolve() }); child.once('error', () => { died(); if (!child.pid) resolve() }) })
  child.on('message', msg => {
    if (s.child !== child || s.stopping || s.retiring === child) return
    if (msg.type === 'ack' || msg.type === 'fault') s.reply?.(msg)
    else {
      try { recordEvent(h, s, { ...msg, start: msg.start + s.base, end: msg.end + s.base }) }
      catch { void stopSession(h, s, 'interrupted', 'speech_storage_failed').catch(e => console.error(e.code)) }
    }
  })
  const reply = await sendIpc(h, s, { action: 'init', path: s.path })
  if (reply.version !== '1.13.5') failure('speech_runtime_mismatch', 503)
  s.log.version = reply.version
}

async function pumpSession(h, s) {
  if (s.busy || s.stopping) return
  s.busy = true
  try {
    while (s.queue.length && !s.stopping) {
      const pcm = s.queue.shift()
      if (!s.child) await launchWorker(h, s)
      if (s.stopping) return
      s.consumed += pcm?.length || 0
      try { await sendIpc(h, s, { action: pcm ? 'chunk' : 'finish', pcm }) }
      catch (error) {
        if (s.stopping) return
        await killChild(s)
        recordEvent(h, s, { type: 'error', start: s.floor, end: s.consumed, error: error.message })
      }
      if (s.failures >= 3) return await stopSession(h, s, 'paused', 'speech_repeated_failures')
      if (!pcm) {
        if (s.child) await s.exit
        return await stopSession(h, s, s.log.events.some(e => e.type === 'error') ? 'partial' : 'finished')
      }
    }
  } catch { return await stopSession(h, s, 'interrupted', 'speech_worker_failed') }
  finally { s.busy = false }
}

function currentSession(h, input, owner) {
  if (!h.live || h.live.log.id !== input.id || h.live.log.generation !== input.generation) failure('speech_generation_invalid', 409)
  if (h.live.log.owner !== owner) failure('speech_owner_denied', 403)
  return h.live
}

async function openSession(h, owner) {
  if (!owner) failure('speech_owner_denied', 403)
  if (h.live || h.closed) failure('speech_busy', 409)
  const s = h.live = { log: { owner, id: randomUUID(), generation: randomUUID(), state: 'opening', events: [] }, cursor: 0, queue: [], seq: 0, consumed: 0, failures: 0, floor: 0 }
  try {
    h.onBusy?.(true); h.save(s)
    s.path = await h.models.model()
    if (s.stopping) failure('speech_cancelled')
    await launchWorker(h, s)
    if (s.stopping) failure('speech_cancelled')
    s.log.state = 'running'; h.save(s)
    return { id: s.log.id, generation: s.log.generation, version: s.log.version }
  } catch (e) {
    const code = e.code?.startsWith('speech_') ? e.code : 'speech_engine_missing'
    await stopSession(h, s, 'failed', code)
    failure(code, 503)
  }
}

function pushChunk(h, input, owner) {
  const s = currentSession(h, input, owner)
  if (s.stopping || s.log.state !== 'running' || input.seq !== s.seq) failure('speech_sequence_invalid', 409)
  const { samples } = input
  if (input.sampleRate !== 16000 || input.channels !== 1 || !Array.isArray(samples) || !samples.length || samples.length > 1600 || samples.some(n => !Number.isFinite(n) || Math.abs(n) > 1)) failure('speech_pcm_invalid')
  if (s.queue.length >= 600) failure('speech_backpressure', 429)
  s.queue.push(Float32Array.from(samples))
  void pumpSession(h, s)
  return { seq: s.seq++ }
}

async function closeSession(h, input, owner) {
  const s = currentSession(h, input, owner)
  if (input.action === 'cancel') return stopSession(h, s, 'cancelled')
  if (input.action !== 'finish' || s.log.state === 'opening') failure('speech_action_invalid')
  if (s.finishing) return s.finishing
  s.log.state = 'finishing'; s.queue.push(null); void pumpSession(h, s)
  s.finishing = new Promise(resolve => {
    const timeout = setTimeout(() => resolve(stopSession(h, s, 'partial', 'speech_close_timeout')), h.closeMs)
    const monitor = setInterval(() => { if (s.stopping) { clearInterval(monitor); clearTimeout(timeout); resolve(s.stopping) } }, 15)
  })
  return s.finishing
}

export function createSpeechSessionHost({ dataDir, models, spawn = fork, decodeMs = 30000, closeMs = 5000, onBusy }) {
  const dir = join(dataDir, 'video', 'speech-sessions')
  mkdirSync(dir, { recursive: true })
  const path = id => join(dir, id + '.json')
  const h = { path, save: s => atomic(path(s.log.id), s.log), models, spawn, decodeMs, closeMs, onBusy, live: null, closed: false }
  const cancel = async () => { if (h.live) await stopSession(h, h.live, 'cancelled') }
  return {
    cancel,
    async dispose() { h.closed = true; await cancel() },
    open: owner => openSession(h, owner),
    chunk: (input, owner) => pushChunk(h, input, owner),
    events({ id, cursor = 0 }, owner) {
      const log = readSessionLog(h, id, owner)
      return { state: log.state, error: log.error, events: log.events.filter(e => e.cursor > Number(cursor)), partial: h.live?.log === log ? h.live.partial : null }
    },
    close: (input, owner) => closeSession(h, input, owner),
  }
}
