// b0r2-neutralize-display-copy.mjs — ISSUES-03 关账（组装树字符串处理，
// 同 neutralize-legacy-names.mjs 手法：有序、字面、逐条计数，零匹配即抛错）。
//
// 范围 = 用户可见品牌文案里的小写「juscite」→「Juscite」；不动任何内部标识符
// （settings 键 agents.juscite、日志前缀 [juscite]、数据目录 ~/.juscite、
//  协议头 x-juscite-secret、CLI 命令引用 `juscite serve`、LLM 提示词、
//  文件路径/包名/channel id 等保持原样——大小写改动会破坏运行时语义）。
// 壳源 bundle（shell-source）不动；本脚本只处理组装树 asar-src。
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'out', 'asar-src');

// [file, [[before, after, note], ...]] — 同文件内长串在前（防子串先行命中）。
const PLAN = [
  [
    'out/renderer/assets/index-BefzolHz.js',
    [
      // ---- 中文文案块 ----
      ['const appName = "juscite";', 'const appName = "Juscite";', 'zh 品牌名（侧栏/设置页头部）'],
      ['const windowsMenuAbout = "关于 juscite";', 'const windowsMenuAbout = "关于 Juscite";', 'zh 关于菜单'],
      ['const windowsMenuAboutMessage = "juscite\\n版本 {{version}}";', 'const windowsMenuAboutMessage = "Juscite\\n版本 {{version}}";', 'zh 关于弹窗文案'],
      ['const guiUpdateChecking = "正在检查 juscite 更新…";', 'const guiUpdateChecking = "正在检查 Juscite 更新…";', 'zh 更新检查中（长串优先）'],
      ['const guiUpdateCheckFailed = "无法检查 juscite 更新";', 'const guiUpdateCheckFailed = "无法检查 Juscite 更新";', 'zh 更新检查失败'],
      ['const guiUpdate = "juscite 更新";', 'const guiUpdate = "Juscite 更新";', 'zh 侧栏更新菜单标题（ISSUES-03 点名位）'],
      ['const guiUpdateDesc = "从所选发布渠道检查 juscite 新版本，并可在应用内下载和安装。";', 'const guiUpdateDesc = "从所选发布渠道检查 Juscite 新版本，并可在应用内下载和安装。";', 'zh 更新描述'],
      ['const turnCompleteNotificationTitle = "juscite 回复已完成";', 'const turnCompleteNotificationTitle = "Juscite 回复已完成";', 'zh 通知标题'],
      ['const runtimeOfflineHeroKicker = "juscite 内置智能体";', 'const runtimeOfflineHeroKicker = "Juscite 内置智能体";', 'zh 离线页 kicker'],
      ['const runtimeOfflineHeroTitle = "juscite 正在唤醒本地智能体";', 'const runtimeOfflineHeroTitle = "Juscite 正在唤醒本地智能体";', 'zh 离线页标题'],
      ['const runtimeBinaryNotInstalled = "未找到 Juscite 可执行文件。请在 juscite 目录运行 npm install 以下载 CLI，或在设置中填写 Juscite 二进制路径。";', 'const runtimeBinaryNotInstalled = "未找到 Juscite 可执行文件。请在 Juscite 目录运行 npm install 以下载 CLI，或在设置中填写 Juscite 二进制路径。";', 'zh 目录指称（散文）'],
      ['const runtimeMissingApiKey = "尚未配置模型服务 API Key。请先打开设置填写，然后 juscite 才能自动启动本地运行时。";', 'const runtimeMissingApiKey = "尚未配置模型服务 API Key。请先打开设置填写，然后 Juscite 才能自动启动本地运行时。";', 'zh 品牌主语'],
      ['const runtimeAuthRequired = "本地运行时要求 Bearer Token 才能访问会话接口。请在设置中填写运行时令牌，或重启 juscite 让它重新管理本地运行时。";', 'const runtimeAuthRequired = "本地运行时要求 Bearer Token 才能访问会话接口。请在设置中填写运行时令牌，或重启 Juscite 让它重新管理本地运行时。";', 'zh 品牌主语'],
      ['const workspacePickerNeedsRestart = "目录选择器还没在当前应用进程里生效。请重启 juscite 后再试一次。";', 'const workspacePickerNeedsRestart = "目录选择器还没在当前应用进程里生效。请重启 Juscite 后再试一次。";', 'zh 重启提示'],
      ['const writeImageRestartRequired = "图片预览通道尚未注册。请完全退出并重启 juscite 后再试。";', 'const writeImageRestartRequired = "图片预览通道尚未注册。请完全退出并重启 Juscite 后再试。";', 'zh 重启提示'],
      ['const shortcutQuitDesc = "退出 juscite。";', 'const shortcutQuitDesc = "退出 Juscite。";', 'zh 快捷键说明'],
      ['const clawEnabledDesc = "开启后，飞书 / Lark 手机桥接和本地 IM webhook 可以在后台运行；关闭后不会影响 juscite 内的普通聊天。";', 'const clawEnabledDesc = "开启后，飞书 / Lark 手机桥接和本地 IM webhook 可以在后台运行；关闭后不会影响 Juscite 内的普通聊天。";', 'zh 手机连接说明'],
      ['const clawMasterSwitchHint = "开启后会运行定时任务、飞书 / Lark 桥接和本地 IM webhook；不会影响 juscite 内的普通聊天";', 'const clawMasterSwitchHint = "开启后会运行定时任务、飞书 / Lark 桥接和本地 IM webhook；不会影响 Juscite 内的普通聊天";', 'zh 手机连接提示'],
      ['const clawDefaultWorkspaceHint = "来自 juscite 当前工作目录";', 'const clawDefaultWorkspaceHint = "来自 Juscite 当前工作目录";', 'zh 工作目录来源'],
      ['const clawDefaultWorkspaceDesc = "留空则使用 juscite 的默认工作目录；每个手机连接仍然可以单独覆盖。";', 'const clawDefaultWorkspaceDesc = "留空则使用 Juscite 的默认工作目录；每个手机连接仍然可以单独覆盖。";', 'zh 默认工作目录说明'],
      ['const clawDefaultWorkspaceReset = "使用 juscite 默认";', 'const clawDefaultWorkspaceReset = "使用 Juscite 默认";', 'zh 重置按钮'],
      ['const clawWebhookSubtitle = "juscite 会直接连接已绑定的飞书 / Lark 应用；同时也保留一个本地 webhook，供外部 relay 接入。";', 'const clawWebhookSubtitle = "Juscite 会直接连接已绑定的飞书 / Lark 应用；同时也保留一个本地 webhook，供外部 relay 接入。";', 'zh webhook 说明'],
      ['const connectPhoneTitle = "用手机连接你的 juscite";', 'const connectPhoneTitle = "用手机连接你的 Juscite";', 'zh 手机连接标题'],
      ['const connectPhoneCredentialSecurity = "凭证仅保存在本机 juscite 配置中，用于建立平台长连接。";', 'const connectPhoneCredentialSecurity = "凭证仅保存在本机 Juscite 配置中，用于建立平台长连接。";', 'zh 凭证说明'],
      ['const connectPhonePreviewInput = "发送给 juscite";', 'const connectPhonePreviewInput = "发送给 Juscite";', 'zh 发送预览占位'],
      ['const clawAddImGuideWechat1 = "微信扫码由 juscite 的微信登录服务生成，二维码对应真实的微信登录授权流程。";', 'const clawAddImGuideWechat1 = "微信扫码由 Juscite 的微信登录服务生成，二维码对应真实的微信登录授权流程。";', 'zh 微信扫码说明'],
      ['const pluginMcpGuiScheduleTitle = "juscite 定时任务";', 'const pluginMcpGuiScheduleTitle = "Juscite 定时任务";', 'zh 插件名显示'],
      ['const desktopOpenAtLoginDesc = "登录系统后自动启动 juscite。";', 'const desktopOpenAtLoginDesc = "登录系统后自动启动 Juscite。";', 'zh 开机自启说明'],
      // ---- 英文文案块 ----
      ['const appName$1 = "juscite";', 'const appName$1 = "Juscite";', 'en 品牌名'],
      ['const windowsMenuAbout$1 = "About juscite";', 'const windowsMenuAbout$1 = "About Juscite";', 'en 关于菜单'],
      ['const windowsMenuAboutMessage$1 = "juscite\\nVersion {{version}}";', 'const windowsMenuAboutMessage$1 = "Juscite\\nVersion {{version}}";', 'en 关于弹窗'],
      ['Normal juscite chats are unaffected.', 'Normal Juscite chats are unaffected.', 'en 手机连接说明'],
      ['does not affect normal juscite chats', 'does not affect normal Juscite chats', 'en 手机连接提示（clawMasterSwitchHint 小写 normal 变体）'],
      ['const clawDefaultWorkspaceHint$1 = "From the juscite working directory";', 'const clawDefaultWorkspaceHint$1 = "From the Juscite working directory";', 'en 工作目录来源'],
      ['const clawWebhookSubtitle$1 = "juscite connects directly to bound Feishu / Lark apps', 'const clawWebhookSubtitle$1 = "Juscite connects directly to bound Feishu / Lark apps', 'en webhook 说明'],
      ['const connectPhoneTitle$1 = "Use your phone to connect juscite";', 'const connectPhoneTitle$1 = "Use your phone to connect Juscite";', 'en 手机连接标题'],
      ['Credentials are stored only in local juscite settings', 'Credentials are stored only in local Juscite settings', 'en 凭证说明'],
      ['const connectPhonePreviewInput$1 = "Send to juscite";', 'const connectPhonePreviewInput$1 = "Send to Juscite";', 'en 发送预览'],
      ['WeChat scanning is generated by juscite\'s WeChat login service', 'WeChat scanning is generated by Juscite\'s WeChat login service', 'en 微信扫码说明'],
      ['const pluginMcpGuiScheduleTitle$1 = "juscite Schedule";', 'const pluginMcpGuiScheduleTitle$1 = "Juscite Schedule";', 'en 插件名显示'],
      ['const turnCompleteNotificationTitle$1 = "juscite reply complete";', 'const turnCompleteNotificationTitle$1 = "Juscite reply complete";', 'en 通知标题'],
      ['in the juscite folder to fetch it', 'in the Juscite folder to fetch it', 'en CLI 缺失提示（散文）'],
      ['before juscite can start the local runtime', 'before Juscite can start the local runtime', 'en API Key 提示'],
      ['restart juscite so it can manage the local runtime again', 'restart Juscite so it can manage the local runtime again', 'en token 提示'],
      ['The directory picker is not active in the current app process yet. Restart juscite and try again.', 'The directory picker is not active in the current app process yet. Restart Juscite and try again.', 'en 重启提示'],
      ['The image preview channel is not registered yet. Quit and restart juscite, then try again.', 'The image preview channel is not registered yet. Quit and restart Juscite, then try again.', 'en 重启提示'],
      ['const runtimeOfflineHeroKicker$1 = "juscite agent core";', 'const runtimeOfflineHeroKicker$1 = "Juscite agent core";', 'en 离线页 kicker'],
      ['const runtimeOfflineHeroTitle$1 = "juscite is waking the local agent";', 'const runtimeOfflineHeroTitle$1 = "Juscite is waking the local agent";', 'en 离线页标题'],
      ['children: "Loading juscite..."', 'children: "Loading Juscite..."', 'en 加载态（JSX 内联）'],
      ['const shortcutQuitDesc$1 = "Quit juscite.";', 'const shortcutQuitDesc$1 = "Quit Juscite.";', 'en 快捷键说明'],
      ['Leave this empty to use the juscite default working directory', 'Leave this empty to use the Juscite default working directory', 'en 默认工作目录说明'],
      ['const clawDefaultWorkspaceReset$1 = "Use juscite default";', 'const clawDefaultWorkspaceReset$1 = "Use Juscite default";', 'en 重置按钮'],
      ['const desktopOpenAtLoginDesc$1 = "Start juscite automatically after you sign in.";', 'const desktopOpenAtLoginDesc$1 = "Start Juscite automatically after you sign in.";', 'en 开机自启说明'],
    ],
  ],
  [
    'out/renderer/assets/Workbench-D3nPo2ps.js',
    [
      ['return "任务仍在处理，juscite 会继续刷新结果。";', 'return "任务仍在处理，Juscite 会继续刷新结果。";', 'zh 调研结果提示（name:"juscite" agent 标识符与 BUILD_PLAN_INTRO 提示词不动）'],
    ],
  ],
  [
    'out/main/index.cjs',
    [
      ['const APP_PRODUCT_NAME = "juscite";', 'const APP_PRODUCT_NAME = "Juscite";', '托盘 tooltip/通知标题/mac 菜单/错误弹窗标题显示名（Windows FS 大小写不敏感，userData 物理目录不变）'],
      ['"Auto-reported error (juscite)."', '"Auto-reported error (Juscite)."', '错误上报题头'],
      ['markdown: `**From juscite**', 'markdown: `**From Juscite**', 'IM 桥接引用卡'],
      ['markdown: { title: "juscite", text: replyText }', 'markdown: { title: "Juscite", text: replyText }', '钉钉回复卡标题'],
      ['Reinstall juscite or rebuild with the WeChat channel package bundled.', 'Reinstall Juscite or rebuild with the WeChat channel package bundled.', '微信组件缺失错误（双处同文）'],
      ['message: "已连接过此 juscite，无需重复连接。"', 'message: "已连接过此 Juscite，无需重复连接。"', '微信连接状态文案'],
      ['message: "已将此 juscite 连接到微信。"', 'message: "已将此 Juscite 连接到微信。"', '微信连接状态文案'],
      ['`juscite webhook HTTP ${res.status}`', '`Juscite webhook HTTP ${res.status}`', 'webhook 错误信息'],
      ['creator: "juscite"', 'creator: "Juscite"', 'docx 元数据 creator（文档属性可见，3 处同文）'],
      ['description: `juscite 生成的${options.templateName}`', 'description: `Juscite 生成的${options.templateName}`', 'docx 元数据描述'],
    ],
  ],
];

