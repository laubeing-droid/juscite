import { createHash, randomBytes, randomUUID } from 'node:crypto'

export const keyDigest = value => createHash('sha256').update(value).digest('hex')
export const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }

export function createApiKeyService(db) {
  const columns = 'id,principalId,last4,scope,expiresAt,revokedAt,createdAt'
  const find = db.prepare('SELECT '+columns+' FROM api_keys WHERE keyHash=?')
  return {
    verifyApiKey(request) {
      const raw = request.headers.get('x-api-key')
      if (raw === null) return
      const key = find.get(keyDigest(raw))
      if (!key || key.revokedAt || key.expiresAt <= Date.now()) fail('invalid_api_key',401)
      return { principalId:key.principalId, keyId:key.id, scope:JSON.parse(key.scope) }
    },
    create(principalId, scope, expiresAt, createdBy) {
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) fail('key_expiry_invalid')
      const id = randomUUID(), secret = 'jw_'+randomBytes(24).toString('base64url')
      db.prepare('INSERT INTO api_keys VALUES(?,?,?,?,?,?,NULL,?,?)')
        .run(id,principalId,keyDigest(secret),secret.slice(-4),JSON.stringify(scope),expiresAt,createdBy,Date.now())
      return { id, secret, expiresAt, scope }
    },
    list(principalId) {
      return db.prepare('SELECT '+columns+' FROM api_keys WHERE principalId=? ORDER BY createdAt DESC')
        .all(principalId).map(row=>({...row,scope:JSON.parse(row.scope)}))
    },
    remove(principalId, id, destroy) {
      const sql = destroy ? 'DELETE FROM api_keys' : 'UPDATE api_keys SET revokedAt=unixepoch()*1000'
      if (!db.prepare(sql+' WHERE id=? AND principalId=?').run(id,principalId).changes) fail('team_not_found',404)
      return { id }
    },
  }
}
