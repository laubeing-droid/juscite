// list out/renderer assets inside the packaged asar
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKSPACE_ROOT = fileURLToPath(new URL('../../../..', import.meta.url));
const require = createRequire(join(WORKSPACE_ROOT, '.tools', 'package.json'));
const asar = require('@electron/asar');
const l = asar.listPackage(process.argv[2], { isPack: false })
  .filter((p) => p.replaceAll('\\', '/').includes('out/renderer'));
console.log(l.join('\n'));
