/**
 * Ed25519 signing for document export manifests (pure functions, zero IO).
 *
 * P13-W158（A0245）新建文件。来源（照做清单第 2 步合成件）：
 *   - workflow-schema backend/src/lib/manifestSigning.ts（20261206_克隆在档，AGPL-3.0）：
 *     canonicalize / digestManifestBody / sealManifest / PKCS8 Ed25519 前缀 /
 *     域分隔签名载荷逐段照搬后去类型编译（node:crypto 同款原语）。
 *   - legal-sidecar src/legal-sidecar/catalog_signing.py（Apache-2.0）：公钥 ID 算法母本——
 *     `ed25519:` + sha256(公钥原始 32 字节) hex 全长（workflow-schema 原件取前 16 位，按
 *     legal-sidecar 口径改全长；域分隔上下文串换本产品自有名）。
 * 逐件登记见 plugins/dsh-engine/PROVENANCE.md「docs 包 P13-W158」节与
 * upstream/workflow-schema/SOURCE.md（该目录已存 workflow-schema 根 LICENSE 全文副本）。
 *
 * 签名覆盖 SIGNING_CONTEXT + NUL + manifest digest 原始 32 字节，独立验证方持
 * 部署公钥用任意 Ed25519 实现（含 node:crypto）即可核验，不依赖本文件任何代码。
 *
 * 失败语义（A0245）：密钥初始化错误一律具名拒绝（signing_key_invalid /
 * signing_key_unavailable），绝不静默退 unsigned——静默 unsigned 正是签名要防
 * 的失败；未配置密钥时 manifest.signature 显式为 'unsigned' 字面标记。
 * keychain 私钥种子读写由调用方经 initializeSigningKey({load, save}) 传入回调，
 * 本文件不做任何 IO（keychain-bridge 现通道由 docs/index.js 侧接线）。
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign as ed25519Sign,
  verify as ed25519Verify,
} from 'node:crypto'

/** 域分隔：签名载荷 = 本串 + NUL + digest 原始字节；改载荷形状须换版本后缀。 */
export const SIGNING_CONTEXT = 'juscite-docs-manifest-v1'
/** 未配置签名时的显式标记（string 类型，与签名对象可判别）。 */
export const SIGNATURE_UNSIGNED = 'unsigned'

// PKCS#8 DER 前缀（RFC 8410）。Node 不接受裸 32 字节种子，先套此固定信封。
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')
// SPKI DER 前缀：裸 32 字节公钥 → KeyObject 的固定信封（verify 路径同需）。
const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
const ED25519_KEY_BYTES = 32
const HEX32 = /^[0-9a-fA-F]{64}$/

/** 具名密钥错误：调用方（路由层）按 docsStatus 400 透出，不退 unsigned。 */
function signingKeyInvalid(message) {
  const error = new Error(message)
  error.code = 'signing_key_invalid'
  error.reasonCode = 'signing_key_invalid'
  error.docsStatus = 400
  return error
}

/**
 * Deterministic JSON: object keys sorted, no whitespace. A verifier holding
 * only the parsed manifest has to recompute the same digest, and JSON parsers
 * do not preserve key order — sorting is part of the format (RFC 8785 精神；
 * manifest 不含浮点，NaN/Infinity 直接具名拒绝防同 digest 碰撞).
 */
