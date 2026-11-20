#!/usr/bin/env node
/**
 * probe-h3-status — GET /v1/workspace/status 实现守卫（H3，feature-checklist
 * §H "Git 集成"；ROADMAP B1 稳定性速赢项）。该端点此前是 decision-#9 的 501
 * 具名 stub（feature-test-report-0.2.0 autoRun#7），本单升级为真实现。
 *
 * 形状考古（原版 dist 只读；考古 docs/archaeology/01-kun-shell-runtime.md，参照目录已归档 _archive-legacy/juscite-Kun版/）：
 *  - 路由：GET /v1/workspace/status?path=<ws>（dist/server/routes/index.js:199-205，
 *    鉴权同其他 v1 面）；
 *  - 无 path → 空状态（dist/server/routes/workspace.js buildWorkspaceStatusResponse）：
 *    {path:'',exists:false,isGitRepository:false,git 字段全 null,checkedAt}；
 *  - WorkspaceStatusSchema（dist/contracts/workspace.js）：path/exists/isGitRepository/
 *    branch/headSha/isDirty/fileChangeCount/checkedAt，git 字段 best-effort null；
 *  - 行为（dist/adapters/workspace/local-workspace-inspector.js）：existsSync →
 *    git rev-parse --is-inside-work-tree / --abbrev-ref HEAD / HEAD /
 *    status --porcelain，脏计数=porcelain 非空行数，isDirty=计数>0。
 *    （原版 runGit 丢弃 cwd 参数——我方实现按意图修为带 cwd 执行，见
 *    runtime/src/server/workspace.ts 头注。）
 *
 * 守卫口径（spawn 真服务，stub delegate 零配额）：
 *  h3-1 无 path → 200 空状态形状（path=''、git 字段全 null）；
 *  h3-2 path 不存在 → exists=false、path 为解析后绝对路径；
 *  h3-3 非 git 目录 → exists=true / isGitRepository=false / git 字段 null；
 *  h3-4 git 仓+脏文件 → isGitRepository=true / branch 非空 / headSha 40-hex /
 *      isDirty=true / fileChangeCount≥1；
 *  h3-5 提交后干净仓 → isDirty=false / fileChangeCount=0；
 *  h3-6 全档 checkedAt 均为可解析 ISO 时间串；
 *  h3-7 鉴权面不松：无 token → 401。
 * 全部成立 → exit 0；任一破 → exit 1。
 */
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as pathResolve } from 'node:path';
import { spawnRt, waitReady, req, cleanupRt, makeChecks } from './rig.mjs';

const PORT = 18946;

const git = (args, cwd) =>
  new Promise((ok, bad) =>
    execFile('git', args, { cwd }, (err, stdout, stderr) =>
      err ? bad(new Error(`git ${args.join(' ')}: ${stderr || err.message}`)) : ok(stdout)));

