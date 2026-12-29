#!/usr/bin/env node
// publish-guard.mjs —— 出域防线：内部文档、本机配置、密钥、旧竞品名、旧叙述词、本机路径不得进入将要推送的历史。
// 检查范围（五选一）：
//   --staged             提交前：暂存区里新增/修改的文件
//   --push               推送前：读 stdin 的「本地分支 本地提交 远端分支 远端提交」，检查将推上去而任何远端都还没有的提交
//   --tree <rev>         发布前：一整棵树
//   --selftest           临时仓自测（路径层、内容层、推送层的必拦与不误拦情形，必须全过）
//   --snapshot-residue [树]  把一棵树里既有的旧名残留按处数打印成 legacyResidue 片段（只供修订规则文件）
// 规则单一来源 tools/publish-rules.json，词表 tools/scrub-words.json。有违规逐条列出并 exit 1。
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
let REPO = process.env.PUBLISH_GUARD_REPO || process.cwd(); // git 钩子在仓库根目录运行
const git = (a, o = {}) => execFileSync('git', ['-C', REPO, '-c', 'core.quotepath=false', ...a], { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'], ...o });
const words = JSON.parse(readFileSync(join(here, 'scrub-words.json'), 'utf8')).rules.map((r) => ({ ...r, rx: new RegExp(r.re, r.flags) }));
const rules = JSON.parse(readFileSync(join(here, 'publish-rules.json'), 'utf8'));
const secretRules = rules.secrets.map((s) => ({ ...s, rx: new RegExp(s.re, 'g') }));
const synthetics = rules.syntheticSecrets || []; // 探针里测脱敏用的合成假密钥

// 极简 glob：* 不跨目录；开头的 **/ ＝ 任意多级目录（含零级）；结尾的 /** ＝ 该目录下任意文件。
// 只支持这两种 ** 位置（规则文件里没有写在中间的）。
function globToRe(glob) {
  const seg = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
  const parts = glob.split('/');
  const anyDir = parts[0] === '**';
  if (anyDir) parts.shift();
  const last = parts.pop();
  const head = parts.map(seg).join('/');
  const body = last === '**' ? '(?:/.*)?' : head ? '/' + seg(last) : seg(last);
  return new RegExp('^' + (anyDir ? '(?:.*/)?' : '') + head + body + '$');
}
const listed = (listName, path) => (rules[listName] || []).some((e) => (e.path ? e.path === path : globToRe(e.glob).test(path)));
// path → Map(词 id → 登记的处数)
const legacy = () => new Map((rules.legacyResidue || []).map((r) => [r.path, new Map(Object.entries(r.words))]));

const warnings = new Set(); // 叙述新词监控：只报不拦；旧叙述六词已并入 scrub-words.json 词表，三层一律拦截（2026-12-26）

function checkContent(path, buf, out, allow) {
  const binary = buf.subarray(0, 8192).includes(0);
  const text = binary ? buf.toString('latin1') : buf.toString('utf8');
  // 命中信息只报样式名和路径，不回显命中的片段（真密钥不能跟着日志再漏一遍）
  if (!listed('exemptSecrets', path)) for (const s of secretRules) {
    if ((rules.secretAllow || []).some((a) => a.path === path && a.id === s.id)) continue;
    if ((text.match(s.rx) || []).some((h) => !synthetics.some((v) => h.includes(v)))) out.push({ path, kind: '密钥样式 ' + s.id });
  }
  if (listed('exemptContent', path)) return;
  if (!binary) for (const n of rules.narrative || []) if (new RegExp(n.re).test(text)) warnings.add(path + '：「' + n.name + '」');
  // 预筛：字面量一个都没出现就不跑正则（首次推送要对全部历史跑一遍，靠这一步提速）
  let lower = null;
  for (const w of words) {
    const registered = allow && allow.get(w.id); // 既有欠账登记的处数；undefined＝未登记
    if ((binary && w.skipBinary) || registered === 0) continue;
    const insensitive = w.flags.includes('i');
    if (insensitive && lower === null) lower = text.toLowerCase();
    const hay = insensitive ? lower : text;
    if (!w.needles.some((n) => hay.includes(insensitive ? n.toLowerCase() : n))) continue;
    if (!w.rx.test(text)) continue;
    const now = (text.match(new RegExp(w.rx.source, w.rx.flags + 'g')) || []).length;
    if (now <= registered) continue;
    out.push({ path, id: w.id, count: now, kind: w.bucket + '：' + w.id + (binary ? '（二进制）' : '')
      + (registered === undefined ? '' : `（登记 ${registered} 处、现 ${now} 处，欠账只减不增）`) });
  }
}

// entries = [{ sha, path }]。整棵树有几个 GB，一次读完会撑爆输出缓冲：每批至多 1000 个，
// 单批仍超限就对半再分。cat-file 按喂入顺序输出。
function scanObjects(entries, out) {
  const allow = legacy();
  for (let base = 0; base < entries.length; base += 1000) scanBatch(entries.slice(base, base + 1000), out, allow);
}
function scanBatch(batch, out, allow) {
  const child = spawnSync('git', ['-C', REPO, 'cat-file', '--batch'], { input: batch.map((e) => e.sha).join('\n') + '\n', maxBuffer: 1 << 30 });
  if (child.error && child.error.code === 'ENOBUFS' && batch.length > 1) {
    const mid = batch.length >> 1;
    scanBatch(batch.slice(0, mid), out, allow);
    scanBatch(batch.slice(mid), out, allow);
    return;
  }
  if (child.status !== 0) throw new Error('git cat-file failed: ' + (child.error || child.stderr.toString()));
  const buf = child.stdout;
  let pos = 0, i = 0;
  while (pos < buf.length) {
    const nl = buf.indexOf(10, pos);
    if (nl < 0) break;
    const m = /^([0-9a-f]+) (\w+) (\d+)$/.exec(buf.subarray(pos, nl).toString('ascii'));
    pos = nl + 1;
    if (!m) continue;
    const data = buf.subarray(pos, pos + Number(m[3]));
    pos += Number(m[3]) + 1;
    if (m[2] === 'blob') checkContent(batch[i].path, data, out, allow.get(batch[i].path));
    i++;
  }
}
const denyCheck = (path, out) => {
  for (const d of rules.denyPaths) {
    if (!globToRe(d.glob).test(path)) continue;
    if ((rules.denyExceptions || []).some((x) => globToRe(x.glob).test(path))) break;
    out.push({ path, kind: '不得入库：' + d.why });
    break;
  }
};

function runStaged() {
  const out = [];
  const paths = git(['diff', '--cached', '--name-only', '-z', '--no-renames', '--diff-filter=AM']).toString('utf8').split('\0').filter(Boolean);
  for (const p of paths) denyCheck(p, out);
  const denied = new Set(out.map((o) => o.path));
  scanObjects(paths.filter((p) => !denied.has(p)).map((p) => ({ sha: git(['rev-parse', ':' + p]).toString().trim(), path: p })), out);
  return out;
}

function parseTree(rev) {
  return git(['ls-tree', '-r', '-z', rev]).toString('utf8').split('\0').filter(Boolean).map((l) => {
    const tab = l.indexOf('\t');
    const meta = l.slice(0, tab).split(' ');
    return { sha: meta[2], path: l.slice(tab + 1), type: meta[1] };
  });
}

function runTree(rev) {
  const out = [];
  const entries = parseTree(rev);
  for (const e of entries) denyCheck(e.path, out);
  const denied = new Set(out.map((o) => o.path));
  scanObjects(entries.filter((e) => e.type === 'blob' && !denied.has(e.path)), out);
  return out;
}

function runPush() {
  const out = [];
  const lines = readFileSync(0, 'utf8').split('\n').filter(Boolean).map((l) => l.trim().split(/\s+/));
  const shas = [...new Set(lines.map((l) => l[1]).filter((s) => s && !/^0+$/.test(s)))];
  if (!shas.length) return out;
  const fresh = [...shas, '--not', '--remotes'];
  // 提交说明一次 log 全取（上千次 show 在 Windows 上要一分钟）；字段 \0 分隔，记录 \x01 分隔
  const FMT = '%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x01';
  for (const rec of git(['log', '--format=' + FMT, ...fresh]).toString('utf8').split('\x01\n')) {
    if (!rec.trim()) continue;
    const [c, an, ae, cn, ce, body] = rec.split('\x00');
    for (const e of [ae, ce]) if (!rules.emails.includes(e)) out.push({ path: '提交 ' + c.slice(0, 10), kind: '作者或提交者邮箱不在白名单：' + e });
    checkContent('提交说明 ' + c.slice(0, 10), Buffer.from(body + ' ' + an + ' ' + cn, 'utf8'), out, null);
  }
  // 区间里引入的全部对象：树对象也带路径，先用 batch-check 定类型
  const entries = git(['rev-list', '--objects', ...fresh]).toString('utf8').split('\n').map((l) => ({ sha: l.slice(0, 40), path: l.slice(41) })).filter((e) => /^[0-9a-f]{40}$/.test(e.sha) && e.path);
  const typed = spawnSync('git', ['-C', REPO, 'cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: entries.map((e) => e.sha).join('\n') + '\n', maxBuffer: 1 << 30 });
  if (typed.status !== 0) throw new Error('git cat-file --batch-check failed: ' + (typed.error || typed.stderr.toString()));
  const types = typed.stdout.toString('utf8').split('\n');
  const typeOf = new Map(types.map((t) => [t.slice(0, 40), t.slice(41).trim()]));
  const blobs = entries.filter((e) => typeOf.get(e.sha) === 'blob');
  for (const e of blobs) denyCheck(e.path, out);
  const denied = new Set(out.map((o) => o.path));
  scanObjects(blobs.filter((e) => !denied.has(e.path)), out);
  return out;
}

// 既有残留快照：按“没有既有豁免”的口径扫一棵树（缺省 HEAD；暂存后可传 git write-tree 的结果），
// 打印成 legacyResidue 片段（每个文件每个词登记现有处数）
function snapshotResidue(rev) {
  const saved = rules.legacyResidue;
  rules.legacyResidue = [];
  const out = [];
  scanObjects(parseTree(rev || 'HEAD').filter((e) => e.type === 'blob'), out);
  rules.legacyResidue = saved;
  const byPath = new Map();
  for (const o of out) {
    if (!o.id) continue; // 密钥样式不是欠账，必须当场修
    if (!byPath.has(o.path)) byPath.set(o.path, {});
    byPath.get(o.path)[o.id] = o.count;
  }
  console.log(JSON.stringify([...byPath.entries()].map(([path, words]) => ({ path, words })).sort((a, b) => a.path.localeCompare(b.path)), null, 1));
}

// ── 自测：临时仓里装上钩子，逐情形验证 ──
function resolveSelftestSh() {
  if (!spawnSync('sh', ['-c', 'exit 0'], { encoding: 'utf8' }).error) return 'sh';
  const exe = process.platform === 'win32' ? 'sh.exe' : 'sh';
  const probe = spawnSync('git', ['--exec-path'], { encoding: 'utf8' });
  const base = probe.status === 0 ? probe.stdout.toString().trim() : '';
  const cands = base ? [join(base, '..', '..', 'usr', 'bin', exe), join(base, '..', '..', '..', 'usr', 'bin', exe)] : [];
  for (const cand of cands) if (!spawnSync(cand, ['-c', 'exit 0'], { encoding: 'utf8' }).error) return cand;
  throw new Error('selftest 依赖 sh 解释器：PATH 与 ' + (base || 'git --exec-path') + ' 相邻 usr/bin 都没有可用的 sh');
}

function selftestPathsAndSecrets(c) {
  const { put, commit, push, drop, rejected, expect, tail } = c;
  put('README.md', '# clean\n');
  let r = commit('chore: clean start');
  expect('干净文件可提交', r.status === 0, tail(r));
  expect('干净历史可推送', push().status === 0, tail(push()));
  rejected('内部文档路径被拒', 'docs/archaeology/x.md', 'internal\n', /不得入库：内部工作文档/);
  rejected('本机环境文件被拒', 'tools/env.local.ps1', "$env:X = 'y'\n", /不得入库：本机环境配置/);
  rejected('字节码缓存被拒', 'a/b/__pycache__/x/y.pyc', 'x', /不得入库：(运行时|字节码)缓存/);
  rejected('探针临时调试目录被拒（仓库根）', 'probe-dbg-fVJHTb/learn-source.docx', 'debug\n', /不得入库：探针临时调试目录/);
  rejected('探针临时调试目录被拒（嵌套路径）', 'sub/probe-dbg-abc/tmp.txt', 'debug\n', /不得入库：探针临时调试目录/);
  rejected('新文件含本机路径被拒', 'notes.md', 'path = "D:\\Codex\\x"\n', /本机路径：local-path.*notes\.md/);
  const k = (...parts) => parts.join('');
  const pem = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC';
  rejected('GitHub 令牌被拒', 'token.txt', 'token = ' + k('gh', 'p_', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456') + '\n', /密钥样式 github-token/);
  rejected('细粒度 GitHub 令牌被拒', 'token.txt', 't = ' + k('github_pat_', '11ABCDEFG0aBcDeFgHiJkLmNoPqRsTuVwXyZ') + '\n', /密钥样式 github-fine-grained-token/);
  rejected('接口密钥 sk- 被拒', 'token.txt', 'key = "' + k('sk-', '9fKq2LmZ8xR4tW7yB3cD', '5eF6gH1jK0aPq') + '"\n', /密钥样式 api-key/);
  rejected('AWS 访问密钥被拒', 'token.txt', 'aws = ' + k('AKIA', 'Q7X2M9PLW4TR8BVD') + '\n', /密钥样式 aws-access-key/);
  rejected('Slack 令牌被拒', 'token.txt', 'slack = ' + k('xoxb-', '123456789012-AbCdEfGhIjKl') + '\n', /密钥样式 slack-token/);
  rejected('私钥块（转义换行写法）被拒', 'token.txt', 'key = "' + k('-----BEGIN ', 'PRIVATE KEY-----', '\\n', pem) + '"\n', /密钥样式 private-key/);
  rejected('私钥块（真换行）被拒', 'pem.txt', k('-----BEGIN RSA ', 'PRIVATE KEY-----', '\n', pem, '\n'), /密钥样式 private-key/);
  put('notes.md', 'see risk-assessment-from-targets-pending-matters/SKILL.md\n');
  r = commit('chore: hyphenated words');
  expect('带连字符的英文词组不误拦', r.status === 0, tail(r));
  drop(['notes.md']);
  put('token.txt', 'token = sk-synth-probe-62-not-a-key\n');
  r = commit('chore: listed synthetic');
  expect('合成名单里的假密钥不误拦', r.status === 0, tail(r));
  drop(['token.txt']);
}

function selftestBrandAndNarrative(c) {
  const { put, commit, drop, rejected, expect, tail } = c;
  const k = (...parts) => parts.join('');
  put('tools/brand-scan.mjs', "const NINE = ['lawx', 'xingpanyun'];\n");
  put('third/x.md', 'made with LawX\n');
  let r = commit('chore: scanner + brand');
  expect('扫描词表放行、新文件里的旧竞品名被拒', r.status !== 0 && /third\/x\.md/.test(r.stdout + r.stderr) && !/brand-scan/.test(r.stdout + r.stderr), tail(r));
  drop(['third/x.md']);
  r = commit('chore: scanner only');
  expect('扫描词表文件自身可提交', r.status === 0, tail(r));
  rejected('旧叙述词字面命中被拒', 'narr.md', 'guideline ' + k('金', '标准') + ' inside\n', /旧叙述词：jinbiaozhun/);
  const amounts = ['违约', '违 约', '租', '滞纳', '优待', '补偿', '抚恤', '褒扬', '保险', '养老', '补助', '退役', '注册资', '出让']
    .map(noun => noun + k('金', '标准')).join('、');
  const edition = k('原', '版');
  put('amounts.md', amounts + '。印制人民币的' + edition + '、原模。同种文字的' + edition + '、修订版出版图书。');
  r = commit('test: monetary terminology');
  expect('金额后面可以接标准', r.status === 0, tail(r));
  rejected('非条文语境的版本称谓仍拒绝', 'edition.md', '同种文字的' + edition + '下载', /旧叙述词：yuanban/);
  rejected('金额后面的独立旧词仍拒绝', 'mixed.md', amounts + '。' + k('金', '标准'), /旧叙述词：jinbiaozhun/);
  rejected(k('逆', '向') + '工程形态被拒', 'nx.md', '进行' + k('逆', '向') + '工程验证\n', /旧叙述词：nixiang/);
  rejected(k('逆', '向') + '分析形态被拒', 'nx.md', '进行' + k('逆', '向') + '分析验证\n', /旧叙述词：nixiang/);
  rejected('句尾逆向形态被拒', 'nx.md', '历史' + k('逆', '向'), /旧叙述词：nixiang/);
  rejected('句尾逆向换行结尾被拒', 'nx.md', '历史' + k('逆', '向') + '\n', /旧叙述词：nixiang/);
  put('nx-ok.md', '不得' + k('逆', '向') + '行驶，只能' + k('逆', '向') + '竞标；考古记录保留；技术储备原型、适配改造、只读审读、成员交接、基准参照均为新词\n');
  r = commit('chore: narrative-safe wording');
  expect('考古、新词、逆向正当用法不拦', r.status === 0, tail(r));
  drop(['nx-ok.md']);
  put('tools/narrative-cleanup.mjs', 'const MAP = [[' + k('金', '标准') + ',\'基准参照\'],[\'' + k('逆', '向') + '分析\',\'拆解分析\']];\n');
  r = commit('chore: rule-source literals');
  expect('词表工具自身的旧词字面量按豁免放行', r.status === 0, tail(r));
}

function selftestPushAndResidue(c) {
  const { dir, put, commit, push, drop, expect, tail } = c;
  const k = (...parts) => parts.join('');
  put('a.md', 'ok\n');
  let r = commit('chore: foreign author', { GIT_AUTHOR_EMAIL: 'someone@gmail.com' });
  const p1 = push();
  expect('异邮箱的提交能落下，但推不出去', r.status === 0 && p1.status !== 0 && /someone@gmail\.com/.test(p1.stdout + p1.stderr), tail(p1));
  git(['reset', '-q', '--hard', 'HEAD~1']);
  put('b.md', 'ok\n');
  r = commit('chore: message with local path D:/Codex/x');
  const p2 = push();
  expect('提交说明含本机路径推不出去', r.status === 0 && p2.status !== 0 && /提交说明/.test(p2.stdout + p2.stderr), tail(p2));
  put('c.md', 'ok\n');
  r = commit('chore: refs the ' + k('金', '标准') + ' doc');
  const p4 = push();
  expect('提交说明含旧叙述词推不出去', r.status === 0 && p4.status !== 0 && /提交说明/.test(p4.stdout + p4.stderr), tail(p4));
  git(['reset', '-q', '--hard', 'HEAD~1']);
  const rulesFile = join(dir, 'tools', 'publish-rules.json');
  const setLegacy = (list) => { const j = JSON.parse(readFileSync(rulesFile, 'utf8')); j.legacyResidue = list; writeFileSync(rulesFile, JSON.stringify(j)); };
  setLegacy([{ path: 'old/x.md', words: { lawx: 1 } }]);
  put('old/x.md', 'uses LawX\n');
  expect('既有欠账按登记处数放行', commit('chore: registered residue').status === 0, '');
  put('old/x.md', 'uses LawX and LawX\n');
  const rg = commit('chore: residue grows');
  expect('欠账多一处即拦（只减不增）', rg.status !== 0 && /只减不增/.test(rg.stdout + rg.stderr), tail(rg));
  drop(['old/x.md']); setLegacy([]);
  setLegacy([{ path: 'old/n.md', words: { jinbiaozhun: 1 } }]);
  put('old/n.md', 'the ' + k('金', '标准') + ' of tests\n');
  expect('旧叙述词既有欠账按登记处数放行', commit('chore: registered narrative residue').status === 0, '');
  put('old/n.md', 'the ' + k('金', '标准') + ' of tests and the ' + k('金', '标准') + '\n');
  const rng = commit('chore: narrative residue grows');
  expect('旧叙述词欠账多一处即拦（只减不增）', rng.status !== 0 && /只减不增/.test(rng.stdout + rng.stderr), tail(rng));
  drop(['old/n.md']); setLegacy([]);
  put('vendor/a/node_modules/p/q.js', 'made with LawX\n');
  expect('第三方包目录下任意深度的文件放行', commit('chore: vendored').status === 0, '');
  git(['config', 'core.hooksPath', '']);
  put('hist/gone.md', 'made with LawX at some point\n'); commit('chore: historical dirty file');
  git(['rm', '-q', 'hist/gone.md']); commit('chore: drop the dirty file');
  git(['config', 'core.hooksPath', 'tools/hooks']);
  const p3 = push();
  expect('历史里删掉的脏文件在推送前仍被拦（--push 扫全历史 blob）', p3.status !== 0 && /hist\/gone\.md/.test(p3.stdout + p3.stderr), tail(p3));
  git(['reset', '-q', '--hard', 'HEAD~2']);
}

function selftest() {
  const dir = mkdtempSync(join(tmpdir(), 'publish-guard-selftest-'));
  REPO = dir;
  const shExe = resolveSelftestSh();
  const sh = (script, args, input) => spawnSync(shExe, [script, ...args], { cwd: dir, input: input || '', encoding: 'utf8' });
  const tail = (r) => (r.stdout + r.stderr).slice(0, 300);
  let failed = 0, n = 0;
  const expect = (name, ok, detail) => { n++; console.log((ok ? 'PASS ' : 'FAIL ') + String(n).padStart(2, '0') + ' ' + name + (ok ? '' : '\n      ' + String(detail).replace(/\n/g, '\n      '))); if (!ok) failed++; };
  try {
    mkdirSync(join(dir, 'tools', 'hooks'), { recursive: true });
    for (const f of ['publish-guard.mjs', 'publish-rules.json', 'scrub-words.json']) copyFileSync(join(here, f), join(dir, 'tools', f));
    for (const f of ['pre-commit', 'pre-push']) copyFileSync(join(here, 'hooks', f), join(dir, 'tools', 'hooks', f));
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.name', 'laubeing-droid']);
    git(['config', 'user.email', rules.emails[0]]);
    git(['config', 'core.hooksPath', 'tools/hooks']);
    const put = (rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
    const commit = (msg, extraEnv = {}) => { git(['add', '-A', '-f']); return spawnSync('git', ['commit', '-q', '-m', msg], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...extraEnv } }); };
    const push = () => sh('tools/hooks/pre-push', ['origin', 'url'], 'refs/heads/main ' + git(['rev-parse', 'HEAD']).toString().trim() + ' refs/heads/main ' + '0'.repeat(40) + '\n');
    const drop = (rels) => { git(['reset', '-q']); for (const rel of rels) rmSync(join(dir, rel), { recursive: true, force: true }); };
    const rejected = (name, rel, text, want) => { put(rel, text); const c = commit('chore: ' + rel); expect(name, c.status !== 0 && want.test(c.stdout + c.stderr), tail(c)); drop([rel]); };
    const ctx = { dir, put, commit, push, drop, rejected, expect, tail };
    selftestPathsAndSecrets(ctx);
    selftestBrandAndNarrative(ctx);
    selftestPushAndResidue(ctx);
  } finally {
    REPO = process.env.PUBLISH_GUARD_REPO || process.cwd();
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(failed ? `SELFTEST FAIL ${n - failed}/${n}` : `SELFTEST PASS ${n}/${n}`);
  process.exit(failed ? 1 : 0);
}

const mode = args.find((a) => a.startsWith('--')) || '';
let out = [];
if (mode === '--staged') out = runStaged();
else if (mode === '--tree') out = runTree(args[args.indexOf('--tree') + 1]);
else if (mode === '--push') out = runPush();
else if (mode === '--selftest') selftest();
else if (mode === '--snapshot-residue') { snapshotResidue(args[args.indexOf('--snapshot-residue') + 1]); process.exit(0); }
else { console.error('usage: node tools/publish-guard.mjs --staged | --push | --tree <rev> | --selftest | --snapshot-residue'); process.exit(2); }
if (out.length) {
  console.error(`publish-guard: ${out.length} 处违规，已拦截`);
  for (const o of out) console.error('  [' + o.kind + '] ' + o.path);
  process.exit(1);
}
if (warnings.size) {
  console.error(`publish-guard: 叙述新词监控 ${warnings.size} 处（只报不拦）`);
  for (const w of [...warnings].sort().slice(0, 12)) console.error('  ' + w);
}
console.log('publish-guard: 通过');