const lines = [];
let total = 0;
for (const [rel, rules] of PLAN) {
  const file = join(root, rel);
  let data = readFileSync(file, 'utf8');
  for (const [before, after, note] of rules) {
    const n = data.split(before).length - 1;
    if (n === 0) {
      // 幂等：上轮已写入（before 消失且 after 在位）视为已满足
      const done = data.split(after).length - 1;
      if (done > 0) { lines.push(`${rel}\tALREADY(${done})\t${before.slice(0, 60)}`); continue; }
      throw new Error(`ZERO MATCH: ${rel} :: ${before}`);
    }
    if (before === 'Reinstall juscite or rebuild with the WeChat channel package bundled.' && n !== 2) {
      throw new Error(`COUNT!=2 for WeChat missing copy: ${n}`);
    }
    if (before === 'creator: "juscite"' && n !== 3) {
      throw new Error(`COUNT!=3 for docx creator: ${n}`);
    }
    data = data.split(before).join(after);
    total += n;
    lines.push(`${rel}\t${n}\t${before.slice(0, 60)}\t->\t${after.slice(0, 60)}\t(${note})`);
  }
  writeFileSync(file, data, 'utf8');
  lines.push(`${rel}\tWRITTEN`);
}
console.log(lines.join('\n'));
console.log(`TOTAL_REPLACEMENTS=${total}`);
