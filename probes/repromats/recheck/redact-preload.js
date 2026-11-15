// redact-preload.js — 经 NODE_OPTIONS=--require 注入"假内核"进程（argv[1]==='serve'）。
// 在 runtime 主进程里 argv[1] 是 serve-entry.js 路径，本脚本自动 no-op。
// marker 在 'exit' 钩子里写：排在 node 主模块报错之后 → 成为 stderr 最后一个
// chunk（sidecar.lastError 每 chunk 整体覆盖，只留最后一个）。可观测窗口是
// waitReady 报文里的 slice(-300)，故每集 marker 总长控制在 ~270 字符内。
// 集选择：RECHECK_REDACT_SET=A（预测漏网形态）/ B（现行正则应命中形态）。
if (process.argv[1] === 'serve') {
  process.on('exit', () => {
    const set = process.env.RECHECK_REDACT_SET ?? 'A';
    const lines =
      set === 'A'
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
  });
}
