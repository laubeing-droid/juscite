/**
 * The shell's single source of truth for its IPC surface.
 *
 * Reversed from `packaging/out/asar-src/out/preload/index.cjs` (186 lines) at
 * B0-R. Counts are pinned by tests and by the reverse log:
 *   - 112 unique invoke channels
 *   - 7 event (main -> renderer) channels
 *
 * Adding, renaming, or removing a channel is a contract change: it must appear
 * in docs/shell-reverse-log-20261117.md and in the preload allow-list below.
 *
 * 退役注记（2026-11-24 #100，业主终裁砍除 A04 ChatGPT/Codex 登录面）：
 * codex:auth-status/-login/-logout 三通道随 runtime /v1/runtime/auth/* 面
 * 整体退役（原在白名单第 19-21 位；112→109，历史计数不回改）。
 *
 * 增补注记（2026-11-24 #97，全局离线开关）：airplane:get/set 两通道（跑路版
 * A26 交互正本同名校，FULL-PORT-LEGACY.md A26 行）接入 runtime M21 出站闸
 * 既有路由 /v1/juscite.airplane.gate/state（GET/READ + POST/WRITE，零新路由，
 * I-1 不动）；白名单实数 96→98（112=0.2.0 原件史额，历次退役后现行 96，
 * #100 注记沿用票面史口径），LEDGER 随票重出。
 *
 * 退役注记（2026-11-24 #103，业主终裁 D04 旧导出按钮砍除）：legal-research:export-word /
 * document:export-markdown 两通道退役——壳 main 从无 handler（B0-R1a 响亮
 * not_implemented 桩），按钮=四 UI 入口（文书 Word/MD + 研究 Word/MD）随批
 * 清零；新导出承接=buildDocx（#20 docs 管线）+富文本复制（#91），两通道原样
 * 不动。白名单 95→93（95=#116 D08 三通道退役后实数；#97 注记所记 98 为其时
 * 史额，#116 未随批改注）。
 *
 * 退役注记（2026-11-26 #133，业主实测桩错拍板砍除插件页「分类推荐」区，
 * 铁律 2「技能市场不建」）：技能市场两桩通道（:list / :install）退役——
 * 壳 main 从无 handler（B0-R1a 响亮 not_implemented 桩），渲染端推荐区
 * UI 随批清零；技能供给走既有 install_skill 渠道声明契约链。
 * 白名单 93→91（93=#103 D04 两通道退役后实数）。
 */

