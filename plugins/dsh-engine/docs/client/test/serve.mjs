// Test-only local fixture server; the product serves these assets through its existing shell build.
import { createServer } from 'node:http'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = resolve(root, 'test/output')
const onlyOffice = '<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/doc-worker/juscite-doc-worker-261205-v1.3.7/source/resources/onlyoffice'
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost')
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    if (request.method === 'POST' && /^\/save\/[a-z-]+\.docx$/.test(url.pathname)) {
      const chunks = []; for await (const chunk of request) chunks.push(chunk)
      await mkdir(output, { recursive: true }); await writeFile(resolve(output, url.pathname.slice(6)), Buffer.concat(chunks))
      response.end('saved'); return
    }
    // The original doc-worker onlyoffice-local-server uses these absolute SDK asset fallbacks.
    const directory = /^\/(onlyoffice|sdkjs|wasm|web-apps|assets|img|fonts|libs)\//.test(url.pathname) ? resolve(onlyOffice) : root
    const path = resolve(directory, '.' + decodeURIComponent(url.pathname.replace(/^\/onlyoffice/, '')))
    if (!path.startsWith(directory + sep)) { response.writeHead(404); response.end(); return }
    const bytes = await readFile(path)
    if (path.endsWith('.gz')) response.setHeader('Content-Encoding', 'gzip')
    response.writeHead(200, { 'content-type': mime[extname(path.replace(/\.gz$/, ''))] || 'application/octet-stream' }); response.end(bytes)
  } catch (error) { response.writeHead(404); response.end(error.message) }
}).listen(4178, '127.0.0.1', () => console.log('http://127.0.0.1:4178/test/editor.html'))
