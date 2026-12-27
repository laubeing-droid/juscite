export type ScheduleRunMode = 'agent' | 'plan'
export type ScheduleKind = 'manual' | 'interval' | 'daily' | 'at'
export type ScheduleTaskStatus = 'idle' | 'running' | 'success' | 'error'
export type ScheduleModel = string
export type ScheduleReasoningEffort = 'off' | 'low' | 'medium' | 'high' | 'max'
export type ClawRunMode = ScheduleRunMode
export type ClawImProvider = 'feishu' | 'weixin' | 'qq' | 'dingtalk' | 'wecom'
export type ClawScheduleKind = ScheduleKind
export type ClawTaskStatus = ScheduleTaskStatus
export type ClawModel = ScheduleModel

export type LogConfigV1 = { enabled: boolean; retentionDays: number }
export type NotificationConfigV1 = { turnComplete: boolean }
export type AppBehaviorConfigV1 = { openAtLogin: boolean; startMinimized: boolean; closeToTray: boolean }
export type ScheduleSkillSettingsV1 = { defaultNames: string[]; extraDirs: string[] }
export type ScheduledTaskScheduleV1 = { kind: ScheduleKind; everyMinutes: number; timeOfDay: string; atTime: string }

export type ScheduledTaskV1 = {
  id: string
  title: string
  enabled: boolean
  prompt: string
  workspaceRoot: string
  model: string
  reasoningEffort: ScheduleReasoningEffort
  mode: ScheduleRunMode
  schedule: ScheduledTaskScheduleV1
  createdAt: string
  updatedAt: string
  lastRunAt: string
  nextRunAt: string
  lastStatus: ScheduleTaskStatus
  lastMessage: string
  lastThreadId: string
}

export type ScheduleInternalSettingsV1 = { port: number; secret: string }
export type ScheduleSettingsV1 = {
  enabled: boolean
  defaultWorkspaceRoot: string
  model: string
  mode: ScheduleRunMode
  promptPrefix: string
  skills: ScheduleSkillSettingsV1
  keepAwake: boolean
  internal: ScheduleInternalSettingsV1
  tasks: ScheduledTaskV1[]
}

export type ClawSkillSettingsV1 = { defaultNames: string[]; extraDirs: string[]; promptPrefix: string }
export type ClawImSettingsV1 = {
  enabled: boolean
  provider: ClawImProvider
  port: number
  path: string
  secret: string
  weixinBridgeUrl: string
  workspaceRoot: string
  model: string
  mode: ClawRunMode
  responseTimeoutMs: number
}
export type ClawTaskScheduleV1 = { kind: ClawScheduleKind; everyMinutes: number; timeOfDay: string; atTime: string }
export type ClawTaskV1 = ScheduledTaskV1
export type ClawImAgentProfileV1 = {
  name: string
  description: string
  identity: string
  personality: string
  userContext: string
  replyRules: string
}

export type ClawImFeishuPlatformCredentialV1 = { kind: 'feishu'; appId: string; appSecret: string; domain: string; createdAt: string }
export type ClawImWeixinPlatformCredentialV1 = { kind: 'weixin'; accountId: string; sessionKey: string; createdAt: string }
export type ClawImQqPlatformCredentialV1 = {
  kind: 'qq'
  appId: string
  appSecret: string
  markdownTemplateId?: string
  markdownTemplateKey?: string
  createdAt: string
}
export type ClawImDingTalkPlatformCredentialV1 = { kind: 'dingtalk'; clientId: string; clientSecret: string; createdAt: string }
export type ClawImWeComPlatformCredentialV1 = { kind: 'wecom'; botId: string; secret: string; createdAt: string }
export type ClawImPlatformCredentialV1 =
  | ClawImFeishuPlatformCredentialV1
  | ClawImWeixinPlatformCredentialV1
  | ClawImQqPlatformCredentialV1
  | ClawImDingTalkPlatformCredentialV1
  | ClawImWeComPlatformCredentialV1

export type ClawImRemoteSessionV1 = {
  chatId: string
  messageId: string
  threadId: string
  senderId: string
  senderName: string
  updatedAt: string
}
export type ClawImConversationV1 = {
  id: string
  chatId: string
  remoteThreadId: string
  latestMessageId: string
  senderId: string
  senderName: string
  localThreadId: string
  workspaceRoot: string
  createdAt: string
  updatedAt: string
}
export type ClawImChannelV1 = {
  id: string
  provider: ClawImProvider
  label: string
  enabled: boolean
  model: string
  threadId: string
  workspaceRoot: string
  agentProfile: ClawImAgentProfileV1
  platformCredential?: ClawImPlatformCredentialV1
  remoteSession?: ClawImRemoteSessionV1
  conversations: ClawImConversationV1[]
  createdAt: string
  updatedAt: string
}
export type ClawSettingsV1 = {
  enabled: boolean
  skills: ClawSkillSettingsV1
  im: ClawImSettingsV1
  channels: ClawImChannelV1[]
  tasks: ClawTaskV1[]
}

export type WriteInlineCompletionSettingsV1 = {
  enabled: boolean
  retrievalEnabled: boolean
  longCompletionEnabled: boolean
  apiKey: string
  baseUrl: string
  inheritModel: boolean
  model: string
  debounceMs: number
  longDebounceMs: number
  minAcceptScore: number
  longMinAcceptScore: number
  maxTokens: number
  longMaxTokens: number
}
export type WriteSettingsV1 = {
  defaultWorkspaceRoot: string
  activeWorkspaceRoot: string
  workspaces: string[]
  inlineCompletion: WriteInlineCompletionSettingsV1
}

export type ClawSettingsPatchV1 = Partial<Omit<ClawSettingsV1, 'skills' | 'im' | 'channels' | 'tasks'>> & {
  skills?: Partial<ClawSkillSettingsV1>
  im?: Partial<ClawImSettingsV1>
  channels?: Array<Partial<ClawImChannelV1>>
  tasks?: Array<Partial<ClawTaskV1>>
}
export type ScheduleSettingsPatchV1 = Partial<Omit<ScheduleSettingsV1, 'skills' | 'internal' | 'tasks'>> & {
  skills?: Partial<ScheduleSkillSettingsV1>
  internal?: Partial<ScheduleInternalSettingsV1>
  tasks?: Array<Partial<ScheduledTaskV1>>
}
export type WriteSettingsPatchV1 = Partial<Omit<WriteSettingsV1, 'inlineCompletion'>> & {
  inlineCompletion?: Partial<WriteInlineCompletionSettingsV1>
}
export type ClawGeneratedFileV1 = { path: string; relativePath?: string; fileName: string }
export type ClawRunResult =
  | { ok: true; threadId: string; turnId?: string; text?: string; message?: string; files?: ClawGeneratedFileV1[] }
  | { ok: false; message: string }
export type ScheduleRunResult = ClawRunResult
export type ScheduleTaskFromTextResult =
  | { kind: 'noop' }
  | { kind: 'created'; taskId: string; title: string; scheduleAt: string; confirmationText: string }
  | { kind: 'error'; message: string }
export type ClawTaskFromTextResult = ScheduleTaskFromTextResult
export type ClawRuntimeStatus = { imServerRunning: boolean; imUrl: string; runningTaskIds: string[] }
export type ScheduleRuntimeStatus = {
  internalServerRunning: boolean
  internalUrl: string
  runningTaskIds: string[]
  powerSaveBlockerActive: boolean
}
