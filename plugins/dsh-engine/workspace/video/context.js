import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import layoutLock from './layout.lock.json' with { type: 'json' }
import { fileURLToPath } from 'node:url'

const storage = new AsyncLocalStorage()
export const withVideoContext = (context, run) => storage.run(context, run)
export const videoContext = () => storage.getStore() || { config: {} }

export function layoutInstalled() {
  const home = process.env.JUSCITE_LAYOUT_HOME
  if (!home || !isAbsolute(home)) return false
  const env = join(home, 'venv')
  return existsSync(join(env, 'Scripts', 'python.exe')) &&
    Object.entries(layoutLock.packages).every(([name, version]) =>
      existsSync(join(env, 'Lib', 'site-packages', name.replaceAll('-', '_') + '-' + version + '.dist-info', 'METADATA'))) &&
    Object.values(layoutLock.models).every(name => ['inference.json', 'inference.pdiparams', 'inference.yml'].every(
      file => existsSync(join(home, 'models', name, file))))
}

/** Paths come from this machine's existing installs; no model is downloaded during a job. */
export function resolveVideoEnvironment(config = {}) {
  const user = homedir(), ocrRoot = config.ocrRoot || process.env.JUSCITE_VIDEO_OCR_ROOT || 'D:\\文档处理'
  const pythonFile = join(ocrRoot, 'python_path.txt')
  const pythonExecutable = config.pythonExecutable || process.env.JUSCITE_VIDEO_OCR_PYTHON || (existsSync(pythonFile) ? readFileSync(pythonFile, 'utf8').trim() : '')
  const asrPythonExecutable = config.asrPythonExecutable || process.env.JUSCITE_VIDEO_ASR_PYTHON || join(user, '.codex', 'cache', 'juscite-video-asr', 'Scripts', 'python.exe')
  const ffmpegCandidates = [config.ffmpegPath, process.env.JUSCITE_VIDEO_FFMPEG_PATH, process.env.DOC_WORKER_FFMPEG_PATH,
    ...(process.platform === 'win32' && process.arch === 'x64' ? [fileURLToPath(new URL('./vendor/ffmpeg/win32-x64/ffmpeg.exe', import.meta.url))] : [])]
  const winget = join(user, 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages')
  if (existsSync(winget)) for (const entry of readdirSync(winget).filter(name => name.startsWith('Gyan.FFmpeg_'))) {
    const root = join(winget, entry)
    for (const version of readdirSync(root)) ffmpegCandidates.push(join(root, version, 'bin', 'ffmpeg.exe'))
  }
  const ffmpegPath = ffmpegCandidates.find(path => path && existsSync(path)) || null
  const snapshots = join(user, '.cache', 'huggingface', 'hub', 'models--Systran--faster-whisper-small', 'snapshots')
  const cachedModel = existsSync(snapshots) ? readdirSync(snapshots).map(name => join(snapshots, name)).find(path => ['model.bin', 'config.json', 'tokenizer.json', 'vocabulary.txt'].every(name => existsSync(join(path, name)))) : null
  const asrModelPath = config.asrModelPath || process.env.JUSCITE_VIDEO_ASR_MODEL || cachedModel || null
  const ocrReady = Boolean(pythonExecutable && existsSync(pythonExecutable) && existsSync(join(ocrRoot, 'pdf2md_core', 'ocr_engine.py')) && existsSync(join(ocrRoot, 'config.yaml')))
  const asrReady = Boolean(existsSync(asrPythonExecutable) && asrModelPath && ['model.bin', 'config.json', 'tokenizer.json'].every(name => existsSync(join(asrModelPath, name))))
  let localVision = false
  let visionEndpointInvalid = false
  if (config.vision?.endpoint) {
    try { const endpoint = new URL(config.vision.endpoint); localVision = ['http:', 'https:'].includes(endpoint.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) }
    catch { visionEndpointInvalid = true }
  }
  return {
    layout: layoutInstalled()
      ? { status: 'available', message: '已发现独立 3.6 版面模型及解释器，任务启动时核实 GPU' }
      : { status: 'unavailable', message: '请配置独立版面识别环境及本地模型' },
    ffmpegPath, ocrRoot, pythonExecutable, asrPythonExecutable, asrModelPath,
    ffmpeg: { status: ffmpegPath ? 'available' : 'unavailable', message: ffmpegPath ? '已找到本机 ffmpeg' : '请安装 ffmpeg 或设置 JUSCITE_VIDEO_FFMPEG_PATH' },
    ocr: { status: ocrReady ? 'available' : 'unavailable', message: ocrReady ? '复用本机文档处理配置；GPU与模型将在任务预热时核实' : '请修复 D:\\文档处理 配置、OCR worker 或 python_path.txt' },
    asr: { status: asrReady ? 'available' : 'unavailable', provider: 'local-whisper', message: asrReady ? '本机 faster-whisper；模型不联网下载，句级时间戳，不推定说话人身份' : '请配置本机 faster-whisper Python 与完整模型目录（JUSCITE_VIDEO_ASR_PYTHON / JUSCITE_VIDEO_ASR_MODEL）', modelSource: 'https://huggingface.co/Systran/faster-whisper-small' },
    vision: { status: localVision && config.vision?.model ? 'configured' : 'unavailable', message: visionEndpointInvalid ? '视觉端点格式无效；画面文字与音轨仍可在本机处理' : config.vision?.endpoint ? (localVision ? '使用显式本机模型端点；任务开始时核实图片输入能力' : '当前视觉端点在本机以外；离线页面不启用，须另经出站拥有者授权') : '尚未配置本机视觉模型；OCR文字仍可处理，方向与版面结构记缺口' },
    network: 'offline-by-default',
  }
}
