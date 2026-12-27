import { readFileSync, existsSync } from 'node:fs'
import { loopback } from '../research.js'
import { buildVideoDigestBlock } from './aiSendMessageVideo.shared.js'
import { atomic, failure } from './speech-models.js'

async function verifyCurrent(service, input, request) {
  const { id, attempt, revision } = input
  const { job } = service.status(id)
  if (job.updatedAt !== revision || job.attempts.at(-1)?.number !== attempt ||
      !['completed', 'partial'].includes(job.status) || !job.artifacts.some(a => a.key === 'digest')) {
    failure('video_revision_changed', 409)
  }
  await service.verifyScope(input, request)
  if (service.status(id).job.updatedAt !== revision) failure('video_revision_changed', 409)
  service.source(id)
  return job
}

async function loadDigestBlock(service, input, request) {
  const job = await verifyCurrent(service, input, request)
  const digest = JSON.parse(readFileSync(service.artifact(input.id, 'digest').path, 'utf8'))
  if (job.kind !== 'video') failure('video_digest_required')
  return buildVideoDigestBlock({ job, digest, offset: input.offset })
}

async function verifySide(threadId, parentId, requestHeaders, signal, turnId) {
  if (!/^[\w-]{1,160}$/.test(threadId || '') || !parentId) failure('video_session_denied', 403)
  const t = await loopback('/v1/threads/' + threadId, { requestHeaders, signal })
  if (t.id !== threadId || t.relation !== 'side' || t.parentThreadId !== parentId ||
      (turnId && !t.turns?.some(row => row.id === turnId && !row.background && row.status === 'running'))) {
    failure('video_session_denied', 403)
  }
}

export function videoConversation({ service, media, headers }) {
  const grants = new Map()
  return {
    routes: [
      ['question', ['POST'], async request => {
        const input = await request.json()
        if (input.action === 'grant') {
          if (input.confirmed !== true) failure('video_session_denied', 403)
          await verifyCurrent(service, input, request)
          await verifySide(input.sideId, input.threadId, request.headers, request.signal)
          grants.set(input.sideId, { id: input.id, attempt: input.attempt, revision: input.revision, threadId: input.threadId, expires: Date.now() + 1800000 })
          return { granted: true }
        }
        if (input.action === 'revoke') { grants.delete(input.sideId); return { granted: false } }
        return loadDigestBlock(service, input, request)
      }],
      ['corrections', ['POST'], async request => {
        const input = await request.json()
        await verifyCurrent(service, input, request)
        const path = service.artifact(input.id, 'candidates').path
        if (!existsSync(path)) failure('video_candidates_missing', 404)
        const doc = JSON.parse(readFileSync(path, 'utf8'))
        const rows = doc.correctionCandidates || []
        if (input.decision) {
          const row = rows.find(item => item.id === input.candidateId)
          if (!row || row.status !== 'pending' || !['accepted', 'rejected'].includes(input.decision)) failure('video_candidate_conflict', 409)
          row.status = input.decision
          atomic(path, doc)
        }
        return { rows, limits: doc.termLimits }
      }],
    ],
    async read(args, exec) {
      const grant = grants.get(exec?.threadId)
      if (!exec?.turnId || !grant || Date.now() > grant.expires || grant.id !== args.id || grant.attempt !== args.attempt || grant.revision !== args.revision) {
        failure('video_session_denied', 403)
      }
      const request = { headers: new Headers(headers()), signal: exec.signal }
      await media.owner(request)
      await verifySide(exec.threadId, grant.threadId, request.headers, exec.signal, exec.turnId)
      const result = await loadDigestBlock(service, { ...grant, offset: args.offset }, request)
      if (grants.get(exec.threadId) !== grant || grant.expires <= Date.now()) failure('video_session_denied', 403)
      return result
    },
  }
}
