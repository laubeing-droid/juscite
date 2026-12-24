#!/usr/bin/env node
// dump-runtime-inventory.mjs —— 起真实插件宿主（全部插件逐个挂载），导出运行时侧的
// 工具（toolsOf）、G2 路由（connectionFetchRoutesList）与能力声明清单，供全量功能盘点。
// 用法: node tools/dump-runtime-inventory.mjs [输出目录]（缺省 docs/internal/inventory-<日期>）
// 说明: 走 probes/absorb-rig.mjs 同款隔离环境（数据根在 JUSCITE_PROBE_DATA_ROOT，零真实外呼）；
//       某个插件挂载失败只记入 failed，不影响其余插件的导出。
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(repo);
const day = new Date().toISOString().slice(0, 10);
const outDir = resolve(process.argv[2] || join(repo, 'docs', 'internal', `inventory-${day}`));
mkdirSync(outDir, { recursive: true });

const plugins = JSON.parse(readFileSync(join(repo, 'plugins/dsh-engine/plugins.json'), 'utf8')).plugins.map((p) => p.source);
const { absorbRig } = await import(pathToFileURL(join(repo, 'probes', 'absorb-rig.mjs')).href);

const rig = await absorbRig({ plugins: [] }); // 空载起底座：逐个挂载，互不拖累
const perPlugin = [], failed = [];
for (const dir of plugins) {
  let pkgName = dir;
  try {
    pkgName = JSON.parse(readFileSync(join(repo, 'plugins/dsh-engine', dir, 'package.json'), 'utf8')).name;
  } catch { /* 用目录名兜底 */ }
  try {
    const mounted = await rig.host.mountPackage(join(repo, 'plugins/dsh-engine', dir));
    const mh = rig.host.moduleHost(); // toolsOf / capabilitiesOf 在模块宿主上（DshPluginHost 外壳没有）
    const mid = mounted?.[0]?.module || mounted?.[0]?.id || pkgName; // 模块宿主里的注册 id（≠ npm 包名）
    const tools = mh.toolsOf(mid).map((t) => ({
      name: t.name,
      description: typeof t.description === 'string' ? t.description : '',
      policy: t.policy ?? '',
      inputs: t.inputSchema && t.inputSchema.properties ? Object.keys(t.inputSchema.properties) : [],
    }));
    const routes = rig.host.connectionFetchRoutesList()
      .filter((r) => r.pluginId === pkgName)
      .map((r) => ({ path: r.path, methods: r.methods }));
    let capabilities = [];
    try {
      capabilities = (mh.capabilitiesOf(mid) || []).map((c) => c.name ?? String(c));
    } catch { /* 面不存在＝无能力声明 */ }
    perPlugin.push({ dir, plugin: pkgName, module: mid, status: mounted?.[0]?.status ?? '?', tools, routes, capabilities });
    console.log(`[dump] ${dir} (${mid}): tools=${tools.length} routes=${routes.length} caps=${capabilities.length}`);
  } catch (e) {
    failed.push({ dir, plugin: pkgName, error: String((e && e.message) || e).slice(0, 300) });
    console.log(`[dump] ${dir} (${pkgName}) FAILED: ${String((e && e.message) || e).slice(0, 200)}`);
  }
}

const allRoutes = rig.host.connectionFetchRoutesList().map((r) => ({ pluginId: r.pluginId, path: r.path, methods: r.methods }));
const head = execFileSync('git', ['rev-parse', '--short=8', 'HEAD']).toString().trim();
const result = {
  generated: new Date().toISOString(),
  head,
  totals: {
    plugins: perPlugin.length,
    tools: perPlugin.reduce((s, p) => s + p.tools.length, 0),
    routes: allRoutes.length,
    capabilities: perPlugin.reduce((s, p) => s + p.capabilities.length, 0),
    failed: failed.length,
  },
  plugins: perPlugin,
  failed,
  allRoutes,
};
writeFileSync(join(outDir, 'runtime-inventory.json'), JSON.stringify(result, null, 1));

const toolCsv = [['插件', '工具名', '策略', '参数', '描述'], ...perPlugin.flatMap((p) => p.tools.map((t) => [p.plugin, t.name, t.policy, t.inputs.join(' '), t.description]))];
writeFileSync(join(outDir, 'tools-runtime.csv'), toolCsv.map((r) => r.map((c) => { const s = String(c ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n');
const routeCsv = [['插件', '路径', '方法'], ...allRoutes.map((r) => [r.pluginId, r.path, r.methods.join(' ')])];
writeFileSync(join(outDir, 'routes-runtime.csv'), routeCsv.map((r) => r.map((c) => { const s = String(c ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n');

await rig.close();
console.log(`DUMP-OK plugins=${result.totals.plugins} tools=${result.totals.tools} routes=${result.totals.routes} caps=${result.totals.capabilities} failed=${result.totals.failed} -> ${outDir}`);
