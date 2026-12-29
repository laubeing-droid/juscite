import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

/**
 * B0-R7 批3a：渲染层源码并入后的 electron-vite 构建链（仅 renderer 段）。
 *
 * WHY renderer-only: 本壳 src/main + src/preload 走既有 tsc + build-preload 链
 * （gate.ps1 shellbuild 步），不在 electron-vite 内重复构建——这里只定义 renderer
 * 段，electron-vite 对未定义的段跳过。别名/插件与 0.3.34 参照源仓
 * electron.vite.config.ts 的 renderer 段保持一致；参照仓主进程构建的
 * UPDATE_URL define 不适用本壳（壳主进程已源码化）。
 */
function copyPdfJsAssetsPlugin() {
  return {
    name: 'copy-pdfjs-assets',
    closeBundle(): void {
      const targetRoot = resolve('out/renderer/pdfjs')
      mkdirSync(targetRoot, { recursive: true })
      cpSync(resolve('node_modules/pdfjs-dist/cmaps'), resolve(targetRoot, 'cmaps'), {
        recursive: true,
        force: true
      })
      cpSync(resolve('node_modules/pdfjs-dist/standard_fonts'), resolve(targetRoot, 'standard_fonts'), {
        recursive: true,
        force: true
      })
    }
  }
}

function docsEditorAssetsPlugin() {
  const source = resolve('../plugins/dsh-engine/docs/client/vendor')
  const copy = (root: string): void => {
    if (!existsSync(source)) throw new Error('DOCX editor vendor assets are missing: ' + source)
    mkdirSync(root, { recursive: true })
    // This ignored directory belongs to the build. Copying over it leaves deleted editor assets live.
    rmSync(root, { recursive: true, force: true })
    cpSync(source, root, { recursive: true, force: true })
  }
  return {
    name: 'docs-editor-assets',
    buildStart(): void { copy(resolve('public/dsh/docs')) }
  }
}

export default defineConfig({
  renderer: {
    publicDir: resolve('public'),
    server: {
      proxy: {
        '/api': 'http://127.0.0.1:5100',
        '/result': 'http://127.0.0.1:5100'
      }
    },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react(), copyPdfJsAssetsPlugin(), docsEditorAssetsPlugin()]
  }
})
