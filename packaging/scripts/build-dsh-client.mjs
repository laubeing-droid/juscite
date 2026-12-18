/** Reuse esbuild already used by the shell; build-only, no runtime loader. */
import { createRequire } from 'node:module'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
// In product: packaging/scripts/build-dsh-client.mjs -> existing shell toolchain.
const repositoryRoot = process.env.JUSCITE_BUILD_REPO || resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { build } = createRequire(resolve(repositoryRoot, 'shell-source/package.json'))('esbuild')
// P06-W51：客户端源可内联 shell 已有依赖（react-markdown/remark-gfm/lucide-react 在原
// DSH clientBundle 由 shell 依赖提供）；esbuild 不读 NODE_PATH 从入口目录上溯，显式给
// shell-source/node_modules 作为 nodePaths（仅补充解析路径，不改变既有 external/产物形态）。
const shellNodeModules = resolve(repositoryRoot, 'shell-source/node_modules')
// P02-W58（A0816）：react-dom 的 external 会连带子路径；仅把 react-dom/server.browser
// 显式解析回 shell-source 静态内联（React 仍走宿主 external 同实例，react-dom/client 等不变）。
const inlineServerBrowser = {
  name: 'inline-react-dom-server-browser',
  setup(build) {
    build.onResolve({ filter: /^react-dom\/server\.browser$/ }, () => ({ path: resolve(shellNodeModules, 'react-dom/server.browser.js') }))
  }
}
export async function buildPluginClient(entry, id, destination) {
  const result = await build({
    entryPoints: [resolve(entry)], outfile: resolve(destination), bundle: true, write: false,
    format: 'cjs', platform: 'browser', target: 'es2022', jsx: 'automatic', splitting: false,
    nodePaths: [shellNodeModules],
    external: ['react', 'react/jsx-runtime', 'react-dom', 'qrcode.react', 'juscite/mermaid'],
    define: { 'process.env.NODE_ENV': JSON.stringify('production'), 'import.meta.env.MODE': JSON.stringify('production'), 'import.meta.env': JSON.stringify({ MODE: 'production' }) },
    loader: { '.txt': 'text', '.png': 'dataurl', '.jpg': 'dataurl', '.jpeg': 'dataurl', '.gif': 'dataurl', '.svg': 'dataurl', '.woff2': 'dataurl' },
    minify: false, metafile: true, plugins: [inlineServerBrowser],
  })
  const js = result.outputFiles.find(f => f.path.endsWith('.js')).text
  const css = result.outputFiles.filter(f => f.path.endsWith('.css')).map(f => f.text).join('\n')
  const cssLifecycle = css ? `const __apply=__plugin.apply;__plugin.apply=function(ctx){ctx.effect(()=>{const style=document.createElement('style');style.dataset.plugin=${JSON.stringify(id)};style.textContent=${JSON.stringify(css)};document.head.appendChild(style);return()=>style.remove()},undefined,'application');return __apply?.call(this,ctx)};` : ''
  const script = `window.__ModuleLoader__.load({id:${JSON.stringify(id)},factory:(require)=>{var module={exports:{}},exports=module.exports;
${js}
const __plugin=module.exports.default??module.exports;${cssLifecycle}return __plugin;}});
`
  await mkdir(dirname(resolve(destination)), { recursive: true })
  await writeFile(destination, script)
  return { inputs: Object.keys(result.metafile.inputs), output: resolve(destination), cssInlined: Boolean(css), external: ['react', 'react/jsx-runtime', 'react-dom', 'qrcode.react', 'juscite/mermaid'] }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [entry,id,destination] = process.argv.slice(2)
  if (!entry || !id || !destination) throw new Error('node build-dsh-client.mjs <entry> <module-id> <output>')
  console.log(JSON.stringify(await buildPluginClient(entry,id,destination)))
}
