import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import assert from "node:assert/strict"
for (const sub of ['', 'dsh-bundle/vendor/']) {
 const {EMPTY_STORE,applyRulesChange}=await import(pathToFileURL(resolve(process.env.eng,sub+'packages/engine/lib/rules-store.mjs')))
 const {store}=applyRulesChange(EMPTY_STORE,{revision:0,blacklist:{add:['fixture']}})
 assert.throws(()=>applyRulesChange(store,{revision:1,whitelist:{add:['fixture']}}), /rules_list_conflict/)
 assert.equal(store.revision,1);assert.deepEqual(store.whitelist,[])
 for (const rows of [1,[1,2]]) assert.deepEqual(applyRulesChange(store,{revision:1,spreadsheetHeaderSearchRows:rows}).store.spreadsheetHeaderSearchRows,rows)
 for (const rows of [[1,null],[],[0],[-1],["2"]])assert.throws(()=>applyRulesChange(store,{revision:1,spreadsheetHeaderSearchRows:rows}),/rules_bad_rule/)
 console.log('pass',sub||'engine')
}
