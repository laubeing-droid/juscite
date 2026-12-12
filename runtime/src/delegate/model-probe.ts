import { RuntimeApiError } from '../contract/types.js';
import type { ModelAdmissionObserver } from './model-admission.js';
import type { PiModelsBundle } from './pi-delegate.js';

const PROBE_PROMPT = 'Reply with one short sentence about the weather.';
export const MODEL_PROBE_TIMEOUT_MS = 90_000;

type Failure = 'auth' | 'model' | 'rate_limit' | 'timeout' | 'unavailable' | 'empty' | 'cancelled';
export interface ModelProbeResult {
  count: number;
  succeeded: number;
  failed: number;
  peak: number;
  elapsedMs: number;
  durationsMs: number[];
  errors: Record<Failure, number>;
}

export async function probeModelConcurrency(
  bundle: Pick<PiModelsBundle, 'ensureModels' | 'providerId' | 'catalogModels' | 'streamFn'>,
  count: number,
  signal: AbortSignal,
): Promise<ModelProbeResult> {
  const model = bundle.catalogModels[0];
  if (!model) throw new RuntimeApiError('capability_unavailable', 'model_not_configured', 503);
  await bundle.ensureModels();
  const { normalizeContext } = await import('@earendil-works/pi-ai');
  const context = normalizeContext({ messages: [{ role: 'user', content: PROBE_PROMPT, timestamp: Date.now() }] });
  const started = performance.now();
  const errors: ModelProbeResult['errors'] = { auth: 0, model: 0, rate_limit: 0, timeout: 0, unavailable: 0, empty: 0, cancelled: 0 };
  let active = 0;
  let peak = 0;
  const observer: ModelAdmissionObserver = {
    start() { peak = Math.max(peak, ++active); },
    end() { active--; },
  };
  const abortKind = (): Failure => signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled';
  const durationsMs = await Promise.all(Array.from({ length: count }, async () => {
    const began = performance.now();
    let failure: Failure | undefined;
    try {
      const stream = await bundle.streamFn(model, context, { signal, maxTokens: 32, maxRetries: 0, admissionObserver: observer });
      const result = await stream.result();
      if (signal.aborted) failure = abortKind();
      else if (result.stopReason === 'error' || result.stopReason === 'aborted') {
        const message = result.errorMessage ?? '';
        failure = /\b429\b|RESOURCE_EXHAUSTED|rate.?limit/i.test(message) ? 'rate_limit'
          : /\b(?:401|403)\b|UNAUTHENTICATED|PERMISSION_DENIED|API_KEY_INVALID/i.test(message) ? 'auth'
            : /\b404\b|model_not_found|unknown model/i.test(message) ? 'model' : 'unavailable';
      } else if (!result.content.some(block => block.type === 'text' && block.text.trim())) failure = 'empty';
    } catch {
      failure = signal.aborted ? abortKind() : 'unavailable';
    }
    if (failure) errors[failure]++;
    return Math.round(performance.now() - began);
  }));
  const failed = Object.values(errors).reduce((sum, value) => sum + value, 0);
  return { count, succeeded: count - failed, failed, peak, elapsedMs: Math.round(performance.now() - started), durationsMs, errors };
}
