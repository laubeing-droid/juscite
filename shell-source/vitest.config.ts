import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

// vitest 不读 electron.vite.config/tsconfig paths；@shared 别名在此显式对表
// （与 electron.vite.config.ts resolve.alias 同源，2026-11-24 补）。
export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
    },
  },
  test: {
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/cypress/**',
      '**/.{idea,git,cache,output,temp}/**',
      '**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build,eslint,prettier}.config.*',
      // pdf-text-order 符合性套件：随上游共享套件原样嵌入，规定跑法=node --test
      // （见文件头注释），在 vitest 下「No test suite found」。运行入口＝package.json
      // 的 test:pdf-text-order。
      'src/renderer/src/lib/pdf-text-order.test.ts',
    ],
  },
})
