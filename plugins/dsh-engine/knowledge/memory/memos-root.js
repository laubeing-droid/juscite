import { existsSync } from 'node:fs';

// Sources keep the original vendor layout. The installer stages this subtree
// at knowledge/mem to leave room for the Windows temporary extraction path.
const source = new URL('../upstream/MemOS/', import.meta.url);
export const memosRoot = existsSync(new URL('package.json', source)) ? source : new URL('../mem/', import.meta.url);