/** All invoke channels the renderer may call, in the original preload order. */
export const INVOKE_CHANNELS = [
  'settings:get',
  'settings:set',
  'app:cache:state',
  'app:cache:clear',
  'app:bundled-notices',
  'app:audit-action',
  'runtime:request',
  'runtime:reconnect',
  // #97 全局离线开关（2026-11-24）：跑路版 A26 交互正本通道名，代理 runtime
  // M21 出站闸既有 state 路由（持久真源=模块库，壳零第二份持久化）。
  'airplane:get',
  'airplane:set',
  'data-compliance:status',
  'data-compliance:request',
  'data-compliance:submit',
  'data-compliance:download-file',
  'upstream:models',
  'upstream:models-for-endpoint',
  'mcp-oauth:start',
  'mcp-oauth:cancel',
  'schedule:status',
  'schedule:task:run',
  'claw:im-install:qrcode',
  'claw:im-install:poll',
  'workspace:pick-directory',
  'local-calendar:list',
  'local-calendar:read-window',
  'skill:list',
  'skill:read-file',
  'skill:save-file',
  'skill:import',
  // #133 清退（2026-11-26）：技能市场两桩通道（:list / :install）已移除
  // （原在 skill:import 与 skill:open-root 之间）。
  'skill:open-root',
  'deepseek:config:read',
  'anonymizer:configuration:get',
  'anonymizer:configuration:set',
  'anonymizer:configuration:pick-directory',
  'deepseek:config:write',
  'mcp:install-optional-package',
  'deepseek:config:open-dir',
  // 【批6-04（issue #18）H3 退役注记：git:branches / git:switch-branch /
  // git:create-and-switch-branch 三通道已移除（业主圈定砍，issue #7 评论
  // 7046232837，2026-11-21）。】
  'editor:list',
  'editor:open-path',
  'file:list-workspace-directory',
  'file:resolve-workspace',
  'file:read-workspace',
  'file:read-workspace-binary',
  'file:read-workspace-image',
  'file:write-workspace',
  'file:create-workspace',
  'file:create-workspace-directory',
  'file:save-workspace-clipboard-image',
  'file:save-workspace-file-as',
  'clipboard:read-image',
  'file:rename-workspace-entry',
  'file:delete-workspace-entry',
  'file:watch-workspace',
  'file:unwatch-workspace',
  'write:export',
  'docs:download-zip',
  'write:copy-rich-text',
  'write:inline-completion',
  // #116 D08 死按钮清退（2026-11-24）：document:generate / templates:learn /
  // templates:generate 三通道退役——壳 main 从无 handler（B0-R1a 响亮 not_implemented
  // 桩），能力经 docs 插件 learn_template/模板库既有链承接（plugin 工具面）。
  'templates:list',
  'templates:save',
  // B0-R1b R3（#165 S5 批尾）：templates:save-source 通道随壳本地 DOCX 侧车退役
  // （原件上传链保留走 docs；旧用户数据文件留存）。
  'templates:delete',
  'document:material:extract',
  'history:list',
  'history:get',
  'history:save',
  'history:delete',
  'history:clear',
  'write:inline-completion-debug:list',
  'write:inline-completion-debug:clear',
  'runtime:sse:start',
  'runtime:sse:stop',
  'claw:channel:mirror',
  'claw:task:create-from-text',
  // P08-W01 D016：「从文本创建定时任务」零调用死通道已删；能力由
  // schedule-links 定时任务页签/工具（scheduled-jobs/create）真实提供。
  'desktop:command',
  'zoom:get',
  'quick-entry:ack',
  'shell:open-external',
  'shell:open-path',
  'notification:turn-complete',
  'app:version',
  'gui:update-state',
  'gui:update-check',
  'gui:update-download',
  'gui:update-install',
  'log:error',
  'log:get-path',
  'log:open-dir',
  'ima:auth-status',
  'ima:auth-login',
  'ima:auth-relogin',
  'ima:auth-logout',
  'ima:get-config',
  'ima:get-mcp-config',
  'ima:auth-refresh',
  'native-window:command',
  // 【批6-04（issue #18）J3 退役注记：yuandian/wk/tyc/qcc :open-console 四
  // 通道死桩（无 handler 的 D 桩）已移除（业主圈定砍，issue #7 评论
  // 7046232837，2026-11-21）；数据源能力走官方 MCP（mcp-center 目录已预置
  // qcc/pkulaw/yuandian，tyc 由 #17 补录，wk 业主不要）。pkulaw 4 通道属
  // J2 行另账。ima 7 通道属 J1 记账行，原样保留。】
  // 【批6-02（issue #16）白名单诊断包：collect=清单页预览（白名单闭集文档），
  // export=选位置存 ZIP（断网可用，零外部上报）；替代 opencode 时代
  // error-report.config.json GitHub 自动上报（本票作废移除，不救不配 token）。】
  'diagnostics:collect',
  'diagnostics:profile',
  'diagnostics:export',
  'maintenance:state',
  'backup:action',
  // P13-W38 A0441：DeepSeek 余额快照（仅官方端点显式刷新；加密钥身份分键
  // 留存在主进程 userData，Key 原文不回 renderer/不写日志）。两通道白名单
  // 追加，CHANNEL_COUNTS +2。
  'balance:get',
  'balance:refresh',
  // P13-W45（U0026）：技能/工作流包本机导入的原生选件通道——main 进程
  // showOpenDialog（目录或 zip）只回传本机路径，不做安装业务。白名单追加，
  // CHANNEL_COUNTS +1。
  'skills:pick-install-source',
  // P13-W33（A0611）：多窗口新建（window:new）与按发送窗口写入关闭策略
  // （window:setCloseAction）。两通道白名单追加，CHANNEL_COUNTS +2。
  'window:new',
  'window:setCloseAction',
  // P11-W51（A0574/A0575/A0924/A0682）：授权与窗口三通道同源追加——
  // local-path:hint＝用户本轮输入的本地路径嗅探（服务端 FilesService containment，
  // 只回受控 JSON 候选，不读取/不上传/不切根）；workspace:hint-root＝页面建议路径
  // 的主进程 realpath+范围闸+OS 级确认入口（渲染层 confirmed 字段一律不跳过该框）；
  // window:close-dirty＝renderer 未保存编辑状态上报（关闭确认协调的唯一 dirty 事实源）。
  // 白名单追加，CHANNEL_COUNTS +3；EVENT_CHANNELS 不动（协调器对 renderer 的
  // 'tg:window:close-requested' 提示信号不进白名单事件面，关闭决定权在主进程）。
  'local-path:hint',
  'workspace:hint-root',
  'window:close-dirty',
  // P11-W52（A1036/A1076/A1077/A0933）：桌面输出与终端七通道同批追加——
  // terminal:start/write/resize/kill＝内嵌 PTY 终端四动作（data/exit 走下方
  // EVENT_CHANNELS，payload 带 id；owner webContents 校验在 terminal.ts 内，
  // 第二窗口拿到 id 也不能写/关/改尺寸）；print:system＝系统打印对话框
  // （desktop-helpers printing.cjs 适配版；路径限授权工作区，探测失败具名
  // printer_probe_failed 不伪装零打印机）；download:reveal＝按完成登记 ID
  // 回查真实文件后 openPath/showItemInFolder；screenshot:request＝区域截图
  // 置顶（desktop-helpers manager.cjs 原件，token+sender/预算/取消在原件内，结果只回
  // 调用方窗口，不自动入案）。白名单追加，CHANNEL_COUNTS +7。
  'terminal:start',
  'terminal:write',
  'terminal:resize',
  'terminal:kill',
  'print:system',
  'download:reveal',
  'screenshot:request',
  // P13-W37（A1038/A1064/A1065/U0148）：本地故障视图专用闭集四通道（仅绑定故障窗
  // 主 frame 且匹配确切 file URL 放行）+ 维护摘要/系统卸载/两段式重启 + 离线诊断
  // 纯文本另存通道。白名单追加 8 项，CHANNEL_COUNTS 同步 +8。
  'fallback:retry',
  'fallback:copy-summary',
  'fallback:save-summary',
  'fallback:quit',
  'maintenance:summary',
  'maintenance:uninstall',
  'maintenance:restart-runtime',
  'diagnostics:save-text',
  // P14-W54（A0570）：组织切换数据根激活与重启状态桥（无组织业务入壳）。CHANNEL_COUNTS +2。
  'org-activate-root',
  'org-activation-status'
] as const;

