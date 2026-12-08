// One-line delegate to the shared builder (公共准备 PREP-01, DSH-CLIENT-INSTALL-01).
// The old concatenation of two independent ModuleLoader registrations is gone:
// one source entry (workspace-client.js importing video-client.js) builds one
// classic factory via packaging/scripts/build-dsh-client.mjs.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url))
const builder = fileURLToPath(new URL('../../../../packaging/scripts/build-dsh-client.mjs', import.meta.url))
const result = spawnSync(process.execPath, [builder,
  'plugins/dsh-engine/workspace/client/workspace-client.js',
  '@juscite/dsh-workspace/client',
  'plugins/dsh-engine/workspace/client/index.js',
], { stdio: 'inherit', cwd: repoRoot })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
