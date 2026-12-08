import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
let canvas
try { canvas = require('@napi-rs/canvas') }
catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error
  // Source checkout: runtime owns the existing native dependencies. Installed packages resolve above.
  canvas = createRequire(new URL('../../../../runtime/package.json', import.meta.url))('@napi-rs/canvas')
}
export const { createCanvas, loadImage } = canvas
