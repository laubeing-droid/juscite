// serve-fake-kernel.js — 被复制为 <dataDir>/opencode-runtime/config/serve。
// sidecar spawn 是 `node serve --hostname 127.0.0.1 --port N`，cwd=config 目录，
// node 主模块解析先试 cwd 下精确文件名 'serve' → 命中本脚本。
// 行为：立刻向 stderr 写一组凭据形态 marker（单 chunk，无后续覆盖），
// 起 HTTP 服务但 /global/health 恒 healthy:false（让 waitReady 走满 30s 超时），
// 45s 后自杀（防孤儿进程占端口）。
const lines =
  (process.env.RECHECK_REDACT_SET ?? 'A') === 'A'
    ? [
        'KEY=BARESHAPEaaaaaaaaaaaaaaaaaaaa12',
        'key 0123456789abcdef.zhipushape1234',
        '?apikey=URLSHAPEaaaaaaaaaaaaaaaa12',
      ]
    : [
        '"api_key":"JSONSHAPEaaaaaaaaaaaa12"',
        'Bearer BEARERSHAPEaaaaaaaaaaaa12',
        'sk-PREFIXSHAPEaaaaaaaaaaaa12',
      ];
process.stderr.write(lines.join('\n') + '\n');

const port = Number(process.argv[process.argv.indexOf('--port') + 1] ?? 0);
if (port) {
  require('node:http')
    .createServer((req, res) => {
      if (req.url === '/global/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"healthy":false,"version":"fake"}');
      } else {
        res.writeHead(404);
        res.end('{}');
      }
    })
    .listen(port, '127.0.0.1');
}
setTimeout(() => process.exit(0), 45000).unref?.();
setInterval(() => {}, 30000);
