import { LocalOcrClient } from '../../../worker-client.js'
import { videoContext, resolveVideoEnvironment } from '../../../context.js'
export const OnnxWorkerClient = LocalOcrClient
export const getOnnxInferenceClient = () => ({ getStatus: () => ({ status: resolveVideoEnvironment(videoContext().config).ocr.status === 'available' ? 'idle' : 'failed', degradedCapabilities: resolveVideoEnvironment(videoContext().config).ocr.status === 'available' ? [] : ['ocr'] }) })