export const FALLBACK_ONLY_CHANNELS = [
  'fallback:retry',
  'fallback:copy-summary',
  'fallback:save-summary',
  'fallback:quit'
] as const;

export type FallbackOnlyChannel = (typeof FALLBACK_ONLY_CHANNELS)[number];

export type InvokeChannel = (typeof INVOKE_CHANNELS)[number];

/** Channels the main process pushes to the renderer. */
export const EVENT_CHANNELS = [
  'zoom:changed',
  'quick-entry:deliver',
  'runtime:sse-event',
  'runtime:sse-end',
  'runtime:sse-error',
  'runtime:crashes',
  'file:workspace-changed',
  'claw:channel-activity',
  'data-compliance:install-progress',
  'gui:update-state',
  // P11-W52（A1036）：内嵌终端数据/退出事件（payload 带 {id,...}，按 id 分发与
  // 取消监听；通道为闭集固定名，不开按会话动态通道）。EVENT_CHANNELS +2。
  'terminal:data',
  'terminal:exit'
] as const;

export type RuntimeCrashNotice = {
  key: string;
  category: 'runtime_child_exit' | 'runtime_abi_failure';
  exitCode: string;
  count: number;
};

export type EventChannel = (typeof EVENT_CHANNELS)[number];

const invokeSet: ReadonlySet<string> = new Set(INVOKE_CHANNELS);
const eventSet: ReadonlySet<string> = new Set(EVENT_CHANNELS);
const fallbackOnlySet: ReadonlySet<string> = new Set(FALLBACK_ONLY_CHANNELS);

/**
 * Preload-side gate. The original preload rejected unknown channels with
 * `channel not allowed: <name>`; the message is kept verbatim because probes
 * assert on it.
 */
export function isInvokeChannel(channel: string): channel is InvokeChannel {
  return invokeSet.has(channel);
}

export function isFallbackOnlyChannel(channel: string): channel is FallbackOnlyChannel {
  return fallbackOnlySet.has(channel);
}

export function isEventChannel(channel: string): channel is EventChannel {
  return eventSet.has(channel);
}

/** Stable, documented counts (reverse log cross-checks these). */
export const CHANNEL_COUNTS = {
  invoke: INVOKE_CHANNELS.length,
  event: EVENT_CHANNELS.length
} as const;
