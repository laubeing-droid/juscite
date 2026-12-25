#!/usr/bin/env node
// fetch-voice-model.mjs —— 语音模型出库后的拉取器（ADR：模型不随包，首次使用/测试时按
// SOURCE.json 登记的来源拉取并校验）。幂等：盘上已有且哈希吻合即跳过。
// 用法: node tools/fetch-voice-model.mjs [--quiet]
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, statSync, readFileSync, unlinkSync, renameSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const quiet = process.argv.includes('--quiet');
const dest = join(repo, 'plugins/dsh-engine/workspace/voice/models/zh_CN-huayan-medium.onnx');
const SOURCE = JSON.parse(readFileSync(join(repo, 'plugins/dsh-engine/workspace/voice/models/SOURCE.json'), 'utf8'));
const rev = SOURCE.revision;
const rel = SOURCE.files.find((x) => x.source_path.endsWith('.onnx')); // SOURCE.json 的 local_file 是占位符，按 source_path 取
const url = `https://huggingface.co/${SOURCE.repository.replace(/^https:\/\/huggingface\.co\//, '')}/resolve/${rev}/${rel.source_path}`;
const expectBytes = rel.bytes;
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const say = (m) => { if (!quiet) console.log('[fetch-voice-model] ' + m); };

if (existsSync(dest) && statSync(dest).size === expectBytes && sha(dest) === '9929917bf8cabb26fd528ea44d3a6699c11e87317a14765312420be230be0f3d') {
  say('已存在且校验吻合，跳过');
  process.exit(0);
}
mkdirSync(dirname(dest), { recursive: true });
const tmp = dest + '.part';
say('拉取 ' + url);
// curl 读环境代理（HTTPS_PROXY）；--fail 让 HTTP 错误变成退出码；-L 跟随 HF 重定向
let code = spawnSync('curl', ['-L', '--fail', '--retry', '2', '-o', tmp, url], { windowsHide: true, timeout: 600_000, stdio: ['ignore', 'ignore', 'pipe'] }).status;
if (code !== 0) {
  // 回退：execFileSync curl 同参（部分环境 PATH 行为不同）
  try { execFileSync('curl', ['-L', '--fail', '--retry', '2', '-o', tmp, url], { windowsHide: true, timeout: 600_000, stdio: ['ignore', 'ignore', 'pipe'] }); code = 0; } catch { code = 1; }
}
if (code !== 0 || !existsSync(tmp)) { try { if (existsSync(tmp)) unlinkSync(tmp); } catch { } console.error('[fetch-voice-model] 拉取失败（网络/代理）'); process.exit(1); }
if (statSync(tmp).size !== expectBytes) { console.error(`[fetch-voice-model] 字节数不符：${statSync(tmp).size} ≠ ${expectBytes}`); process.exit(1); }
const got = sha(tmp);
if (got !== '9929917bf8cabb26fd528ea44d3a6699c11e87317a14765312420be230be0f3d') { console.error('[fetch-voice-model] sha256 不符：' + got); process.exit(1); }
renameSync(tmp, dest);
say('完成：' + dest + '（sha256 吻合）');