async function main() {
  // fixtures: plain dir + real git repo (probe-side git doubles as the
  // environment check - the server shells out to the same git)
  const root = mkdtempSync(join(tmpdir(), 'juscite-h3-'));
  const plainDir = join(root, 'plain');
  const repoDir = join(root, 'repo');
  mkdirSync(plainDir);
  mkdirSync(repoDir);
  writeFileSync(join(repoDir, 'seed.txt'), 'seed\n');
  await git(['init'], repoDir);
  await git(['add', '.'], repoDir);
  await git(['-c', 'user.email=probe@juscite', '-c', 'user.name=probe', 'commit', '-m', 'init'], repoDir);

  let rt = null;
  try {
    // spawn with one retry after 3s (port-busy house rule)
    for (let attempt = 1; attempt <= 2; attempt++) {
      rt = spawnRt({ port: PORT });
      if (await waitReady(rt)) break;
      cleanupRt(rt);
      rt = null;
      if (attempt === 1) await new Promise((r) => setTimeout(r, 3000));
    }
    if (!rt?.readyLine) throw new Error(`runtime not ready on port ${PORT} (2 attempts)`);

    const { check, finish } = makeChecks();

    // h3-1: no ?path -> empty status (original buildWorkspaceStatusResponse)
    const empty = await req(rt, '/v1/workspace/status');
    check('h3-1', 'no path -> empty status shape', empty.status === 200 &&
      empty.json?.path === '' && empty.json?.exists === false && empty.json?.isGitRepository === false &&
      empty.json?.branch === null && empty.json?.headSha === null &&
      empty.json?.isDirty === null && empty.json?.fileChangeCount === null,
      JSON.stringify(empty.json));

    // h3-2: nonexistent path -> exists=false, resolved absolute
    const missing = join(root, 'nope');
    const miss = await req(rt, `/v1/workspace/status?path=${encodeURIComponent(missing)}`);
    check('h3-2', 'missing path -> exists=false + resolved abs', miss.status === 200 &&
      miss.json?.exists === false && miss.json?.path === pathResolve(missing) &&
      miss.json?.isGitRepository === false && miss.json?.branch === null,
      JSON.stringify(miss.json));

    // h3-3: plain (non-git) dir
    const plain = await req(rt, `/v1/workspace/status?path=${encodeURIComponent(plainDir)}`);
    check('h3-3', 'plain dir -> exists=true, isGitRepository=false, git fields null', plain.status === 200 &&
      plain.json?.exists === true && plain.json?.isGitRepository === false &&
      plain.json?.branch === null && plain.json?.headSha === null &&
      plain.json?.isDirty === null && plain.json?.fileChangeCount === null,
      JSON.stringify(plain.json));

    // h3-4: git repo + untracked file -> dirty report
    writeFileSync(join(repoDir, 'dirty.txt'), 'dirty\n');
    const dirty = await req(rt, `/v1/workspace/status?path=${encodeURIComponent(repoDir)}`);
    check('h3-4', 'git repo + dirty file -> branch/headSha/dirty/count', dirty.status === 200 &&
      dirty.json?.exists === true && dirty.json?.isGitRepository === true &&
      typeof dirty.json?.branch === 'string' && dirty.json.branch.length > 0 && dirty.json.branch !== 'HEAD' &&
      typeof dirty.json?.headSha === 'string' && /^[0-9a-f]{40}$/.test(dirty.json.headSha) &&
      dirty.json?.isDirty === true && Number.isInteger(dirty.json?.fileChangeCount) && dirty.json.fileChangeCount >= 1,
      JSON.stringify(dirty.json));

    // h3-5: commit everything -> clean report
    await git(['add', '.'], repoDir);
    await git(['-c', 'user.email=probe@juscite', '-c', 'user.name=probe', 'commit', '-m', 'second'], repoDir);
    const clean = await req(rt, `/v1/workspace/status?path=${encodeURIComponent(repoDir)}`);
    check('h3-5', 'clean repo -> isDirty=false, fileChangeCount=0', clean.status === 200 &&
      clean.json?.isGitRepository === true && clean.json?.isDirty === false &&
      clean.json?.fileChangeCount === 0 &&
      typeof clean.json?.headSha === 'string' && /^[0-9a-f]{40}$/.test(clean.json.headSha),
      JSON.stringify(clean.json));

    // h3-6: checkedAt parses as ISO datetime in every response
    const isoOk = [empty, miss, plain, dirty, clean].every((r) =>
      typeof r.json?.checkedAt === 'string' && !Number.isNaN(Date.parse(r.json.checkedAt)));
    check('h3-6', 'checkedAt is parseable ISO in all responses', isoOk,
      [empty, miss, plain, dirty, clean].map((r) => r.json?.checkedAt).join(' | '));

    // h3-7: auth face unchanged - no token -> 401
    const noauth = await req(rt, '/v1/workspace/status', { token: false });
    check('h3-7', 'auth still enforced (401 without bearer)', noauth.status === 401 &&
      noauth.json?.code === 'unauthorized', JSON.stringify(noauth.json));

    const code = finish('probe-h3-status');
    process.exitCode = code;
  } finally {
    if (rt) cleanupRt(rt);
    try { rmSync(root, { recursive: true, force: true }); } catch { /* git objects may hold locks briefly; temp dir is disposable */ }
  }
}

main().catch((err) => {
  console.error('PROBE ERROR:', err);
  process.exit(1);
});
