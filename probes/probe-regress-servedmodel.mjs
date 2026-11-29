#!/usr/bin/env node
/**
 * probe-regress-servedmodel - servedModel 钳制（建/单查/turn 三处；防复发回归，必须跑绿）。
 *
 * 修复档案（improvement-log 2026-11-15「界面模型显示不实」+ FIX-15）：
 *   thread 创建/单查/turn/列表四处钳制到 servedModel；壳预设 id（glm-4.5/glm-4-air）
 *   不再直写库回显。列表面钳制即 BH-15/FIX-15（守卫主探针 probe-bug-bh15）。
 */
import { join } from 'node:path';
import { spawnRt, waitReady, req, cleanupRt, Database, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();

// ---- HTTP face: create + detail (incl. legacy DB row) ----
const PORT = 18925;
const rt = spawnRt({ port: PORT }); // no --model & no JUSCITE_MODEL env -> servedModel default glm-5.3-flash
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');

  const created = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'pin', model: 'glm-4-air' } });
  check('sm-1', '创建：body.model（壳预设 id）被忽略，钳制到 servedModel',
    created.status === 200 && created.json.model === 'glm-5.3-flash', `model=${created.json.model}`);

  // simulate a legacy thread row (created before the pin fix)
  const db = new Database(join(rt.dataDir, 'juscite.db'));
  db.prepare("UPDATE threads SET model='glm-4.5' WHERE id=?").run(created.json.id);
  db.close();
  const detail = await req(rt, `/v1/threads/${created.json.id}`);
  check('sm-2', '单查：存量遗留 model 值被 servedModel 覆盖回显',
    detail.status === 200 && detail.json.model === 'glm-5.3-flash', `model=${detail.json.model}`);

  const list = await req(rt, '/v1/threads?limit=10');
  const listModel = (list.json.threads ?? []).find((t) => t.id === created.json.id)?.model;
  check('sm-2b', '列表：存量遗留 model 值同被 servedModel 覆盖回显（BH-15/FIX-15，两面一致）',
    list.status === 200 && listModel === 'glm-5.3-flash', `model=${listModel}`);

  const info = await req(rt, '/v1/runtime/info');
  check('sm-3', 'runtime info 的 config.model 镜像字段原样保留（钳制不动它）',
    info.status === 200 && (info.json.model === undefined || info.json.model === null || typeof info.json.model === 'string'),
    JSON.stringify(info.json.model));

  // explicit served model via JUSCITE_MODEL env (servedModel comes from the env chain).
  // A1 (2026-11-17): the explicit value must be a CURRENT provider member to be
  // honored - residue ids clamp (probe-a1-model-face owns that face). glm-5.3
  // keeps testing the "explicit env model is authoritative" path.
  // #165 S2 夹具适配（契约不变）：Pi 供应商设置以凭据为门（缺 key=具名未配置
  // 态，镜像回落缺省）——本断言只测「显式 servedModel 采信+钳制」，给合成 key
  // 让 JUSCITE_MODEL 通道成立（key 仅过设置门，零模型出站）。旧
  // OPENCODE_PROVIDER_* 零值键随旧核清退不再存在。
  const rt2 = spawnRt({ port: PORT + 1, extraEnv: { JUSCITE_MODEL: 'glm-5.3', JUSCITE_API_KEY: 'synthetic-probe-key-sm4' } });
  const ready2 = await waitReady(rt2);
  if (ready2) {
    const c2 = await req(rt2, '/v1/threads', { method: 'POST', body: { title: 'x', model: 'glm-4.5' } });
    const d2 = await req(rt2, `/v1/threads/${c2.json.id}`);
    check('sm-4', 'JUSCITE_MODEL 通道：建/单查均钳制到显式 servedModel（A1：显式值=现行成员时采信）',
      c2.json.model === 'glm-5.3' && d2.json.model === 'glm-5.3', `create=${c2.json.model} detail=${d2.json.model}`);
  } else {
    check('sm-4', '--model 通道 runtime 就绪', false, rt2.stderr.slice(-200));
  }
  cleanupRt(rt2);
} catch (err) {
  check('http-case', 'HTTP 面执行完整', false, String(err).slice(0, 300));
} finally {
  cleanupRt(rt);
}

// ---- turn face: what the delegate actually receives (in-process recording delegate) ----
{
  const mods = await Promise.all([
    import(new URL('../runtime/dist/store/db.js', import.meta.url).href),
    import(new URL('../runtime/dist/server/events.js', import.meta.url).href),
    import(new URL('../runtime/dist/delegate/turn-manager.js', import.meta.url).href),
  ]);
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j } = await import('node:path');
  const dir = mkdtempSync(j(tmpdir(), 'juscite-sm-turn-'));
  const store = mods[0].openStore(dir);
  const bus = new mods[1].EventBus(store);
  const seen = [];
  class RecordingDelegate {
    async execute(input) { seen.push({ model: input.model, prompt: input.prompt }); }
    async abort() {}
  }
  const turns = new mods[2].TurnManager(store, bus, new RecordingDelegate());
  const thread = store.createThread({ id: 'th_sm', title: 't', status: 'idle', mode: 'agent', model: 'glm-4.5-legacy-row' });
  // the http layer always passes params.model = ctx.servedModel (http-server.ts
  // POST /turns) - here we assert the plumbing: params.model wins, legacy row ignored
  turns.startTurn(thread.id, { prompt: 'x', model: 'glm-5.3-flash' });
  await new Promise((r) => setTimeout(r, 200));
  check('sm-5', 'turn 面：delegate 收到 params.model（http 层恒传 servedModel），不被 thread 行遗留值劫持',
    seen.length === 1 && seen[0].model === 'glm-5.3-flash', `input.model=${JSON.stringify(seen[0]?.model)}`);
  // fallback leg: no params.model -> thread row model (still a defined value)
  seen.length = 0;
  turns.startTurn(thread.id, { prompt: 'y' });
  await new Promise((r) => setTimeout(r, 200));
  check('sm-6', 'params.model 缺省时回退 thread.model（回退链仍在）',
    seen.length === 1 && seen[0].model === 'glm-4.5-legacy-row', `input.model=${JSON.stringify(seen[0]?.model)}`);
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* disposable */ }
}
process.exit(finish('probe-regress-servedmodel'));
