#!/usr/bin/env node
/** Additional boot artifact; original tsc dist and external dependencies stay intact.
 * node packaging/scripts/bundle-runtime-cli.mjs <staged-juscite> [--check]
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const esbuild = createRequire(new URL('../../shell-source/package.json', import.meta.url))('esbuild');
// PS01 候选构建审读登记（2026-12-14）：modules/support-diagnostics.js（P13-W32 引入，
// e81040a4）在启动图内用 import.meta.url 构造静态模块身份 URL（CPU 采样帧命名表，
// support-diagnostics.ts:59–66；无动态加载、无路径外泄），与既有四锚同类，准予改写。
// 审读登记（2026-12-26）：tools/local-command.js（#189 沙箱执行体引入，3d2ec61a6）用
// import.meta.url 定位 sibling 文件 sandbox_executor.py（external-sandbox 执行体，
// ADR 0001）；静态身份解析、无动态加载；juscite 整树在 unpack glob 内，打包态执行体
// 为盘上实文件，改写锚点语义（../dist/tools/）与 sibling 查找兼容，准予改写。
// Stage 4 split & S2-C8 review (2026-12-28): cli/serve-config.js (split from
// cli/serve-entry.js), host/dsh/staging.js (split from host/dsh/host.js), and
// mcp/bundled-stdio-rewrite.js (sibling MCP server entry lookup) use static
// import.meta.url / import.meta.dirname anchors identical to their parent modules.
const META_MODULES = new Set(['cli/serve-entry.js', 'cli/serve-config.js', 'host/dsh/host.js', 'host/dsh/staging.js', 'knowledge/text-extractor.js', 'mcp/bundled-stdio-rewrite.js', 'mcp/pkulaw-fallback-auth.js', 'modules/support-diagnostics.js', 'tools/local-command.js']);

/** Also accepts a temporary runtimeBuild/cli input and sibling bundle outfile.
 * write:false computes the exact same bytes without refreshing an installed artifact.
 */
export async function bundleRuntimeCli({ entryPoint, outfile, write = true }) {
  entryPoint = resolve(entryPoint); outfile = resolve(outfile);
  const compiledRoot = resolve(dirname(entryPoint), '..'), logicalMetaAnchors = [];
  const result = await esbuild.build({
    absWorkingDir: dirname(entryPoint), entryPoints: [entryPoint], outfile,
    bundle: true, packages: 'external', platform: 'node', target: 'node26',
    format: 'esm', treeShaking: false, metafile: true, sourcemap: false, write, logLevel: 'silent',
    plugins: [{ name: 'runtime-logical-meta', setup(build) {
      build.onLoad({ filter: /\.js$/ }, ({ path }) => {
        const module = relative(compiledRoot, path).replaceAll('\\', '/');
        if (module.startsWith('../')) throw new Error(`runtime boot input outside compiled root: ${module}`);
        let contents = readFileSync(path, 'utf8');
        if (contents.includes('import.meta.url') || contents.includes('import.meta.dirname')) {
          if (!META_MODULES.has(module)) throw new Error(`unreviewed runtime boot import.meta anchor: ${module}`);
          if (contents.includes('import.meta.dirname') && module !== 'cli/serve-entry.js' && module !== 'cli/serve-config.js') throw new Error(`unreviewed runtime boot dirname: ${module}`);
          const logical = './' + relative(dirname(outfile), path).replaceAll('\\', '/');
          // The CLI already imports dirname/fileURLToPath. Resolve every meta anchor from
          // its original dist module, even when this bundle lives beside dist.
          contents = contents.replaceAll('import.meta.dirname', 'dirname(fileURLToPath(import.meta.url))')
            .replaceAll('import.meta.url', `new URL(${JSON.stringify(logical)}, import.meta.url).href`);
          logicalMetaAnchors.push({ module, logical });
        }
        return { contents, loader: 'js', resolveDir: dirname(path) };
      });
    } }],
  });
  return { ...result, logicalMetaAnchors };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [runtimeDir, mode, ...extra] = process.argv.slice(2);
  if (!runtimeDir || (mode && mode !== '--check') || extra.length) throw new Error('usage: bundle-runtime-cli.mjs <staged-juscite> [--check]');
  const entryPoint = resolve(runtimeDir, 'dist/cli/serve-entry.js'), outfile = resolve(runtimeDir, 'boot/serve-entry.js');
  try {
    const result = await bundleRuntimeCli({ entryPoint, outfile, write: mode !== '--check' });
    if (mode === '--check' && !Buffer.from(result.outputFiles[0].contents).equals(readFileSync(outfile))) {
      throw new Error(`runtime_boot_stale: ${outfile}`);
    }
    console.log(`[runtime-boot] ${mode === '--check' ? 'fresh' : 'built'} ${outfile}; ${Object.keys(result.metafile.inputs).length} internal modules; ${result.logicalMetaAnchors.length} logical meta anchors`);
  } finally { esbuild.stop(); }
}
