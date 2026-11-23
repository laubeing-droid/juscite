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
})
