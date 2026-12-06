#!/usr/bin/env node
/** Approved product text: real normal EXE first start, native restart and version re-confirmation.
 * All profiles and version-change inputs are synthetic; no installation or production account.
 * @cat: 视觉
 */
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withCandidatePage } from './candidate-product-rig.mjs'
import { makeChecks } from './rig.mjs'
const appDir = process.argv[2]
assert.ok(appDir, 'pass the actual candidate app-dir')
const { check, finish } = makeChecks()
const version = '2026-12-06.1'
let root, first, restarted
const phases = []
async function run(phase, callback) {
  await withCandidatePage(appDir, async ctx => { root = ctx.root; await callback(ctx) }, root)
  const life = JSON.parse(readFileSync(join(root, 'lifecycle.json'), 'utf8'))
  phases.push({ phase, lifecycle: phase + '-lifecycle.json', exitCode: life.exitCode, accepted: life.events.filter(event => event.type === 'legal-explicit-acceptance') })
  for (const name of ['lifecycle.json', 'candidate.stdout.log', 'candidate.stderr.log', 'shell/shell.log', 'legal-confirmation.png']) {
    if (existsSync(join(root, name))) copyFileSync(join(root, name), join(root, phase + '-' + name.replaceAll('/', '-')))
  }
  // Preserve the just-closed synthetic instance's log, then give the next native
  // instance a fresh log so supervisor timing and PID ownership remain per run.
  if (existsSync(join(root, 'shell/shell.log'))) unlinkSync(join(root, 'shell/shell.log'))
}
await run('first', async ({ page }) => {
  first = (await page.evaluate(() => window.dsGui.getSettings())).legalConsent
  check('actual-version', 'normal product saves the approved version only after the real explicit UI action', first?.kind === 'accepted' && first.version === version && Number.isFinite(Date.parse(first.acceptedAt)))
})
check('first-prompt', 'first native process prompted with no prior agreement', phases[0].accepted.length === 1 && phases[0].accepted[0].previousVersion === null)
await run('restart', async ({ page }) => {
  restarted = (await page.evaluate(() => window.dsGui.getSettings())).legalConsent
  check('native-persistence', 'a new EXE process reads the same persisted acceptance and timestamp', JSON.stringify(restarted) === JSON.stringify(first))
  await page.evaluate(async consent => window.dsGui.setSettings({ legalConsent: { ...consent, version: 'synthetic-previous-publication' } }), first)
})
check('no-repeat', 'same-version native restart does not request another acceptance', phases[1].accepted.length === 0)
await run('new-version', async ({ page }) => {
  const updated = (await page.evaluate(() => window.dsGui.getSettings())).legalConsent
  check('version-reconfirmation', 'a previous-version fixture requires a fresh explicit agreement to the current publication', updated?.kind === 'accepted' && updated.version === version && Date.parse(updated.acceptedAt) > Date.parse(first.acceptedAt))
})
check('old-version-prompt', 'new native process did not silently promote the previous version', phases[2].accepted.length === 1 && phases[2].accepted[0].previousVersion === 'synthetic-previous-publication')
check('owned-clean-exit', 'all three normal EXE processes exited cleanly with their owned workers', phases.length === 3 && phases.every(phase => phase.exitCode === 0))
writeFileSync(join(root, 'legal-publication-phases.json'), JSON.stringify({ version, phases }, null, 2) + '\n')
process.exitCode = finish('PROBE-CANDIDATE-LEGAL-CONSENT-UI')
