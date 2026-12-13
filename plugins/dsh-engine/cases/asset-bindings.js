import { businessRequest } from './leads.js'
import { assertSafeCaseId } from './registry.js'
import { NamedApiError } from './index.js'

export function createCaseAssetBindings(db) {
  db.exec("CREATE TABLE IF NOT EXISTS case_asset_bindings(case_id TEXT NOT NULL,asset_id TEXT NOT NULL,asset_type TEXT NOT NULL DEFAULT 'playbook',set_at TEXT NOT NULL,PRIMARY KEY(case_id,asset_id,asset_type));" +
    "CREATE TRIGGER IF NOT EXISTS purge_case_assets AFTER DELETE ON cases BEGIN DELETE FROM case_asset_bindings WHERE case_id=OLD.id; DELETE FROM case_threads WHERE case_id=OLD.id AND kind='case'; END;")
  return {
    list(caseId, assetId, assetType = 'playbook') {
      if (!caseId && !assetId) throw new NamedApiError('validation_error', '请指定案件或资产', 400)
      return db.prepare('SELECT case_id caseId,asset_id assetId,asset_type assetType,set_at setAt FROM case_asset_bindings WHERE (? IS NULL OR case_id=?) AND (? IS NULL OR asset_id=?) AND asset_type=? ORDER BY rowid').all(caseId,caseId,assetId,assetId,assetType)
    },
    set(caseId, assetId, assetType = 'playbook') {
      db.exec('BEGIN IMMEDIATE')
      try {
        if (!db.prepare("SELECT id FROM cases WHERE id=? AND deleted_at=''").get(caseId)) throw new NamedApiError('not_found','案件不在册',404)
        db.prepare('DELETE FROM case_asset_bindings WHERE case_id=? AND asset_type=?').run(caseId,assetType)
        const insert = db.prepare('INSERT INTO case_asset_bindings VALUES(?,?,?,?)')
        for (const id of assetType === 'jurisdiction' ? assetId : [assetId]) {
          if (id) insert.run(caseId,id,assetType,new Date().toISOString())
        }
        db.exec('COMMIT')
      } catch(error) { db.exec('ROLLBACK'); throw error }
    },
  }
}

export function mountCaseAssetBindings(ctx, bindings) {
  const pending=new Set()
  ctx.effect(()=>ctx.connection.fetch.register({
    path:'/api/juscite-cases/asset-bindings',methods:['GET','POST'],requestBody:'buffered',
    async fetch(request) {
      try {
        const q = new URL(request.url).searchParams
        if (request.method==='GET' && q.get('assetType') !== 'jurisdiction' && pending.has(q.get('assetId'))) throw new NamedApiError('asset_busy','剧本绑定中',409)
        if (request.method==='GET') return Response.json({ok:true,bindings:bindings.list(q.get('caseId'),q.get('assetId'),q.get('assetType') ?? 'playbook')})
        const headers=ctx.connection.requestHeaders?.()??{},body=await request.json()
        const caseId=assertSafeCaseId(body.caseId),assetId=body.assetId
        if (body.assetType === 'jurisdiction') {
          if (body.source !== 'manual' || !Array.isArray(body.codes)) throw new NamedApiError('validation_error','须手动选择法域',400)
          const codes = [...new Set(body.codes)]
          if (codes.length) {
            const { packs } = await businessRequest('/v1/dsh/plugin-api/api/juscite-legal/jurisdictions',undefined,headers,request.signal)
            if (codes.some(code => !packs.some(pack => pack.code === code))) throw new NamedApiError('invalid_jurisdiction_code','未安装所选法域',400)
          }
          request.signal.throwIfAborted()
          bindings.set(caseId,codes,'jurisdiction')
          return Response.json({ok:true,caseId,codes})
        }
        if ((body.assetType??'playbook')!=='playbook'||(assetId!==undefined&&typeof assetId!=='string')) throw new NamedApiError('validation_error','仅支持办案剧本',400)
        if (assetId && pending.has(assetId)) throw new NamedApiError('asset_busy','剧本绑定中',409)
        if (assetId) pending.add(assetId)
        try {
        let revision
        if(assetId){
          const {asset}=await businessRequest('/v1/dsh/plugin-api/api/juscite-skills/assets?id='+encodeURIComponent(assetId),undefined,headers,request.signal)
          if(asset?.assetType!=='playbook'||asset.assetId!==assetId||!asset.enabled) throw new NamedApiError('asset_dependency_missing','剧本未安装或已停用',400)
          revision=asset.revision
        }
        request.signal.throwIfAborted()
        bindings.set(caseId,assetId)
        return Response.json({ok:true,caseId,assetId,revision})
        } finally { pending.delete(assetId) }
      }catch(error){
        return Response.json({ok:false,code:error.code||'validation_error',message:error.message},{status:error.code==='asset_not_found'?400:error.status||400})
      }
    },
  }))
}
