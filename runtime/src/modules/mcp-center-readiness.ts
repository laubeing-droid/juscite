import type { McpPluginField, McpRemotePluginDef } from './mcp-plugins-catalog.js';
import {
  parsePluginConfig, pluginRowId,
  type McpCenterStore, type McpHealthEntry, type McpHealthLookup, type McpKeychain, type McpRegistryRow,
} from './mcp-center-store.js';

const CASE_SEARCH_SERVER_KEYS: Record<string, string[]> = {
  pkulaw: ['mcp-case-search-service', 'mcp-case'],
  yuandian: ['all', 'case'],
};

const READINESS_TITLES: Record<string, string> = {
  not_installed: '未安装案例 MCP',
  disabled: '案例 MCP 已停用',
  missing_key: '案例 MCP 未配置凭据',
  case_service_disabled: '未启用案例检索服务',
  health_unavailable: '暂时无法确认 MCP 连接状态',
  needs_auth: '案例 MCP 需要重新授权',
  connection_failed: '案例 MCP 连接失败',
  connecting: '案例 MCP 尚未连接完成',
};

export interface CaseSearchReadiness {
  ready: boolean;
  issue?: string;
  title: string;
  providers?: { id: string; name: string; status: string; detail?: string }[];
  guidance?: string;
}

type ProviderSummary = { id: string; name: string; status: string; detail?: string };
type InspectedPlugin = { def: McpRemotePluginDef; row: McpRegistryRow | undefined; enabled: boolean; selectedNames: string[]; missingFields: McpPluginField[] };
export type MissingPluginFieldsFn = (def: McpRemotePluginDef, secrets: McpKeychain) => Promise<McpPluginField[]>;

function formatReadinessIssue(issue: string, title: string, explanation: string, providers: ProviderSummary[], steps: string[]): CaseSearchReadiness {
  return {
    ready: false,
    issue,
    title,
    providers,
    guidance: [
      `### 无法进行真实判例检索：${title}`,
      '',
      explanation,
      ...(providers.length ? ['', `当前状态：${providers.map((item) => `${item.name}（${item.status}${item.detail ? `：${item.detail}` : ''}）`).join('；')}。`] : []),
      '',
      '请按以下步骤处理：',
      '',
      ...steps.map((step, index) => `${index + 1}. ${step}`),
      '',
      '配置完成并显示“已连接”后，请回到本对话重新发送检索请求。',
    ].join('\n'),
  };
}

function keychainUnavailableReadiness(): CaseSearchReadiness {
  return {
    ready: false,
    issue: 'keychain_unavailable',
    title: '凭据库暂不可达',
    providers: [],
    guidance: [
      '### 无法确认 MCP 凭据状态：凭据库暂不可达',
      '',
      'host.keychain 在当前 runtime 进程不可达（凭据只经密钥链存取，无明文退路），因此无法确认案例 MCP 是否已配置凭据。为避免在无数据源时生成虚假案例，本次检索已停止。',
      '',
      '请按以下步骤处理：',
      '',
      '1. 在装配侧注入 host.keychain（壳 safeStorage 链可达时宿主装配两段式注入）。',
      '2. 注入后回到「MCP 中心」确认插件凭据状态，再重新发送检索请求。',
    ].join('\n'),
  };
}

async function inspectCaseSearchPlugins(
  store: McpCenterStore, secrets: McpKeychain, plugins: readonly McpRemotePluginDef[], findMissingFields: MissingPluginFieldsFn,
): Promise<InspectedPlugin[]> {
  const groups = await Promise.all(plugins.map(async (def) => {
    const caseKeys = CASE_SEARCH_SERVER_KEYS[def.id];
    if (!caseKeys) return [];
    const row = store.get(pluginRowId(def.id), 'plugin');
    const cfg = parsePluginConfig(row?.configJson);
    const selectedNames = cfg.servers
      .filter((key) => caseKeys.includes(key))
      .map((key) => def.servers.find((server) => server.key === key)?.regName)
      .filter((name): name is string => Boolean(name));
    const missingFields = await findMissingFields(def, secrets);
    return [{ def, row, enabled: row?.enabled === true, selectedNames, missingFields }];
  }));
  return groups.flat();
}

function summarizePresentProviders(present: InspectedPlugin[]): ProviderSummary[] {
  return present.map(({ def, enabled, selectedNames, missingFields }) => {
    if (!enabled) return { id: def.id, name: def.name, status: '已停用' };
    if (missingFields.length) return { id: def.id, name: def.name, status: '缺少凭据', detail: missingFields.map((field) => field.label).join('、') };
    if (selectedNames.length === 0) return { id: def.id, name: def.name, status: '未启用案例服务' };
    return { id: def.id, name: def.name, status: '等待连接检查' };
  });
}