export function canonicalize(value) {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new TypeError('Manifest bodies must hold finite numbers')
  }
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError('Manifest bodies must hold plain objects')
  }
  return `{${Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`)
    .join(',')}}`
}

/** SHA-256 over the canonical form of the manifest body. */
export function digestManifestBody(body) {
  return {
    algorithm: 'sha256',
    value: createHash('sha256').update(canonicalize(body), 'utf8').digest('hex'),
  }
}

/** 签名载荷：CONTEXT + NUL + digest 原始 32 字节（独立验证方按同构式复算）。 */
export function signedPayload(digestHex) {
  return Buffer.concat([
    Buffer.from(`${SIGNING_CONTEXT}\0`, 'utf8'),
    Buffer.from(digestHex, 'hex'),
  ])
}

/** legal-sidecar public_key_id 口径：'ed25519:' + sha256(公钥原始字节) hex 全长。 */
export function publicKeyId(publicKeyHex) {
  return 'ed25519:' + createHash('sha256').update(Buffer.from(publicKeyHex, 'hex')).digest('hex')
}

/** 公钥身份（随 manifest 携带 + 部署侧可独立取回核对）。 */
export function signingIdentity(privateKey) {
  const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' })
  const publicKeyHex = spki.subarray(spki.length - ED25519_KEY_BYTES).toString('hex')
  return { algorithm: 'ed25519', key_id: publicKeyId(publicKeyHex), public_key: publicKeyHex }
}

/** 32 字节随机种子 hex（首次初始化生成；openssl rand -hex 32 同构）。 */
export function generateSigningSeed() {
  return randomBytes(32).toString('hex')
}

/**
 * 种子 → {privateKey, identity}。种子必须 64 位 hex；空/形不对具名拒绝，
 * 绝不静默退 unsigned。返回的 privateKey 仅在内存存活（keychain 只存种子）。
 */
export function loadSigningKey(seed) {
  const raw = typeof seed === 'string' ? seed.trim() : ''
  if (!raw) throw signingKeyInvalid('签名密钥种子为空：请初始化 docs.export.signing.key 或清除该配置')
  if (!HEX32.test(raw)) {
    throw signingKeyInvalid(
      '签名密钥必须是 32 字节 hex（64 个十六进制字符）：配置错误时请修复或清除该键，'
        + '不会静默改出 unsigned 清单',
    )
  }
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(raw, 'hex')]),
    format: 'der',
    type: 'pkcs8',
  })
  return { seed: raw.toLowerCase(), privateKey, identity: signingIdentity(privateKey) }
}

/**
 * 密钥初始化（keychain 回调注入，无 IO）：
 *   load() → 存量种子 string | null；save(seed) → 落 keychain（生成路径）。
 * 已配置但形不对 → 具名拒绝（load 与生成两路径同样校验）；未配置 → 生成新种子
 * 经 save 存储（存储回调抛错原样上抛，不静默退 unsigned）。
 * @returns {Promise<{seed: string, privateKey: import('node:crypto').KeyObject, identity: object}>}
 */
export async function initializeSigningKey({ load, save } = {}) {
  if (typeof load !== 'function' || typeof save !== 'function') {
    const error = new Error('签名密钥存储通道未接线（keychain load/save 回调缺失）')
    error.code = 'signing_key_unavailable'
    error.reasonCode = 'signing_key_unavailable'
    error.docsStatus = 503
    throw error
  }
  const stored = await load()
  if (stored === null || stored === undefined || stored === '') {
    const seed = generateSigningSeed()
    await save(seed)
    const loaded = await load()
    if (typeof loaded !== 'string' || loaded.trim() === '') {
      throw signingKeyInvalid('签名密钥写入 keychain 后读回为空：存储通道未生效，拒绝出签名单')
    }
    return loadSigningKey(loaded)
  }
  return loadSigningKey(stored)
}

/**
 * Attach `digest` and `signature` to a manifest body. The digest covers the
 * body only; the signature covers SIGNING_CONTEXT + NUL + the digest bytes.
 * `key` 为 null（未配置签名）时 signature 显式为 'unsigned' 字面标记——
 * 绝不省略该字段，收件方能明确区分「未签名」与「验签失败」。
 */
export function sealManifest(body, key = null) {
  const digest = digestManifestBody(body)
  if (!key) return { ...body, digest, signature: SIGNATURE_UNSIGNED }
  return {
    ...body,
    digest,
    signature: {
      ...key.identity,
      value: ed25519Sign(null, signedPayload(digest.value), key.privateKey).toString('hex'),
    },
  }
}

/**
 * 用调用方独立持有的可信公钥验证一份 manifest（不信任 manifest 自带公钥——
 * 改清单的人可以自带钥匙重签）。核验顺序：形状 → unsigned → 重算 body canonical
 * digest 与 manifest.digest 对表 → key_id 与可信公钥对表 → Ed25519 验签。
 * @returns {{ok: true, key_id: string, digest: string}
 *   | {ok: false, reason: string, message: string}}
 */
export function verifyManifest(manifest, trustedPublicKeyHex) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { ok: false, reason: 'bad_input', message: 'manifest 不是对象' }
  }
  const { digest, signature, ...body } = manifest
  if (!digest || digest.algorithm !== 'sha256' || !/^[0-9a-f]{64}$/.test(String(digest.value ?? ''))) {
    return { ok: false, reason: 'signature_malformed', message: 'manifest.digest 缺失或形状不对' }
  }
  if (signature === SIGNATURE_UNSIGNED) {
    return { ok: false, reason: 'unsigned', message: 'manifest 明确未签名（signature=unsigned）' }
  }
  if (!signature || typeof signature !== 'object' || signature.algorithm !== 'ed25519'
    || !/^[0-9a-f]{128}$/.test(String(signature.value ?? ''))) {
    return { ok: false, reason: 'signature_malformed', message: 'signature 缺失或形状不对' }
  }
  let recomputed
  try {
    recomputed = digestManifestBody(body).value
  } catch (error) {
    return { ok: false, reason: 'bad_input', message: `manifest body 不可规范化：${error.message}` }
  }
  if (recomputed !== digest.value) {
    return { ok: false, reason: 'digest_mismatch', message: 'manifest 内容已被改动（重算 digest 与清单 digest 不符）' }
  }
  const trustedHex = typeof trustedPublicKeyHex === 'string' ? trustedPublicKeyHex.trim().toLowerCase() : ''
  if (!HEX32.test(trustedHex)) {
    return { ok: false, reason: 'bad_input', message: '可信公钥必须是 32 字节 hex' }
  }
  if (signature.public_key !== undefined && String(signature.public_key).toLowerCase() !== trustedHex) {
    return { ok: false, reason: 'key_mismatch', message: '清单自带公钥与可信公钥不一致（疑似换钥重签）' }
  }
  if (signature.key_id !== undefined && signature.key_id !== publicKeyId(trustedHex)) {
    return { ok: false, reason: 'key_mismatch', message: '清单 key_id 与可信公钥不符' }
  }
  const verified = ed25519Verify(
    null,
    signedPayload(digest.value),
    createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(trustedHex, 'hex')]),
      format: 'der',
      type: 'spki',
    }),
    Buffer.from(String(signature.value), 'hex'),
  )
  if (!verified) {
    return { ok: false, reason: 'signature_invalid', message: 'Ed25519 验签失败（digest 或签名被改）' }
  }
  return { ok: true, key_id: signature.key_id ?? publicKeyId(trustedHex), digest: digest.value }
}
