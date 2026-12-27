/**
 * [juscite] 来源：juscite-internal-memory-ref（无许可文件，未授予复制权——自有授权范围内使用）
 * 原文件：runtime/src/memory/memory-policy.ts（保原三态：显式确认、敏感/凭据拒写、0.8 政策阈值）。
 */

import { AUTOMATIC_MEMORY_CATEGORIES } from '../../lib/shared.js';

export const AUTOMATIC_MEMORY_CONFIDENCE_THRESHOLD = 0.8;
const AUTOMATIC_CATEGORIES = new Set<string>(AUTOMATIC_MEMORY_CATEGORIES);

const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/i,
  /(?:api[_\s-]?key|token|client[_\s-]?secret|secret|password|passwd|密码|口令|密钥|秘钥|验证码|verification\s*code)\s*(?:[:=：]|是|为)\s*\S+/i,
  /\b(?:sk|pk|api)[-_][A-Za-z0-9]{16,}\b/i,
  /\bAKIA[A-Z0-9]{16}\b/,
];

const SENSITIVE_PATTERNS = [
  /\b1[3-9]\d{9}\b/,
  /\b\d{16,19}\b/,
  /\b\d{17}[\dXx]\b/,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
  /(?:身份证|手机号|电话号码|银行卡|账号标识|账号|账户|用户名|住址|客户|当事人|证人|案号)/,
];

const SECRET_MESSAGE = 'Secrets such as passwords, API keys, tokens, and verification codes cannot be stored in memory.';

export class MemoryPolicyError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'MemoryPolicyError';
  }
}

export function containsSecret(content: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(content));
}

export function containsSensitiveIdentifier(content: string): boolean {
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(content));
}

export function assessMemoryCapture(input: { content: string; captureSource: string; category: string; confidence: number }) {
  if (containsSecret(input.content)) return { status: 'reject' as const, reason: SECRET_MESSAGE };
  if (input.captureSource !== 'automatic') return { status: 'allow' as const };
  if (!AUTOMATIC_CATEGORIES.has(input.category)) {
    return { status: 'confirmation_required' as const, reason: `Automatic capture is not allowed for memory category "${input.category}".` };
  }
  if (input.confidence < AUTOMATIC_MEMORY_CONFIDENCE_THRESHOLD) {
    return { status: 'confirmation_required' as const, reason: `Memory confidence must be at least ${AUTOMATIC_MEMORY_CONFIDENCE_THRESHOLD} for automatic capture.` };
  }
  if (containsSensitiveIdentifier(input.content)) {
    return { status: 'confirmation_required' as const, reason: 'This memory may contain client, matter, or account-identifying information.' };
  }
  return { status: 'allow' as const };
}

export function assertMemoryContentHasNoSecrets(content: string): void {
  if (containsSecret(content)) throw new MemoryPolicyError('secret_rejected', SECRET_MESSAGE);
}
