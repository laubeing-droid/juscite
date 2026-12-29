#!/usr/bin/env node
// fetch-voice-model.mjs —— 语音模型出库后的拉取器（ADR：模型不随包，首次使用/测试时按
// SOURCE.json 登记的来源拉取并校验）。幂等：盘上已有且哈希吻合即跳过。
// 用法: node tools/fetch-voice-model.mjs [--quiet] [--data-dir <运行时数据目录>]
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, statSync, readFileSync, unlinkSync, renameSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const quiet = process.argv.includes('--quiet');
const index = process.argv.indexOf('--data-dir');
if (index !== -1 && (!process.argv[index+1] || process.argv[index+1].startsWith('--'))) throw Error('missing --data-dir value');
const sourceDir = join(repo, 'plugins/dsh-engine/workspace/voice/models');
const dir = index === -1 ? sourceDir : resolve(process.argv[index+1], 'voice', 'models');
const name = 'zh_CN-huayan-medium.onnx';
const dest = join(dir, name);
function installConfig() {
  const from = join(sourceDir, name + '.json'), to = dest + '.json';
  if (!existsSync(to)) copyFileSync(from, to);
  if (!readFileSync(to).equals(readFileSync(from))) throw Error('Piper 配置与版本不符，请先备份本地配置');
}
const SOURCE = JSON.parse(readFileSync(join(repo, 'plugins/dsh-engine/workspace/voice/models/SOURCE.json'), 'utf8'));
const rev = SOURCE.revision;
const rel = SOURCE.files.find((x) => x.source_path.endsWith('.onnx')); // SOURCE.json 的 local_file 是占位符，按 source_path 取
const url = `https://huggingface.co/${SOURCE.repository.replace(/^https:\/\/huggingface\.co\//, '')}/resolve/${rev}/${rel.source_path}`;
const expectBytes = rel.bytes;
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const say = (m) => { if (!quiet) console.log('[fetch-voice-model] ' + m); };

if (existsSync(dest) && statSync(dest).size === expectBytes && sha(dest) === '9929917bf8cabb26fd528ea44d3a6699c11e87317a14765312420be230be0f3d') {
  installConfig();
  say('已存在且校验吻合，跳过');
  process.exit(0);
}
mkdirSync(dirname(dest), { recursive: true });
if (existsSync(dest)) throw Error('模型与版本不符，请先备份本地文件');
installConfig();
const tmp = dest + '.part.' + process.pid;
say('拉取 ' + url);
// curl 读环境代理（HTTPS_PROXY）；--fail 让 HTTP 错误变成退出码；-L 跟随 HF 重定向
try {
  const {status} = spawnSync('curl', ['-L', '--fail', '--retry', '2', '-o', tmp, url], { windowsHide: true, timeout: 600_000, stdio: 'ignore' });
  if (status !== 0) throw Error('模型下载失败，请检查网络或代理');
  if (statSync(tmp).size !== expectBytes || sha(tmp) !== '9929917bf8cabb26fd528ea44d3a6699c11e87317a14765312420be230be0f3d')
    throw Error('模型字节数或 SHA-256 不符');
  renameSync(tmp, dest);
} finally {
  if (existsSync(tmp)) unlinkSync(tmp);
}
say('完成：' + dest + '（sha256 吻合）');
