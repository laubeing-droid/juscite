import { strict as assert } from 'node:assert';
import { registerHooks,createRequire } from 'node:module';
import { absorbRig } from './absorb-rig.mjs';
import { memosRoot } from '../plugins/dsh-engine/knowledge/memory/memos-root.js';
assert(memosRoot.pathname.endsWith('/knowledge/mem/'));
const req = createRequire(new URL('package.json', memosRoot));
for (const id of ['@huggingface/transformers', '@img/sharp-win32-x64']) assert.throws(()=>req.resolve(id),{code:'MODULE_NOT_FOUND'});
let attempts=0, hits=0, loads=0;
registerHooks({ resolve(spec, ctx, next) {
  if (spec === '@huggingface/transformers' || spec === '@img/sharp-win32-x64') attempts++;
  if (String(spec).endsWith('dist/core/pipeline/memory-core.js')) loads++;
  return next(spec,ctx);
}});
const rig=await absorbRig({plugins:['knowledge'],domain:'memory', extra:async (req,res,url)=>{
  if(url.pathname !== '/v1/dsh/plugin-api/api/juscite-knowledge/embedding/dense')return false;
  hits++;
  for await (const _ of req) {}
  res.writeHead(503,{'content-type':'application/json'});
  res.end(JSON.stringify({error:'synthetic dense offline'}));
  return true;
}});
try {
 const status=await rig.api('/status');
 assert.equal(status.available,true);
 const content='复验专用的页脚格式';
 const r=await rig.request('/records',{content,scope:'user',category:'preference',captureSource:'manual',origin:'manual',threadId:'Test'});
 assert.equal(r.status,201);
 const q=await rig.request('/turn/resolve',{prompt:'页脚格式',threadId:'Test',turnId:'resolve'});
 assert.equal(q.status,200);
 const path='/records?id='+encodeURIComponent(r.body.memory.id);
 assert.equal((await rig.api(path)).memory.content,content);
 await rig.reopen();
 assert.equal((await rig.api(path)).memory.content,content);
 assert.equal(attempts,0);assert(hits>0);assert(loads>0);
 console.log('PASS compact host: 201 create, 200 resolve, persisted after remount, dense 503 count='+hits+', core loads='+loads+', HF/Windows sharp resolution attempts='+attempts);
} finally { await rig.close() }
