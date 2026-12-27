/**
 * Early userData path boot seam (#191 anti-regression).
 *
 * MUST stay free of third-party imports (only `electron`, `node:*`, and
 * `./data-root.js` which itself has zero third-party deps) and MUST be the
 * very first import in `shell-source/src/main/index.ts`.
 *
 * This guarantees `app.setPath('userData', ...)` executes BEFORE any
 * third-party CJS `require()` (`zod`, `semver`, `node-pty`, etc.), so even if
 * a future top-level module load throws on cold start, Chromium helper
 * processes will never fall back to and pollute the real `%APPDATA%\Juscite`
 * profile.
 */
import { app } from 'electron';
import { homedir } from 'node:os';
import { basename } from 'node:path';
import { resolveDataRoot, type DataRoot } from './data-root.js';

// B0-R3 probe seam: a named env override pins userData to a synthetic profile
// so keychain-migration probes run against a temp dir and NEVER touch the real
// `%APPDATA%` profile. Production is unaffected (variable unset).
const userDataOverride = process.env['JUSCITE_USER_DATA_DIR']?.trim();

// C5 数据隔离第一层（port-plan §5.4.2）：0.3.0 唯一根 <appData>\<壳名>\v0.3\，
// userData 落 root\shell、runtime 落 root\runtime。旧缝 JUSCITE_USER_DATA_DIR
// 语义不变（只钉 userData，根治理整体跳过，B0-R3 类探针零回归）。
const defaultUserData = app.getPath('userData'); // must read BEFORE any setPath
export const dataRoot: DataRoot = resolveDataRoot({
  appDataPath: app.getPath('appData'),
  userDataBaseName: basename(defaultUserData),
  homePath: homedir(),
  env: process.env
});
if (userDataOverride) app.setPath('userData', userDataOverride);
else app.setPath('userData', dataRoot.shellDir);
