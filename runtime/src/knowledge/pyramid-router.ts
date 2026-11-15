/**
 * Pyramid Knowledge Layer Router (L1-L5; port of the original
 * knowledge-pyramid-router.js). Determines which knowledge layer a query
 * targets and infers document layers during sync. Pure functions, no I/O.
 */
import type { KnowledgeLayer } from './contracts.js';

export interface LayerDef {
  layer: KnowledgeLayer;
  label: string;
  stability: 'high' | 'medium' | 'low';
  description: string;
  roles: string[];
}

export const LAYER_DEFS: LayerDef[] = [
  { layer: 'principle', label: '原则', stability: 'high', description: '不变的设计原则与核心理念', roles: ['architect', 'developer'] },
  { layer: 'architecture', label: '架构', stability: 'high', description: '架构决策与系统设计', roles: ['architect', 'developer'] },
  { layer: 'standard', label: '规范', stability: 'medium', description: '编码规范与标准', roles: ['developer'] },
  { layer: 'implementation', label: '实现', stability: 'low', description: '实现参考与代码模板', roles: ['developer'] },
  { layer: 'experience', label: '经验', stability: 'low', description: '运维经验与复盘', roles: ['developer', 'ops'] },
];

export const LAYER_LABEL: Record<KnowledgeLayer, string> = {
  principle: 'L1·原则',
  architecture: 'L2·架构',
  standard: 'L3·规范',
  implementation: 'L4·实现',
  experience: 'L5·经验',
};

const LAYER_ORDER: Record<KnowledgeLayer, number> = {
  principle: 1,
  architecture: 2,
  standard: 3,
  implementation: 4,
  experience: 5,
};

interface LayerRule {
  keywords: string[];
  target: KnowledgeLayer[];
  score: number;
}

const LAYER_RULES: LayerRule[] = [
  { keywords: ['为什么', '原则', '理念', '设计哲学', '指导思想', '顶层', 'why', 'principle', 'philosophy'], target: ['principle'], score: 3 },
  { keywords: ['概念', '架构', '设计', '系统', '模块', '组件', '架构图', '拓扑', 'relationship', '关系', 'overview', '概览', 'architecture', 'design'], target: ['principle', 'architecture'], score: 3 },
  { keywords: ['选型', '决策', '方案对比', 'ADR', 'trade-off', '取舍', '方案'], target: ['architecture'], score: 3 },
  { keywords: ['规范', '标准', '约定', '规则', '必须', '禁止', '要求', 'standard', 'convention', 'style guide'], target: ['architecture', 'standard'], score: 3 },
  { keywords: ['命名', '格式', 'eslint', 'lint', '格式化', '缩进'], target: ['standard'], score: 3 },
  { keywords: ['如何', '怎么', '实现', '代码', '编写', '写法', '示例', '例子', 'how to', 'example', 'snippet', '实现方式'], target: ['standard', 'implementation'], score: 3 },
  { keywords: ['template', '模板', '配置', '参数', 'API', '接口', 'SDK', '函数', '方法', 'class', '调用'], target: ['implementation'], score: 3 },
  { keywords: ['踩坑', '注意', '最佳实践', '经验', '排查', '报错', '错误', '失败', '复盘', '教训', '优化', 'best practice', 'lesson', 'postmortem', '故障', '监控', '告警'], target: ['experience'], score: 3 },
  { keywords: ['部署', '发布', '回滚', '迁移', '升级', '配置', '环境', 'dev', 'prod', 'staging', 'CI', 'CD', 'pipeline'], target: ['implementation', 'experience'], score: 2 },
];

export interface RouteResult {
  targetLayers: KnowledgeLayer[];
  primaryLayer?: KnowledgeLayer;
  primaryLabel?: string;
  role: string;
  strategy: string;
}

/** Detect the most relevant knowledge layers for a query (score desc, then L1→L5). */
export function detectLayer(query: string): KnowledgeLayer[] {
  const lower = query.toLocaleLowerCase();
  const scores = new Map<KnowledgeLayer, number>();
  for (const rule of LAYER_RULES) {
    if (!rule.keywords.some((kw) => lower.includes(kw))) continue;
    for (const layer of rule.target) {
      scores.set(layer, (scores.get(layer) ?? 0) + rule.score);
    }
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || LAYER_ORDER[a[0]] - LAYER_ORDER[b[0]])
    .map(([layer]) => layer);
}

/** Route a query to determine the optimal search strategy. */
export function route(query: string): RouteResult {
  const layers = detectLayer(query);
  const primaryLayer = layers[0];
  const role = primaryLayer ? (LAYER_DEFS.find((d) => d.layer === primaryLayer)?.roles[0] ?? 'developer') : 'developer';
  const primaryLabel = primaryLayer ? LAYER_LABEL[primaryLayer] : undefined;
  const strategy = primaryLayer
    ? `主要检索 ${LAYER_LABEL[primaryLayer]}，扩展上下游各一层`
    : '全层检索';
  return { targetLayers: layers, primaryLayer, primaryLabel, role, strategy };
}

/** Infer layer from document metadata (path, category, extension, tags, content).
 * Used during knowledge base sync to auto-classify. */
export function inferLayerFromMeta(
  relativePath: string,
  category?: string,
  tags?: string[],
  extension?: string,
  contentPreview?: string,
): KnowledgeLayer | undefined {
  const haystack = `${relativePath} ${category ?? ''} ${tags?.join(' ') ?? ''} ${extension ?? ''} ${contentPreview ?? ''}`.toLowerCase();
  if (/\b(经验|复盘|postmortem|踩坑|教训|故障|事故|runbook|sop|learned|lesson)\b/.test(haystack)) return 'experience';
  if (/\b(原则|principle|理念|philosophy|why-we|设计哲学)\b/.test(haystack)) return 'principle';
  if (/\b(架构|architecture|设计文档|ADR|design|模块|模块划分|系统设计|拓扑)\b/.test(haystack)) return 'architecture';
  if (/\b(规范|标准|命名|风格|style guide|convention|规则|规则集|eslint|编码)\b/.test(haystack)) return 'standard';
  if (/\b(实现|代码|示例|template|配置|api|sdk|用法|how-to|quickstart|指南|手册|reference)\b/.test(haystack)) return 'implementation';
  return undefined;
}