function evaluateHealthReadiness(eligible: InspectedPlugin[], health: Record<string, McpHealthEntry>): CaseSearchReadiness {
  const checked = eligible.map((item) => {
    const states = item.selectedNames.map((name) => health[name]).filter((s): s is McpHealthEntry => Boolean(s));
    const connected = states.some((state) => state.status === 'connected');
    const auth = states.find((state) => state.status === 'needs_auth' || /(?:401|403|unauthori[sz]ed|forbidden|invalid[_ -]?(?:api[_ -]?)?(?:key|token)|api[_ -]?key|鉴权|授权|密钥)/i.test(state.error ?? ''));
    const failed = states.find((state) => state.status === 'failed');
    const status = connected ? '已连接' : auth ? '凭据无效或需要授权' : failed ? '连接失败' : states.length ? '连接中' : '未注册到 AI 内核';
    return { item, connected, auth, failed, status, detail: auth?.error ?? failed?.error };
  });
  const providers = checked.map(({ item, status, detail }) => ({ id: item.def.id, name: item.def.name, status, ...(detail ? { detail } : {}) }));
  if (checked.some((item) => item.connected)) return { ready: true, title: '案例 MCP 已连接', guidance: '', providers };
  const hasAuth = checked.some((item) => item.auth);
  const hasFailed = checked.some((item) => item.failed);
  const issue = hasAuth ? 'needs_auth' : hasFailed ? 'connection_failed' : 'connecting';
  const title = hasAuth ? '案例 MCP 的 Key 无效或已过期' : hasFailed ? '案例 MCP 连接失败' : '案例 MCP 尚未连接完成';
  return formatReadinessIssue(
    issue, title,
    '当前没有案例 MCP 处于“已连接”状态，所以 Juscite 无法执行真实判例检索。错误详情仅用于排查，凭据原文不会显示。',
    providers,
    [
      '打开左侧「MCP 中心」，查看对应插件的连接详情。',
      hasAuth ? '点击「配置」，重新填写平台签发的有效 API Key / Access Token，并确认账号仍有接口权限或额度。'
        : hasFailed ? '检查网络、服务端地址与平台服务状态；随后停用并重新启用插件以重连。' : '等待连接完成；若持续停留在连接中，请停用后重新启用插件。',
      '确认插件显示“已连接”后再重试。',
    ],
  );
}

function buildIneligibleReadiness(present: InspectedPlugin[], providers: ProviderSummary[]): CaseSearchReadiness {
  const issue = present.some((item) => item.enabled && item.missingFields.length > 0)
    ? 'missing_key'
    : present.some((item) => item.enabled && item.selectedNames.length === 0) ? 'case_service_disabled' : 'disabled';
  return formatReadinessIssue(
    issue, READINESS_TITLES[issue]!,
    '虽然检测到已安装的插件，但当前没有任何一个具备可调用的案例检索能力，因此本次检索不会发送给模型。',
    providers,
    [
      '打开左侧「MCP 中心」，找到上面列出的插件。',
      issue === 'missing_key' ? '点击「配置」，填写有效的 API Key / Access Token。' : issue === 'disabled' ? '点击「启用」。' : '点击「配置」，勾选案例语义检索或案例关键词检索服务。',
      '保存后等待插件状态显示“已连接”。',
    ],
  );
}

export async function getCaseSearchReadiness(
  store: McpCenterStore, secrets: McpKeychain | null, getHealth: McpHealthLookup | null,
  plugins: readonly McpRemotePluginDef[], findMissingFields: MissingPluginFieldsFn,
): Promise<CaseSearchReadiness> {
  if (!secrets) return keychainUnavailableReadiness();
  const present = (await inspectCaseSearchPlugins(store, secrets, plugins, findMissingFields)).filter((item) => Boolean(item.row));
  if (present.length === 0) {
    return formatReadinessIssue(
      'not_installed', '未安装案例 MCP',
      'Juscite 本身不内置判例数据库；没有案例 MCP 就无法访问真实裁判文书，也不能仅凭模型记忆生成可核验的案号。',
      [],
      [
        '打开左侧「MCP 中心」。',
        '安装「元典」或「北大法宝」中的至少一个案例数据服务；如主要用于判例检索，建议安装元典并使用其统一法律数据服务。',
        '填写该平台提供的 API Key / Access Token，并保持案例服务启用。',
        '等待插件状态显示“已连接”。',
      ],
    );
  }
  const providers = summarizePresentProviders(present);
  const eligible = present.filter((item) => item.enabled && item.missingFields.length === 0 && item.selectedNames.length > 0);
  if (eligible.length === 0) return buildIneligibleReadiness(present, providers);
  const health = getHealth ? await getHealth() : null;
  if (!health) {
    return formatReadinessIssue(
      'health_unavailable', '暂时无法确认 MCP 连接状态',
      '案例插件已经配置，但 AI 内核尚未返回实时连接状态。为避免在无数据源时生成虚假案例，本次检索已停止。',
      providers,
      ['打开「MCP 中心」查看连接状态。', '如刚保存配置，请等待 AI 内核重启完成；若长时间无状态，请停用后重新启用插件。'],
    );
  }
  return evaluateHealthReadiness(eligible, health);
}
