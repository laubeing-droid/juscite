#!/usr/bin/env node
/** Current explicit public-owner rules and encrypted global/context/source snapshots.
 * Every old ID is accounted in retired-contracts.json. Automatic learning/old policy is PARTIAL,
 * retired runtime routing/vocabulary is historical. This alias does not certify the old 26 slots.
 * @cat: 守卫
 */
import {runContractAlias} from './current-contract-alias.mjs'
runContractAlias('probe-m06-privacy-rule-wiring.mjs',[
 {file:'probe-175-privacy-rules.mjs',engine:true},
 {file:'probe-175-privacy-scopes.mjs',engine:true},
])
