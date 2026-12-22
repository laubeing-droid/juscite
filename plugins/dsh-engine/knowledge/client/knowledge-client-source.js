import { normalizeQuoteText } from '../../flow/quote-back.mjs';

export function verifyQuote(value, quote, candidate = false) {
  const needle = normalizeQuoteText(quote);
  if (!needle) return { status: 'fabricated' };
  if (typeof value !== 'string' || !value.trim()) return { status: 'unavailable' };
  let text = '';
  const spans = [];
  for (let offset = 0; offset < value.length;) {
    const character = String.fromCodePoint(value.codePointAt(offset));
    const folded = normalizeQuoteText(character);
    for (let i = 0; i < folded.length; i++) spans.push([offset, offset + character.length]);
    text += folded;
    offset += character.length;
  }
  const start = text.indexOf(needle);
  if (start < 0) return { status: 'mismatch' };
  if (text.indexOf(needle, start + 1) >= 0) return { status: 'ambiguous' };
  if (candidate) return { status: 'candidate' };
  return { status: 'exact', charStart: spans[start][0], charEnd: spans[start + needle.length - 1][1] };
}

/**
 * Juscite knowledge — 壳 client 半端（#121 批6）。
 *
 * DSH client bundle（wire 形 = window.__ModuleLoader__.load({id, factory}) 自注册 +
 * 模块导出 {name, inject:['slots'], apply(ctx)}，dsh-context@0.86.0 解剖实录同构，
 * 宿主半端装载链 = GET /v1/dsh/client-bundles → 壳 blob script 物化 →
 * dsh-module-loader 懒 CJS 表 → apply）。底料 = cut-120 快照
 * KnowledgeBaseView/KnowledgeChatUI/source-map-store 改造（上传/列表/检索/AI
 * 对话带[来源 N]跳转），收敛为壳侧栏插件页形态（sidebar.pages keyed slot）。
 *
 * 能力通道（全部既有面，零新机制）：
 *   - UI 数据面 = 后端六条 G2 路由 /api/juscite-knowledge/*（client-api.mjs，
 *     同一 KsHost 实例），经壳 IPC 代理 window.dsGui.runtimeRequest →
 *     /v1/dsh/plugin-api/* 表尾分派 → KS sidecar（不直连端口，宿主 CSP 合规）。
 *   - AI 对话 = 既有 runtime 线程面（POST /v1/threads relation:'side' 复用侧
 *     会话 + POST turns + GET turn 轮询；RAG 上下文在 prompt 内注入，[来源 N]
 *     由模型按「可引用来源」清单标注——cut-120 同款 prompt 骨架）。
 *
 * source-map-store 改造说明：cut-120 的全局 source-map-store + 壳 StreamdownLink
 * 集成随 #120 清退不复活（壳侧零施工红线）；映射收敛为本 bundle 模块内
 * recentSourceMap + 自渲染链接（[来源 N](#knowledge-source-N)）+ 点击跳原文
 * （跳转链=pages/read 蒸馏页 → frontmatter sources 原始文件名 → raw/read
 * 原文；缺 sources/缺原文回退展示蒸馏页全文，不静默丢）。
 *
 * 具名边界（批6 v1，全部不静默）：
 *   - 仅收文本类文件（md/txt/html/json/csv/log/xml/yml；PDF/DOCX 需抽取管道，
 *     KS raw 通道不提供 → UI 具名跳过，不留死按钮）。
 *   - 上传平铺文件名（KS raw/write 同名覆盖语义；文件夹上传去目录前缀）。
 *   - 会话级 slot 语义：壳 AppShell thread 切换 clearSessionScope 清空全部
 *     登记（批4-01 钉定 scope，re-register 事件面=design.md v2 具名残项）——
 *     本插件以 2s 周期「行在场守卫式」自愈：侧栏插件行（宿主公开渲染面）在=
 *     登记活着零扰动；行消失=被清空才 disposer 先行+重登记（恰一登记项）。
 *     早期无条件周期换登记每次生成新 entryId → React key 变化 → 页体整组件
 *     周期重挂、状态清零（probe-b14 多轮随机步骤失败的已证根因）——已废。
 *     卸载插件=清单去行后 boot 不再 apply，循环随页面终止，无死入口。
 *   - 模型名取壳设置 agents.juscite.model（bundle 无 chat store 访问权；
 *     cut-120 的 composerModel 链路在 bundle 形态不可达，具名降级）。
 *
 * 探针诊断面（非产品功能，probe-b14 消费）：window.__JUSCITE_KB_DEBUG__ =
 * {version, markSourceReferences, renderMarkdown, sources}；DOM 钩子全 data-kb-*。
 */
    import ImaPanel from './ima-panel.tsx'
import ResearchPanel from './research-panel.tsx';
    import SourceManager from './source-manager.tsx';
    import Questions from './qa-panel.js';
    import catalogJson from '../assets/ai-law-catalog.json';
    var React = require('react');

    var h = React.createElement;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useRef = React.useRef;
    var useCallback = React.useCallback;

    /** 后端六条 G2 路由基座（client-api.mjs 挂 /api/juscite-knowledge/*）。 */
    var API = '/v1/dsh/plugin-api/api/juscite-knowledge';
    var SLOT_DECL = { name: 'sidebar.pages', key: 'juscite-knowledge', id: 'knowledge-page', scope: 'application', category: 'materials', order: 20, label: '知识库' };

    // ------------------------------------------------------------------
    // transport（壳 IPC 代理；RuntimeRequestResult {ok,status,body}）
    // ------------------------------------------------------------------

    function rt(path, method, body) {
      var dsGui = (typeof window !== 'undefined' && window.dsGui) ? window.dsGui : null;
      if (!dsGui || typeof dsGui.runtimeRequest !== 'function') {
        return Promise.reject(new Error('knowledge_client: 壳桥 window.dsGui 不在位（非宿主页环境）'));
      }
      return Promise.resolve()
        .then(function () { return dsGui.runtimeRequest(path, method, body === undefined ? undefined : JSON.stringify(body)); })
        .then(function (result) {
          var parsed = null;
          try { parsed = result && result.body ? JSON.parse(result.body) : null; } catch (e) { parsed = null; }
          if (!result || !result.ok) {
            if(parsed?.state)throw Object.assign(new Error(parsed.hint||parsed.state),{state:parsed.state});
            throw new Error((parsed && parsed.error) || (result && result.body) || ('请求失败：' + (result && result.status)));
          }
          return parsed;
        });
    }

    function api(suffix, body) { return rt(API + suffix, 'POST', body || {}); }

    // ------------------------------------------------------------------
    // 纯函数（探针经 __JUSCITE_KB_DEBUG__ 消费）
    // ------------------------------------------------------------------

    function escapeHtml(s) {
      return String(s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function escapeRegExp(s) { return String(s).replace(/[.*+?${}()|[\]\\]/g, '\\$&'); }

    /** cut-120 knowledge-chat-history.markKnowledgeSourceReferences 同款：
     * 裸 [来源 N] → 安全应用内 hash 链接（自定义协议会被 Markdown hardener 拒）。 */
    function markSourceReferences(answer) {
      return String(answer || '').replace(/\[来源\s*(\d+)\](?!\()/g, function (_m, n) {
        return '[来源 ' + n + '](#knowledge-source-' + n + ')';
      });
    }

    /** 极简确定性 markdown 面：先全文转义、后只注本插件自有标签（链接/加粗/
     * 行内码/代码围栏），零 HTML 注入面。链接统一 data-kb-source-ref，
     * 点击走容器级事件委托（jumpToSource）。 */
    function renderMarkdown(text) {
      var escaped = escapeHtml(markSourceReferences(text));
      var fences = [];
      escaped = escaped.replace(/```[\s\S]*?```/g, function (m) {
        fences.push(m.replace(/^```[a-z]*\n?/i, '').replace(/```$/, ''));
        return '\u0000FENCE' + (fences.length - 1) + '\u0000';
      });
      escaped = escaped.replace(/\[来源\s*(\d+)\]\(#knowledge-source-\d+\)/g, function (_m, n) {
        return '<a href="#" data-kb-source-link="" data-kb-source-ref="' + n + '">[来源 ' + n + ']</a>';
      });
      escaped = escaped.replace(/`([^`\n]+)`/g, function (_m, code) { return '<code>' + code + '</code>'; });
      escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, function (_m, b) { return '<strong>' + b + '</strong>'; });
      escaped = escaped.replace(/^#{1,6}\s+(.+)$/gm, function (_m, title) { return '<strong>' + title + '</strong>'; });
      escaped = escaped.replace(/\u0000FENCE(\d+)\u0000/g, function (_m, i) {
        return '<pre data-kb-fence="">' + fences[Number(i)] + '</pre>';
      });
      return escaped;
    }

    /** 蒸馏页 frontmatter 的 sources 行解析（raw 原文名清单；确定性正则，
     * 不做模糊猜测）。形如 sources: ["legacy-note.md", "b.md"]。 */
    function parseFrontmatterSources(content) {
      var m = String(content || '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!m) return [];
      var out = [];
      var sm = m[1].match(/^sources:\s*\[([^\]]*)\]/m);
      if (sm) {
        sm[1].split(',').forEach(function (piece) {
          var name = piece.trim().replace(/^["']|["']$/g, '');
          if (name) out.push(name);
        });
        return out;
      }
      var lines = m[1].match(/^sources:\s*$/m);
      if (lines) {
        var rest = m[1].slice(m[1].indexOf(lines[0]) + lines[0].length).split(/\r?\n/);
        for (var i = 0; i < rest.length; i++) {
          var lm = rest[i].match(/^\s*-\s*(.+)$/);
          if (!lm) break;
          out.push(lm[1].trim().replace(/^["']|["']$/g, ''));
        }
      }
      return out;
    }

    function pageTextOf(item) {
      if (!item) return '';
      return String(item.content ?? item.text ?? item.body ?? '');
    }

    // ------------------------------------------------------------------
    // 模块级 source-map（cut-120 source-map-store 收敛形：仅最近一轮映射）
    // ------------------------------------------------------------------

    var recentSourceMap = {}; // { '1': {path, title} }

    /** 探针程序化上传柄（组件挂载时回填；__JUSCITE_KB_DEBUG__.upload 消费）。 */
    var debugUploadRef = null;
    /** 探针程序化问答柄（同上；__JUSCITE_KB_DEBUG__.send 消费）。 */
    var debugSendRef = null;
    /** 探针链路日志环（sendChat 每步落痕；__JUSCITE_KB_DEBUG__.log 消费）。 */
    var debugLog = [];
    function dlog(entry) {
      debugLog.push(Object.assign({ t: new Date().toISOString().slice(11, 23) }, entry));
      if (debugLog.length > 60) debugLog.shift();
    }

    function setRecentSourceMap(map) { recentSourceMap = map || {}; }

    // ------------------------------------------------------------------
    // 上传白名单（具名边界：文本类；其余具名跳过）
    // ------------------------------------------------------------------

    var TEXT_EXTS = ['.md', '.markdown', '.txt', '.text', '.html', '.htm', '.json', '.csv', '.log', '.xml', '.yml', '.yaml'];
    function isTextFile(name) {
      var lower = String(name || '').toLowerCase();
      return TEXT_EXTS.some(function (ext) { return lower.endsWith(ext); });
    }

    // ------------------------------------------------------------------
    // 内联 SVG（bundle 无 lucide 外键；表外键宿主具名拒）
    // ------------------------------------------------------------------

    function svg(paths, size) {
      return h('svg', {
        viewBox: '0 0 24 24', width: size || 14, height: size || 14, fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        style: { flexShrink: 0 }, 'aria-hidden': true, dangerouslySetInnerHTML: { __html: paths }
      });
    }
    var I_UPLOAD = '<path d="M12 16V4m0 0L7 9m5-5 5 5"/><path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/>';
    var I_FOLDER = '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>';
    var I_DOC = '<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M14 2v6h6"/>';
    var I_SEARCH = '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>';
    var I_CHAT = '<path d="M21 12a8 8 0 0 1-8 8H4l2.5-2.5A8 8 0 1 1 21 12z"/>';
    var I_BACK = '<path d="m14 6-6 6 6 6"/>';
    var I_SEND = '<path d="m3 11 18-8-8 18-2.5-7.5L3 11z"/>';
    var I_BOOK = '<path d="M4 4h7a3 3 0 0 1 3 3v13a2.5 2.5 0 0 0-2.5-2.5H4V4z"/><path d="M20 4h-6v13.5"/>';

    // ------------------------------------------------------------------
    // UI 组件
    // ------------------------------------------------------------------

    var C = {
      ink: 'var(--ds-ink, var(--ds-text, inherit))',
      muted: 'var(--ds-muted, var(--ds-text-muted, inherit))',
      faint: 'var(--ds-faint, inherit)',
      border: 'var(--ds-border, rgba(127,127,127,.35))',
      borderSoft: 'var(--ds-border-muted, rgba(127,127,127,.22))',
      card: 'var(--ds-card-soft, var(--ds-surface-card, transparent))',
      accent: 'var(--ds-accent, #4b7bd6)',
      danger: 'var(--ds-danger, #d05656)'
    };

    function Row(props) {
      return h('div', {
        onClick: props.onClick,
        'data-kb-row': props.tag || '',
        style: {
          display: 'flex', alignItems: 'flex-start', gap: 6, width: '100%', textAlign: 'left',
          padding: '7px 8px', borderRadius: 9, border: '1px solid ' + C.borderSoft,
          background: C.card, cursor: props.onClick ? 'pointer' : 'default', minWidth: 0, boxSizing: 'border-box'
        }
      },
        h('span', { style: { color: C.muted, marginTop: 1 } }, props.icon || svg(I_DOC)),
        h('div', { style: { minWidth: 0, flex: 1 } },
          h('div', {
            style: { fontSize: 12.5, color: C.ink, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
          }, props.title),
          props.subtitle ? h('div', {
            style: { fontSize: 11, color: C.muted, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
          }, props.subtitle) : null
        )
      );
    }

    function TabButton(props) {
      var active = props.active;
      return h('button', {
        type: 'button', onClick: props.onClick, 'data-kb-tab': props.tag,
        style: {
          flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
          padding: '6px 0', fontSize: 12, borderRadius: 8, cursor: 'pointer', border: '1px solid ' + (active ? C.accent : C.borderSoft),
          background: active ? 'color-mix(in srgb, ' + C.accent + ' 12%, transparent)' : 'transparent',
          color: active ? C.accent : C.muted, fontWeight: active ? 600 : 400
        }
      }, props.icon, props.label);
    }

    function StatusPill(props) {
      var st = props.status; // null | {ksOk, wikiStatus, pageCount}
      var text; var color;
      if (!st) { text = '状态…'; color = C.muted; }
      else if(st.state&&st.state!=='ready'){text=st.hint;color=st.ksOk?C.muted:C.danger;}
      else if (!st.ksOk) { text = '服务不可达'; color = C.danger; }
      else if (!st.wikiStatus) { text = '空库'; color = C.muted; }
      else { text = String(st.wikiStatus) + (st.pageCount != null ? ' · ' + st.pageCount + ' 页' : ''); color = st.wikiStatus === 'ready' ? C.accent : (st.wikiStatus === 'failed' ? C.danger : C.muted); }
      return h('span', {
        'data-kb-wiki-status': '',
        style: {
          fontSize: 10.5, color: color, border: '1px solid ' + C.borderSoft, borderRadius: 999,
          padding: '2px 8px', whiteSpace: 'nowrap', maxWidth: '60%', overflow: 'hidden', textOverflow: 'ellipsis'
        }
      }, text);
    }

    // ------------------------------------------------------------------
    // P12-W19 追加：按需巡检面板（A1315）与搜索反馈按钮（A0859）。
    // 只追加；不改既有来源/上传/生命周期函数的行为。
    // ------------------------------------------------------------------

    /** 巡检预算摘要行（{limit, used, truncated} 逐项）。 */
    function patrolBudgetLine(budgets) {
      if (!budgets) return '';
      return ['sources', 'hits', 'chars', 'hops', 'draftSteps'].map(function (key) {
        var b = budgets[key];
        if (!b) return '';
        return key + ' ' + b.used + '/' + b.limit + (b.truncated ? '（截断）' : '');
      }).filter(Boolean).join(' · ');
    }

    /**
     * 巡检面板：结果与预算、待复核关系、缺口、步骤草稿四区。
     * 草稿区只有「复制」按钮（复制草稿文本），无安装/注册动作。
     */
    function renderPatrolPanel(patrol) {
      var result = patrol && patrol.result;
      if (!result) return null;
      var gaps = result.gaps || {};
      var gapGroups = [
        { key: 'emptySearch', label: '空检索', items: gaps.emptySearch || [], fmt: function (g) { return '查询「' + g.query + '」无命中'; } },
        { key: 'missingSources', label: '缺来源页', items: gaps.missingSources || [], fmt: function (g) { return (g.title || g.path) + '（' + g.path + '）'; } },
        { key: 'unresolvedLinks', label: '未解析链接', items: gaps.unresolvedLinks || [], fmt: function (g) { return '[[' + g.target + ']] ← ' + g.from; } },
        { key: 'orphanCandidates', label: '孤立候选（报告范围内）', items: gaps.orphanCandidates || [], fmt: function (g) { return (g.title || g.path) + '（' + g.path + '）'; } },
        { key: 'missingRawFiles', label: '声明的原文缺失', items: gaps.missingRawFiles || [], fmt: function (g) { return g.filename; } }
      ];
      var needsReview = (result.conflicts && result.conflicts.needsReview) || [];
      var draftText = ((result.draftSteps || []).map(function (s) {
        return '- ' + s.instruction + ' :: ' + s.standard + '  （来源：' + s.source.path + '）';
      }).join('\n')) || '';
      return h('div', { 'data-kb-patrol-panel': '', style: { display: 'flex', flexDirection: 'column', gap: 6, padding: '6px 2px' } },
        h('div', { style: { fontSize: 11, color: C.muted } }, '预算：' + patrolBudgetLine(result.budgets)),
        (result.degradedPaths || []).length > 0 ? h('div', { 'data-kb-patrol-degraded': '', style: { fontSize: 11, color: C.danger, wordBreak: 'break-all' } },
          '读取失败：' + result.degradedPaths.map(function (d) { return d.path; }).join('、')) : null,
        // 区 1：结果与预算
        h('div', { 'data-kb-patrol-results': '', style: { display: 'flex', flexDirection: 'column', gap: 3 } },
          h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '结果与预算（' + (result.results || []).length + ' 条）'),
          (result.results || []).map(function (r, i) {
            return h('div', { key: 'pr' + i, style: { fontSize: 11.5, color: C.ink, wordBreak: 'break-all' } },
              (r.truncated ? '【已截断】' : '') + (r.title || r.path) + ' · ' + r.chars + ' 字符 · 来源 ' + ((r.sources || []).length) + ' 个');
          })
        ),
        // 区 2：待复核关系
        h('div', { 'data-kb-patrol-conflicts': '', style: { display: 'flex', flexDirection: 'column', gap: 3 } },
          h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '待复核关系（' + needsReview.length + '）'),
          needsReview.length === 0 ? h('div', { style: { fontSize: 11, color: C.muted } }, '无待复核关系。') : null,
          needsReview.map(function (c, i) {
            return h('div', { key: 'pc' + i, 'data-kb-patrol-needs-review': '', style: { fontSize: 11.5, color: C.ink, wordBreak: 'break-all' } },
              '【needs_review】' + c.relation + '：' + c.source.path + ' ⇄ ' + c.target.path + '（两条证据并列，待人工复核）');
          })
        ),
        // 区 3：缺口
        h('div', { 'data-kb-patrol-gaps': '', style: { display: 'flex', flexDirection: 'column', gap: 3 } },
          h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '缺口'),
          gapGroups.map(function (group) {
            return group.items.length === 0 ? null : h('div', { key: group.key, 'data-kb-patrol-gap': group.key, style: { fontSize: 11.5, color: C.ink, wordBreak: 'break-all' } },
              group.label + '（' + group.items.length + '）：' + group.items.map(group.fmt).join('；'));
          })
        ),
        // 区 4：步骤草稿（只有复制按钮）
        h('div', { 'data-kb-patrol-drafts': '', style: { display: 'flex', flexDirection: 'column', gap: 3 } },
          h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '步骤草稿（' + (result.draftSteps || []).length + '，仅预览不安装）'),
          (result.draftSteps || []).length === 0 ? h('div', { style: { fontSize: 11, color: C.muted } }, '未发现显性可核对步骤。') : null,
          (result.draftSteps || []).map(function (s, i) {
            return h('div', { key: 'pd' + i, style: { fontSize: 11.5, color: C.ink, wordBreak: 'break-all' } },
              (i + 1) + '. ' + s.instruction + ' => ' + s.standard + '（' + s.source.path + '）');
          }),
          draftText ? h('button', {
            type: 'button', 'data-kb-patrol-copy': '',
            onClick: function () {
              var dsGui = (typeof window !== 'undefined' && window.dsGui) ? window.dsGui : null;
              if (dsGui && typeof dsGui.clipboardWriteText === 'function') { dsGui.clipboardWriteText(draftText); return; }
              try { navigator.clipboard.writeText(draftText); } catch (e) { /* 剪贴板不可用时保持静默，草稿仍可见可手动选中 */ }
            },
            style: { alignSelf: 'flex-start', fontSize: 11, padding: '3px 10px', borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: C.ink, cursor: 'pointer' }
          }, '复制') : null
        )
      );
    }

    /**
     * 搜索反馈按钮（A0859）：绑定当次搜索回执，点击展开六维表单。
     * 新搜索发出后旧按钮随 feedback 状态清空而禁用；后发搜索不改旧绑定。
     */
    function renderFeedbackButtons(feedback, fbForm, setFbForm, onSubmit, toggling) {
      if (!feedback || !feedback.receiptId) return null;
      var disabled = feedback.busy || feedback.done;
      var linesValue = function (key) { return fbForm[key] || ''; };
      var setLines = function (key) {
        return function (e) { setFbForm(Object.assign({}, fbForm, { [key]: e.target.value })); };
      };
      return h('div', { 'data-kb-feedback': '', style: { display: 'flex', flexDirection: 'column', gap: 4, padding: '4px 2px' } },
        h('button', {
          type: 'button', 'data-kb-feedback-btn': '', disabled: disabled,
          onClick: toggling,
          style: { alignSelf: 'flex-start', fontSize: 11, padding: '3px 10px', borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: disabled ? C.faint : C.ink, cursor: disabled ? 'default' : 'pointer' }
        }, feedback.done ? '已提交反馈' : '反馈'),
        feedback.duplicate ? h('div', { 'data-kb-feedback-duplicate': '', style: { fontSize: 11, color: C.muted } }, '该回执已提交过反馈，不会重复记录。') : null,
        feedback.error ? h('div', { 'data-kb-feedback-error': '', style: { fontSize: 11, color: C.danger, wordBreak: 'break-all' } }, feedback.error) : null,
        feedback.open && !feedback.done ? h('div', { 'data-kb-feedback-form': '', style: { display: 'flex', flexDirection: 'column', gap: 4, padding: 6, border: '1px solid ' + C.borderSoft, borderRadius: 8 } },
          h('input', {
            value: fbForm.outcome, 'data-kb-feedback-outcome': '',
            onChange: function (e) { setFbForm(Object.assign({}, fbForm, { outcome: e.target.value })); },
            placeholder: '结果如何（有帮助/无帮助/部分有帮助…）',
            style: { height: 26, fontSize: 11.5, borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '0 6px' }
          }),
          h('textarea', {
            value: linesValue('observation'), 'data-kb-feedback-observation': '',
            onChange: setLines('observation'),
            placeholder: '观察（可选，≤2000 字）', rows: 2,
            style: { fontSize: 11.5, borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '4px 6px', resize: 'vertical' }
          }),
          h('textarea', {
            value: linesValue('missing_knowledge'), 'data-kb-feedback-missing-knowledge': '',
            onChange: setLines('missing_knowledge'),
            placeholder: '缺的知识（每行一条，可选）', rows: 2,
            style: { fontSize: 11.5, borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '4px 6px', resize: 'vertical' }
          }),
          h('textarea', {
            value: linesValue('missing_sources'), 'data-kb-feedback-missing-sources': '',
            onChange: setLines('missing_sources'),
            placeholder: '缺的来源（每行一条，可选）', rows: 2,
            style: { fontSize: 11.5, borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '4px 6px', resize: 'vertical' }
          }),
          h('textarea', {
            value: linesValue('incorrect_relations'), 'data-kb-feedback-incorrect-relations': '',
            onChange: setLines('incorrect_relations'),
            placeholder: '不正确的关系（每行一条，可选）', rows: 2,
            style: { fontSize: 11.5, borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '4px 6px', resize: 'vertical' }
          }),
          h('textarea', {
            value: linesValue('budget_failures'), 'data-kb-feedback-budget-failures': '',
            onChange: setLines('budget_failures'),
            placeholder: '预算不足（每行一条，可选）', rows: 2,
            style: { fontSize: 11.5, borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '4px 6px', resize: 'vertical' }
          }),
          h('button', {
            type: 'button', 'data-kb-feedback-submit': '', disabled: feedback.busy,
            onClick: onSubmit,
            style: { alignSelf: 'flex-start', fontSize: 11, padding: '3px 12px', borderRadius: 8, border: '1px solid ' + C.accent, background: 'color-mix(in srgb, ' + C.accent + ' 12%, transparent)', color: C.accent, cursor: feedback.busy ? 'default' : 'pointer' }
          }, feedback.busy ? '提交中…' : '提交反馈')
        ) : null
      );
    }

    // ------------------------------------------------------------------
    // P14-W71 追加：库投票行（A0451 语料库投票）。
    // up/down/撤票 + 本人票态 + 他人合计分列显示（个人评价不混公共 score）；
    // 高票不解释为权威/现行有效——角标明示「使用反馈，不代表权威或现行有效」。
    // ------------------------------------------------------------------

    function VoteBlock(props) {
      var wikiId = props.wikiId;
      var sumState = useState(null); // {up, down, score} | null
      var sum = sumState[0], setSum = sumState[1];
      var mineState = useState(null); // 'up' | 'down' | null
      var mine = mineState[0], setMine = mineState[1];
      var busyState = useState(false);
      var voteBusy = busyState[0], setVoteBusy = busyState[1];
      var errState = useState('');
      var voteError = errState[0], setVoteError = errState[1];
      var liveRefSum = useRef(true);

      var refresh = useCallback(function () {
        if (!wikiId) return;
        api('/votes/summary', { wiki_id: wikiId }).then(function (d) {
          if (liveRefSum.current) setSum({ up: d.up, down: d.down, score: d.score });
        }).catch(function () { if (liveRefSum.current) setSum(null); });
        api('/votes/mine', { wiki_id: wikiId }).then(function (d) {
          if (liveRefSum.current) setMine(d.vote || null);
        }).catch(function () { if (liveRefSum.current) setMine(null); });
      }, [wikiId]);
      useEffect(function () {
        liveRefSum.current = true;
        refresh();
        return function () { liveRefSum.current = false; };
      }, [refresh]);

      var cast = useCallback(function (vote) {
        if (!wikiId || voteBusy) return;
        setVoteBusy(true); setVoteError('');
        api('/votes', { wiki_id: wikiId, vote: vote }).then(function () {
          if (liveRefSum.current) { setVoteBusy(false); refresh(); }
        }).catch(function (err) {
          if (liveRefSum.current) {
            setVoteBusy(false);
            setVoteError(String(err && err.message ? err.message : err));
          }
        });
      }, [wikiId, voteBusy, refresh]);

      if (!wikiId) return null;
      var mineText = mine === 'up' ? '我的票：赞成' : (mine === 'down' ? '我的票：反对' : '未投票');
      return h('div', { 'data-kb-vote-block': '', style: { display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 8 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
          h('button', {
            type: 'button', 'data-kb-vote-up': '', disabled: voteBusy,
            onClick: function () { cast('up'); },
            style: { fontSize: 12, padding: '4px 10px', borderRadius: 8, border: '1px solid ' + (mine === 'up' ? C.accent : C.borderSoft), background: mine === 'up' ? 'color-mix(in srgb, ' + C.accent + ' 12%, transparent)' : C.card, color: mine === 'up' ? C.accent : C.ink, cursor: voteBusy ? 'default' : 'pointer' }
          }, '赞成'),
          h('button', {
            type: 'button', 'data-kb-vote-down': '', disabled: voteBusy,
            onClick: function () { cast('down'); },
            style: { fontSize: 12, padding: '4px 10px', borderRadius: 8, border: '1px solid ' + (mine === 'down' ? C.danger : C.borderSoft), background: mine === 'down' ? 'color-mix(in srgb, ' + C.danger + ' 12%, transparent)' : C.card, color: mine === 'down' ? C.danger : C.ink, cursor: voteBusy ? 'default' : 'pointer' }
          }, '反对'),
          h('button', {
            type: 'button', 'data-kb-vote-withdraw': '', disabled: voteBusy || !mine,
            onClick: function () { cast('none'); },
            style: { fontSize: 12, padding: '4px 10px', borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: mine ? C.ink : C.faint, cursor: mine && !voteBusy ? 'pointer' : 'default' }
          }, '撤票'),
          h('span', { 'data-kb-vote-mine': '', style: { fontSize: 11, color: C.muted } }, mineText)
        ),
        h('div', { 'data-kb-vote-summary': '', style: { fontSize: 11, color: C.muted } },
          sum ? '合计：赞成 ' + sum.up + ' · 反对 ' + sum.down + ' · 得分 ' + sum.score : '合计：—'),
        h('span', { 'data-kb-vote-disclaimer': '', style: { fontSize: 10.5, color: C.faint } }, '使用反馈，不代表权威或现行有效'),
        voteError ? h('div', { 'data-kb-vote-error': '', style: { fontSize: 11, color: C.danger, wordBreak: 'break-all' } }, voteError) : null
      );
    }

    // ------------------------------------------------------------------
    // P12-W20 追加：库管理（A0513/A0448/A0512/A0514）、血统面板（A0198/A0258）、
    // CAML 文章编辑器（A1254）。只追加，不改动 W19/W71 等既有函数。
    // ------------------------------------------------------------------

    function renderLibraryManager(props) {
      var wikiId = props && props.wikiId;
      var wikis = (props && props.wikis) || [];
      var categories = (props && props.categories) || [];
      var selectedCats = (props && props.selectedCats) || [];
      var onCreateWiki = props && props.onCreateWiki;
      var onRenameWiki = props && props.onRenameWiki;
      var onToggleCat = props && props.onToggleCat;
      var onForkWiki = props && props.onForkWiki;
      return h('div', { 'data-kb-library-manager': '', style: { display: 'flex', flexDirection: 'column', gap: 6, padding: '6px 8px', border: '1px solid ' + C.borderSoft, borderRadius: 9, background: C.card, marginBottom: 8 } },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 } },
          h('strong', { style: { fontSize: 12, color: C.ink } }, '库管理'),
          wikiId ? h('span', { 'data-kb-wiki-id': wikiId, style: { fontSize: 10.5, color: C.muted } }, 'ID: ' + wikiId) : null
        ),
        categories.length > 0 ? h('div', { 'data-kb-cat-filter': '', style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
          categories.map(function (cat) {
            var active = selectedCats.indexOf(cat.id) >= 0;
            return h('button', {
              key: cat.id, type: 'button', 'data-kb-cat-chip': cat.id,
              onClick: function () { if (onToggleCat) onToggleCat(cat.id); },
              style: { fontSize: 10.5, padding: '2px 7px', borderRadius: 999, border: '1px solid ' + (active ? C.accent : C.borderSoft), background: active ? 'color-mix(in srgb, ' + C.accent + ' 14%, transparent)' : 'transparent', color: active ? C.accent : C.muted, cursor: 'pointer' }
            }, cat.name + (cat.wiki_count != null ? ' (' + cat.wiki_count + ')' : ''));
          })
        ) : null,
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
          h('button', { type: 'button', 'data-kb-wiki-create-btn': '', onClick: onCreateWiki, style: { fontSize: 11, padding: '3px 8px', borderRadius: 7, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, cursor: 'pointer' } }, '新建库'),
          h('button', { type: 'button', 'data-kb-wiki-rename-btn': '', disabled: !wikiId, onClick: onRenameWiki, style: { fontSize: 11, padding: '3px 8px', borderRadius: 7, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, cursor: wikiId ? 'pointer' : 'default' } }, '改名（保 ID）'),
          h('button', { type: 'button', 'data-kb-wiki-fork-btn': '', disabled: !wikiId, onClick: onForkWiki, style: { fontSize: 11, padding: '3px 8px', borderRadius: 7, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, cursor: wikiId ? 'pointer' : 'default' } }, 'Fork 副本')
        ),
        wikis.length > 0 ? h('div', { 'data-kb-wiki-count': String(wikis.length), style: { fontSize: 10.5, color: C.muted } }, '已载入 ' + wikis.length + ' 个知识库') : null
      );
    }

    function renderLineagePanel(docId, events, onOpenRevision) {
      var list = Array.isArray(events) ? events : [];
      return h('div', { 'data-kb-lineage-panel': docId || '', style: { display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 8px', border: '1px solid ' + C.borderSoft, borderRadius: 9, background: C.card } },
        h('strong', { style: { fontSize: 12, color: C.ink } }, '源版本血统' + (docId ? ' · ' + docId : '')),
        list.length === 0 ? h('div', { style: { fontSize: 11, color: C.muted } }, '暂无血统事件。') : null,
        list.map(function (ev, i) {
          var note = ev.bytesVerified === false ? '链可读、字节未验证' : '字节已验证';
          return h('div', { key: 'ln' + i, 'data-kb-lineage-event': ev.event || 'new', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, fontSize: 11, color: ev.bytesVerified === false ? C.danger : C.ink, borderBottom: '1px solid ' + C.borderSoft, paddingBottom: 3 } },
            h('span', null, '[' + (ev.event || 'new') + '] r' + (ev.sourceRevision ?? ev.revision ?? '?') + ' · ' + (ev.locator || ev.filename || '') + ' · ' + note),
            h('button', {
              type: 'button', 'data-kb-lineage-open': String(ev.sourceRevision ?? ev.revision ?? ''),
              onClick: function () { if (onOpenRevision) onOpenRevision(ev); },
              style: { fontSize: 10.5, padding: '2px 6px', borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.accent, cursor: 'pointer' }
            }, '查看原件')
          );
        })
      );
    }

    function renderArticleEditor(state) {
      var st = state || {};
      var draft = st.draft ?? st.content ?? '';
      var candidates = Array.isArray(st.candidates) ? st.candidates : [];
      var unverifiable = Array.isArray(st.unverifiable) ? st.unverifiable : [];
      var conflict = st.conflict || null;
      return h('div', { 'data-kb-article-editor': '', style: { display: 'flex', flexDirection: 'column', gap: 5, padding: '6px 8px', border: '1px solid ' + C.borderSoft, borderRadius: 9, background: C.card } },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 } },
          h('strong', { style: { fontSize: 12, color: C.ink } }, 'CAML 文章编辑器'),
          st.revision != null ? h('span', { 'data-kb-article-rev': String(st.revision), style: { fontSize: 10.5, color: C.muted } }, 'r' + st.revision) : null
        ),
        conflict ? h('div', { 'data-kb-article-conflict': '', role: 'alert', style: { fontSize: 11, color: C.danger } },
          '版本冲突（服务端当前 r' + (conflict.currentRevision ?? '?') + '），草稿已保留') : null,
        h('textarea', {
          'data-kb-article-input': '', value: draft, rows: 5,
          onChange: st.onChange || function () {},
          placeholder: '输入 Markdown / {{@cite ...}} 指令（代码围栏内指令跳过不执行）',
          style: { fontSize: 11.5, borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '5px 7px', resize: 'vertical' }
        }),
        h('div', { style: { display: 'flex', gap: 6 } },
          h('button', { type: 'button', 'data-kb-article-propose': '', onClick: st.onPropose, style: { fontSize: 11, padding: '3px 9px', borderRadius: 7, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, cursor: 'pointer' } }, '候选引用核对'),
          h('button', { type: 'button', 'data-kb-article-apply': '', onClick: st.onApply, style: { fontSize: 11, padding: '3px 9px', borderRadius: 7, border: '1px solid ' + C.accent, background: 'color-mix(in srgb, ' + C.accent + ' 12%, transparent)', color: C.accent, cursor: 'pointer' } }, 'Apply')
        ),
        candidates.length > 0 ? h('div', { 'data-kb-article-candidates': '', style: { fontSize: 11, color: C.ink } },
          candidates.map(function (c, i) { return h('div', { key: 'ac' + i }, '可核引用：' + (c.filename || c.sourceKey) + ' @r' + c.sourceRevision + ' ' + (c.locator || '')); })
        ) : null,
        unverifiable.length > 0 ? h('div', { 'data-kb-article-unverifiable': '', style: { fontSize: 11, color: C.danger } },
          unverifiable.map(function (u, i) { return h('div', { key: 'au' + i }, '【未核】' + (u.ref || '无匹配源')); })
        ) : null
      );
    }

    function LibraryExtensionsPanel(props) {
      var wikiId = props.wikiId;
      var wikisSt = useState([]), wikis = wikisSt[0], setWikis = wikisSt[1];
      var catsSt = useState([]), cats = catsSt[0], setCats = catsSt[1];
      var selCatsSt = useState([]), selCats = selCatsSt[0], setSelCats = selCatsSt[1];
      var eventsSt = useState([]), events = eventsSt[0], setEvents = eventsSt[1];
      var artDraftSt = useState(''), artDraft = artDraftSt[0], setArtDraft = artDraftSt[1];
      var artRevSt = useState(1), artRev = artRevSt[0], setArtRev = artRevSt[1];
      var artCandSt = useState([]), artCand = artCandSt[0], setArtCand = artCandSt[1];
      var artUnvSt = useState([]), artUnv = artUnvSt[0], setArtUnv = artUnvSt[1];
      var artConfSt = useState(null), artConf = artConfSt[0], setArtConf = artConfSt[1];
      var msgSt = useState(''), msg = msgSt[0], setMsg = msgSt[1];
      var refresh = useCallback(function () {
        api('/wikis/list', { category_ids: selCats }).then(function (d) { setWikis(d.items || []); }).catch(function () {});
        api('/categories/list', {}).then(function (d) { setCats(d.items || []); }).catch(function () {});
      }, [selCats]);
      useEffect(function () { refresh(); }, [refresh]);
      return h('div', { 'data-kb-p12-w20': '', style: { display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 8 } },
        renderLibraryManager({
          wikiId: wikiId, wikis: wikis, categories: cats, selectedCats: selCats,
          onToggleCat: function (cid) {
            setSelCats(function (prev) { return prev.indexOf(cid) >= 0 ? prev.filter(function (x) { return x !== cid; }) : prev.concat([cid]); });
          },
          onCreateWiki: function () {
            var name = typeof window !== 'undefined' && window.prompt ? window.prompt('新建知识库名称') : '';
            if (!name || !name.trim()) return;
            api('/wikis/create', { name: name.trim() }).then(function () { setMsg('已创建：' + name.trim()); refresh(); }).catch(function (e) { setMsg(String(e.message || e)); });
          },
          onRenameWiki: function () {
            if (!wikiId) return;
            var name = typeof window !== 'undefined' && window.prompt ? window.prompt('新名称（wiki_id 不变）') : '';
            if (!name || !name.trim()) return;
            api('/wikis/rename', { wiki_id: wikiId, name: name.trim() }).then(function () { setMsg('已改名（ID 不变）：' + wikiId); refresh(); }).catch(function (e) { setMsg(String(e.message || e)); });
          },
          onForkWiki: function () {
            if (!wikiId) return;
            var ok = typeof window !== 'undefined' && window.confirm ? window.confirm('将把当前库（' + wikiId + '）的全部可见快照与关系 fork 为私有副本，确认执行？') : false;
            if (!ok) return;
            api('/wikis/fork', { parent_wiki_id: wikiId }).then(function (d) { setMsg('已 Fork 私有副本：' + (d.child_wiki_id || '')); refresh(); }).catch(function (e) { setMsg(String(e.message || e)); });
          }
        }),
        renderLineagePanel(wikiId || '', events, function (ev) {
          api('/source-history/read', { source_key: ev.sourceKey, revision: ev.sourceRevision }).then(function (d) {
            setMsg(d.verification_note || ('已读取 r' + d.revision));
          }).catch(function (e) { setMsg(String(e.message || e)); });
        }),
        renderArticleEditor({
          draft: artDraft, revision: artRev, candidates: artCand, unverifiable: artUnv, conflict: artConf,
          onChange: function (e) { setArtDraft(e.target.value); },
          onPropose: function () {
            api('/article/propose', { wiki_id: wikiId, markdown: artDraft }).then(function (d) {
              setArtCand(d.candidates || []); setArtUnv(d.unverifiable || []);
            }).catch(function (e) { setMsg(String(e.message || e)); });
          },
          onApply: function () {
            setArtConf(null);
            api('/article/apply', { wiki_id: wikiId, markdown: artDraft, current_revision: artRev, expected_revision: artRev, target_text: artDraft, replacement_text: artDraft }).then(function (d) {
              if (!d.ok && d.code === 'revision_conflict') { setArtConf({ currentRevision: d.currentRevision }); return; }
              if (d.revision != null) setArtRev(d.revision);
            }).catch(function (e) { setMsg(String(e.message || e)); });
          }
        }),
        msg ? h('div', { style: { fontSize: 10.5, color: C.muted } }, msg) : null
      );
    }

    /**
     * 页体主组件（sidebar.pages keyed slot 工厂目标）。owner props =
     * { activeThreadId }（宿主注入；本页不消费会话上下文）。
     */
    function CapsulePanel({results}) {
      const [selected,choose]=useState([])
      const [compiled,save]=useState(null)
      const [verified,showCheck]=useState(null)
      const [receipts,list]=useState([])
      const [receipt,show]=useState(null)
      const [busy,working]=useState(false)
      const [error,report]=useState('')
      const [binding,bind]=useState({threadId:'',turnId:'',outcome:''})
      const hits=results?.results??[]
      const capsule=compiled?.capsule
      useEffect(()=>{choose([]);save(null);showCheck(null)},[results])
      async function run(action){
        working(true)
        report('')
        try{await action()}catch(e){report(e.message)}finally{working(false)}
      }
      const button=(label,fn,disabled=false)=>h('button',{type:'button',disabled:busy||disabled,onClick:()=>run(fn)},label)
      const refresh=async()=>list((await api('/receipts/list')).receipts)
      const status=value=>value?.record_valid?'记录有效':value?.stale?'来源已变化':'未通过 · '+(value?.reasons||[]).join('、')
      return h('details',{style:{padding:8,overflowWrap:'anywhere'}},
        h('summary',null,'受控上下文（Capsule）'),
        h('p',null,'仅使用选中页面。最多 12 项、正文 12000 字，保留来源版本。知识页为待核摘要。'),
        !hits.length&&h('p',null,'请先检索，再选择来源。'),
        ...hits.map(hit=>h('label',{key:hit.path,style:{display:'block'}},
          h('input',{type:'checkbox',disabled:busy,checked:selected.includes(hit.path),onChange:e=>{
            choose(e.target.checked?[...selected,hit.path]:selected.filter(p=>p!==hit.path))
            save(null);showCheck(null)
          }}),hit.title||hit.path)),
        button('编译所选来源',async()=>{
          showCheck(null);save(null)
          save(await api('/capsules/compile',{wiki_id:results.wiki_id,sources:selected}))
        },!selected.length),
        compiled&&h('div',null,
          h('p',null,'选入 '+capsule.counts.items+' 项 · 正文 '+capsule.counts.chars+' 字 · 估算 '+capsule.counts.tokens+' tokens'),
          h('code',null,capsule.digest),
          ...compiled.gaps.map((g,i)=>h('p',{key:i},g.path+' · '+g.reason)),
          ...capsule.items.map(row=>h('details',{key:row.source_ref.path},
            h('summary',null,row.source_ref.path),h('p',null,row.text),h('code',null,row.source_ref.revision))),
          button('复验来源',async()=>showCheck(await api('/capsules/verify',{capsule})),!capsule.items.length),
          verified&&h('p',{role:'status'},status(verified)),
          verified?.record_valid&&h('details',null,h('summary',null,'关联实际运行回执'),
            h('p',null,'按回合核对状态。输出内容只保存摘要，关联不证明模型曾使用全部页面。'),
            ...Object.entries({threadId:'会话编号',turnId:'回合编号',outcome:'输出内容'}).map(([key,label])=>h('label',{key,style:{display:'block'}},label,
              h(key==='outcome'?'textarea':'input',{value:binding[key],onChange:e=>bind({...binding,[key]:e.target.value})}))),
            button('登记回执',async()=>{
              const row=await api('/receipts/register',{capsule,...binding})
              bind({...binding,outcome:''})
              await refresh()
              show(await api('/receipts/show',{id:row.id}))
            },Object.values(binding).some(v=>!v.trim())))),
        h('div',null,button('读取回执',refresh)),
        ...receipts.map(r=>h('div',{key:r.id},button(r.created_at+' · '+r.turn_id,async()=>{
          show(null);show(await api('/receipts/show',{id:r.id}))
        }))),
        receipt&&h('div',null,h('p',null,status(receipt)+' · 实际回合 '+(receipt.turn?.status||'未知')),
          h('p',null,receipt.current_source_stale?'当前来源已变化':'以复验时的来源为准'),
          h('code',null,receipt.outcomeDigest),button('复验回执',async()=>show(await api('/receipts/verify',{id:receipt.id})))),
        error&&h('p',{role:'alert'},error))
    }

    /**
     * P05-W50 追加（A0202）：来源绑定案例集资产页——clientBundle 直接内联
     * 自编事实索引 JSON（无仅为 JSON 转发的 API；核验状态走 /legal-snapshot/
     * catalog + import）。打开保留来源 URL/采集日期/类型；快照字节失配/缺件
     * 项标不可引用并显示具体未核状态（隔离：失配只影响该项）。模板为自写
     * 内容，不依赖外部快照。法条现行性不随本页断言（走 law-library）。
     */
    function SnapshotPanel({api}) {
      const [state,setState]=useState(null)
      const [paths,setPaths]=useState({})
      const [busy,working]=useState(false)
      const [error,report]=useState('')
      const [outcome,showOutcome]=useState(null)
      // 目录事实（版本/来源 URL/日期/类型/字节摘要）直接内联自随包 JSON；
      // 逐项核验状态走 /legal-snapshot/catalog（数据目录状态文件），不重算。
      const stateOf=id=>state?.items?.find(item=>item.source?.id===id||item.id===id)||{check:'unverified',display:'不可引用 · 快照未核（NOT_RUN）'}
      const refresh=async()=>setState(await api('/legal-snapshot/catalog'))
      useEffect(()=>{refresh().catch(e=>report(e.message))},[])
      const run=(fn)=>async()=>{working(true);report('');try{showOutcome(await fn());await refresh()}catch(e){report(e.message)}finally{working(false)}}
      const checkColor=check=>check==='verified'?'可引用':check==='self_authored'?'自写·可用':check==='disabled'?'已停用':check==='mismatch'?'失配·不可引用':check==='unverified'?'未核·不可引用':check
      const items=[
        ...catalogJson.cases.map(item=>({kind:'case',item,state:stateOf(item.source?.id)})),
        ...catalogJson.laws.map(item=>({kind:'law',item,state:stateOf(item.source?.id)})),
        ...catalogJson.templates.map(item=>({kind:'template',item,state:stateOf(item.id)})),
      ]
      return h('details',{'data-kb-snapshot-panel':'',style:{padding:8,overflowWrap:'anywhere'}},
        h('summary',null,'来源绑定案例集（AI 法律工作台 · 事实索引）'),
        h('p',null,'快照正文不随包分发（来源无许可）：由本机授权副本逐件导入并按字节摘要校验；缺件/失配项不可引用。法条现行性不随本页断言。'),
        h('div',null,h('button',{type:'button',disabled:busy,onClick:run(async()=>refresh())},'刷新核验状态')),
        h('div',null,
          h('p',{style:{fontSize:11,color:C.muted}},'目录 '+catalogJson.version+' · 核对日 '+catalogJson.reviewed_at+' · 条目 '+items.length),
          ...items.map(({kind,item,state:st})=>h('details',{key:item.id,'data-kb-catalog-item':item.id,style:{padding:'2px 0'}},
            h('summary',null,(kind==='case'?'案例 ':kind==='law'?'法条卡 ':'模板 ')+item.title+' · '+checkColor(st.check)),
            item.source?h('div',{style:{fontSize:11,color:C.muted}},
              h('div',null,'来源 '+item.source.id+' · '+item.source.url),
              h('div',null,'采集 '+item.source.retrieved_at+' · 类型 '+item.source.type+' · sha256 '+String(item.source.sha256).slice(0,16)+'…'),
              item.summaryKind?h('div',null,'摘要类别 '+item.summaryKind):item.kind?h('div',null,'模板类型 '+item.kind):null,
              h('div',{role:'status'},st.display),
              h('div',{style:{display:'flex',gap:4,paddingTop:4}},
                h('input',{'aria-label':'快照路径 '+item.source.id,placeholder:'本机授权快照路径',value:paths[item.source.id]||'',onChange:e=>setPaths({...paths,[item.source.id]:e.target.value}),style:{flex:1,minWidth:0}}),
                h('button',{type:'button',disabled:busy||!paths[item.source.id],onClick:run(async()=>api('/legal-snapshot/import',{sourceId:item.source.id,snapshotPath:paths[item.source.id]}))},'导入校验'),
                h('button',{type:'button',disabled:busy,onClick:run(async()=>api('/legal-snapshot/import',{sourceId:item.source.id,disable:st.check!=='disabled',reason:'人工停用'}))},st.check==='disabled'?'恢复':'停用'))):
              h('div',{style:{fontSize:11,color:C.muted}},(st.display||'自写模板 · 可用（不依赖外部快照）')+' · 无来源绑定（自写模板）'),
            item.boundary?h('div',{style:{fontSize:11,color:C.muted,paddingTop:2}},item.boundary):null)),
          outcome?h('p',{role:'status','data-kb-snapshot-outcome':outcome.check||outcome.ok},outcome.ok?('校验通过：'+outcome.sourceId+' · '+outcome.articles+' 条'+(outcome.duplicates?.length?' · 重复条 '+outcome.duplicates.join('、'):'')+(outcome.unsupported?.length?' · 不支持 '+outcome.unsupported.map(u=>u.label).join('、'):'')):(outcome.display+'（'+(outcome.check||'')+'）')):null
        ),
        error?h('p',{role:'alert'},error):null)
    }

    /**
     * P05-W50 追加（A0326）：法规 feed 增量人控面板——跑批/报告/覆盖缺口。
     * 同日多 run 追加不覆盖；只成功源游标前移；ANPR 只进评论待办不标已生效
     * 义务；二手未溯源不标生效并保一手/二手两个来源；覆盖缺口明示（不显示
     * 全覆盖）；未探测源标 NOT_RUN。无自动调度。
     */
    function WatchPanel({api}) {
      const [report,setReport]=useState(null)
      const [coverage,setCoverage]=useState(null)
      const [caseId,setCaseId]=useState('')
      const [configText,setConfigText]=useState('')
      const [busy,working]=useState(false)
      const [error,reportError]=useState('')
      const refresh=async()=>{
        const [rep,cov]=await Promise.all([api('/regulatory-watch/report',{}),api('/regulatory-watch/coverage',{})])
        setReport(rep);setCoverage(cov)
      }
      useEffect(()=>{refresh().catch(e=>reportError(e.message))},[])
      const run=(fn)=>async()=>{working(true);reportError('');try{await fn();await refresh()}catch(e){reportError(e.message)}finally{working(false)}}
      const statusText=status=>({ok:'成功',ok_no_new:'成功·无新增',empty:'空返回',failed:'失败',final_rule:'已生效规则',proposed_comment_window:'提案·评论期',pre_rule_comment_window:'预规则·评论待办（无已生效义务）',enforcement_action:'执法行动',guidance:'指引',notices:'通知',unverified_secondary:'二手未溯源·不标生效',unverified_manual:'人工提供·未核不标生效'})[status]||status
      const statusStyle=status=>({color:status==='failed'?C.danger:status==='unverified_secondary'||status==='unverified_manual'?'var(--ds-warning, #b8860b)':C.muted})
      return h('details',{'data-kb-watch-panel':'',style:{padding:8,overflowWrap:'anywhere'}},
        h('summary',null,'法规增量（监管 watch · 人控跑批）'),
        h('p',null,'配置/游标/报告存本机知识数据目录；原文入本案 source 库去重；每次运行都人工触发，无自动调度。'),
        h('div',{style:{display:'flex',gap:4,flexWrap:'wrap'}},
          h('input',{'aria-label':'监管跑批案件编号',placeholder:'案件编号（新条目原文入档）',value:caseId,onChange:e=>setCaseId(e.target.value),style:{flex:1,minWidth:120}}),
          h('button',{type:'button','data-kb-watch-run':'',disabled:busy,onClick:run(async()=>api('/regulatory-watch/run',{manual:true,caseId:caseId.trim()||undefined}))},'立即跑批'),
          h('button',{type:'button',disabled:busy,onClick:run(refresh)},'刷新')),
        coverage?h('div',{'data-kb-watch-coverage':'',style:{fontSize:11,color:C.muted,paddingTop:4}},
          '覆盖：已核源 '+(coverage.coverage.configured.filter(f=>f.checkedAt).length)+'/'+coverage.coverage.configured.length,
          coverage.coverage.gaps.length?h('div',{style:{color:C.danger}},'缺口（不显示全覆盖）：'+coverage.coverage.gaps.map(g=>g.target+'（'+g.note+'）').join('；')):null,
          coverage.coverage.untestedFeeds.length?h('div',null,'未探测源（NOT_RUN）：'+coverage.coverage.untestedFeeds.map(f=>f.id).join('、')):null):null,
        report?h('div',{'data-kb-watch-report':'',style:{paddingTop:4}},
          h('p',{style:{fontSize:11,color:C.muted}},'运行 '+(report.runs?.length??0)+' 次（同日追加不覆盖） · 条目 '+(report.items?.length??0)),
          ...(report.runs??[]).slice(-3).reverse().map(runRow=>h('div',{key:runRow.runId,style:{fontSize:11}},
            h('strong',null,runRow.startedAt),
            ' ',runRow.results.map(r=>r.feedId+'='+statusText(r.status)+(r.newItems?('（新 '+r.newItems+'）'):'')).join(' · '),
            runRow.coverage?.length?' · 缺口 '+runRow.coverage.length:null)),
          ...(report.items??[]).slice().reverse().map(item=>h('details',{key:item.id,'data-kb-watch-item':item.type,style:{padding:'2px 0'}},
            h('summary',{style:statusStyle(item.status)},item.title+' · '+statusText(item.status)),
            h('div',{style:{fontSize:11,color:C.muted}},
              '类型 '+item.type+' · 档 '+item.tier+(item.eventDate?' · 事件日 '+item.eventDate:'')+(item.publishedAt?' · 发布 '+item.publishedAt:''),
              item.commentDeadline?h('div',null,'评论截止 '+item.commentDeadline+'（评论待办，非已生效合规义务）'):null,
              item.primaryTrace?h('div',{style:{color:'#f8c43c'}},item.primaryTrace):null,
              h('div',null,'来源（'+item.sources.length+'，一手/二手/人工分列）：'+item.sources.map(s=>(s.scope==='secondary'?'[二手]':s.scope==='manual'?'[人工]':'[一手]')+s.feedName).join('、')),
              item.ingested===false?h('div',null,'原文入档：未入（'+(item.ingestReason||'未配置')+'）'):item.ingested?h('div',null,'原文已入本案 source 库'):null))))
          :null,
        h('details',{style:{paddingTop:4}},h('summary',null,'配置 watchlist 与源（JSON）'),
          h('textarea',{'aria-label':'监管配置 JSON',rows:5,value:configText,onChange:e=>setConfigText(e.target.value),style:{width:'100%'},placeholder:'{"watchlist":[{"region":"US-federal","regulators":["federal-register"]}],"feeds":[{"id":"fr","url":"https://...","format":"json","sinceParam":"since","jurisdictions":["US-federal"],"scope":"primary"}]}'}),
          h('button',{type:'button',disabled:busy||!configText.trim(),onClick:run(async()=>{
            const parsed=JSON.parse(configText)
            await api('/regulatory-watch/run',{configure:true,watchlist:parsed.watchlist,feeds:parsed.feeds})
          })},'保存并真实探测（新源记 checkedAt）')),
        error?h('p',{role:'alert'},error):null)
    }

    // P09-W06（A0450）：语料库品牌区——建库即有本地图标/说明候选；AI 美化显示进度与服务来源，
    // 失败保留本地图标；README 候选须人工采纳才写入库说明；运行中可手工换 logo（晚到结果不覆盖）。
    function BrandingPanel({ api, wikiId }) {
      var state0 = useState({ loading: true, status: null, error: '', notice: '', busy: false, progress: '' })
      var st = state0[0], setSt = state0[1]
      var adoptState = useState({ text: '', editing: false })
      var adopt = adoptState[0], setAdopt = adoptState[1]
      var load = function () {
        if (!wikiId) return Promise.resolve()
        setSt(function (s) { return Object.assign({}, s, { loading: true, error: '' }) })
        return api('/branding/status', { wiki_id: wikiId }).then(function (data) {
          setSt(function (s) { return Object.assign({}, s, { loading: false, status: data, error: '' }) })
          if (data && data.readme_candidate && !adopt.editing) setAdopt({ text: data.readme_candidate, editing: false })
        }).catch(function (err) { setSt(function (s) { return Object.assign({}, s, { loading: false, error: String(err && err.message ? err.message : err) }) }) })
      }
      useEffect(function () { setSt(function (s) { return Object.assign({}, s, { status: null, notice: '', error: '' }) }); setAdopt({ text: '', editing: false }); load() }, [wikiId])
      var runBranding = function (body, label) {
        setSt(function (s) { return Object.assign({}, s, { busy: true, error: '', notice: '', progress: label }) })
        return api('/branding/run', Object.assign({ wiki_id: wikiId }, body)).then(function (data) {
          if (data && data.ok === false) {
            setSt(function (s) { return Object.assign({}, s, { busy: false, progress: '', error: (data.code || 'branding_failed') + '：' + (data.error || ''), notice: 'AI 美化失败，原库与本地图标保持不变' }) })
            return null
          }
          setSt(function (s) { return Object.assign({}, s, { busy: false, progress: '', notice: '品牌已更新（' + label + '）' }) })
          return load()
        }).catch(function (err) { setSt(function (s) { return Object.assign({}, s, { busy: false, progress: '', error: String(err && err.message ? err.message : err) }) }) })
      }
      var acceptReadme = function (action) {
        setSt(function (s) { return Object.assign({}, s, { busy: true, error: '', notice: '' }) })
        return api('/branding/accept-readme', { wiki_id: wikiId, action: action, text: action === 'accept' ? adopt.text : undefined }).then(function (data) {
          if (data && data.ok === false) { setSt(function (s) { return Object.assign({}, s, { busy: false, error: (data.code || 'branding_accept_failed') + '：' + (data.error || '') }) }); return }
          setSt(function (s) { return Object.assign({}, s, { busy: false, notice: action === 'accept' ? '说明候选已采纳为库说明' : '说明候选已放弃' }) })
          return load()
        }).catch(function (err) { setSt(function (s) { return Object.assign({}, s, { busy: false, error: String(err && err.message ? err.message : err) }) }) })
      }
      if (!wikiId) return h('section', { 'data-kb-branding': '', style: { paddingBottom: 8, fontSize: 11.5, color: C.muted } }, '知识库尚未建立：上传文件或刷新后即可生成本地图标与说明候选。')
      var status = st.status || {}
      var state = status.branding_state || {}
      var local = status.local_icon || state.local_icon || null
      var ai = state.ai || null
      return h('section', { 'data-kb-branding': '', style: { paddingBottom: 10, borderBottom: '1px solid ' + C.borderSoft, display: 'flex', flexDirection: 'column', gap: 6 } },
        h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '语料库品牌 · ' + (status.name || wikiId)),
        h('div', { 'data-kb-branding-icon': '', style: { display: 'flex', gap: 10, alignItems: 'center' } },
          status.icon_data_url ? h('img', { src: status.icon_data_url, alt: '语料库图标', width: 56, height: 56, style: { borderRadius: 8, border: '1px solid ' + C.borderSoft } })
            : local && local.initials ? h('span', { 'data-kb-branding-initials': '', style: { width: 56, height: 56, borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: local.color || '#2563EB', color: '#fff', fontWeight: 700 } }, local.initials)
            : null,
          h('div', { style: { fontSize: 11, color: C.muted } },
            h('div', null, '当前图标来源：' + (state.source === 'ai' ? 'AI 美化' : state.source === 'manual' ? '手工更换' : '本地确定性图标（无联网/无 key 可用）')),
            local && local.initials ? h('div', { 'data-kb-branding-local-meta': '' }, '本地图标首字：' + local.initials + ' · 色 ' + local.color) : null,
            ai ? h('div', { 'data-kb-branding-ai-status': ai.status || '' }, 'AI 状态：' + (ai.status === 'ok' ? '成功' : ai.status === 'cancelled' ? '已取消' : '失败') + (ai.code ? '（' + ai.code + '）' : '')) : null)),
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          h('button', { type: 'button', 'data-kb-branding-run': '', disabled: st.busy, onClick: function () { runBranding({ mode: 'ai' }, 'AI 美化') } }, st.busy ? (st.progress || '处理中…') : 'AI 美化（当前配置）'),
          h('button', { type: 'button', disabled: st.busy, onClick: function () { runBranding({ mode: 'manual', icon_ref: 'manual:local-logo' }, '手工更换图标') } }, '手工换 logo'),
          h('button', { type: 'button', disabled: st.busy, onClick: function () { load() } }, '刷新品牌状态')),
        st.progress ? h('div', { role: 'status', 'data-kb-branding-progress': '', style: { fontSize: 11, color: C.muted } }, '进行中：' + st.progress + '（服务来源：' + (state.source === 'ai' ? 'AI 图像服务' : '本地 Pillow monogram') + '）') : null,
        st.error ? h('div', { role: 'alert', 'data-kb-branding-error': '', style: { fontSize: 11, color: C.danger, wordBreak: 'break-all' } }, st.error) : null,
        st.notice ? h('div', { role: 'status', style: { fontSize: 11, color: C.muted } }, st.notice) : null,
        h('div', { 'data-kb-branding-readme': '', style: { fontSize: 11, color: C.muted } },
          h('div', { style: { fontWeight: 600, color: C.ink } }, 'README 候选（人工采纳才写入库说明）'),
          h('textarea', { 'aria-label': 'README 候选', value: adopt.text, rows: 4, style: { width: '100%', fontSize: 11.5 }, onChange: function (e) { setAdopt({ text: e.target.value, editing: true }) } }),
          h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
            h('button', { type: 'button', 'data-kb-branding-accept': '', disabled: st.busy || !adopt.text.trim(), onClick: function () { acceptReadme('accept') } }, '采纳说明候选'),
            h('button', { type: 'button', 'data-kb-branding-discard': '', disabled: st.busy, onClick: function () { acceptReadme('discard') } }, '放弃候选'),
            h('button', { type: 'button', disabled: st.busy, onClick: function () { runBranding({ mode: 'readme' }, '重生成说明候选') } }, '重生成说明候选')))
      )
    }
    function KnowledgeApp({ navigationTarget, activeThreadId } = {}) {
      var tabState = useState('library');
      var tab = tabState[0], setTab = tabState[1];
      var stState = useState(null);
      var status = stState[0], setStatus = stState[1];
      var pagesState = useState([]);
      var pages = pagesState[0], setPages = pagesState[1];
      var busyState = useState(false);
      var busy = busyState[0], setBusy = busyState[1];
      var errState = useState('');
      var error = errState[0], setError = errState[1];
      var uploadState = useState(null); // {done,total} | null
      var uploading = uploadState[0], setUploading = uploadState[1];
      const [source,setSource]=useState({caseId:'',materialId:''}),[preview,setPreview]=useState(null)
      const [reading,setReading]=useState(false),readingRef=useRef(null)
      async function readStructured(){
        const request={...source,requestId:crypto.randomUUID()}
        readingRef.current=request;setReading(true);setPreview(null)
        try{
          const result=await api('/extract',request)
          if(readingRef.current===request)setPreview(result.result)
        }catch(error){if(readingRef.current===request)setPreview({error:error.message})}
        finally{if(readingRef.current===request){readingRef.current=null;setReading(false)}}
      }
      async function cancelStructured(){
        const request=readingRef.current
        if(!request)return
        try{
          await api('/extract/cancel',request)
          if(readingRef.current===request){readingRef.current=null;setReading(false);setPreview({error:'本次解析已取消'})}
        }catch(error){if(readingRef.current===request)setPreview({error:error.message})}
      }
      useEffect(()=>()=>{if(readingRef.current){const request=readingRef.current;readingRef.current=null;api('/extract/cancel',request).catch(()=>console.warn('解析已结束或取消未确认'))}},[])
      var uploadMsgState = useState('');
      var uploadMsg = uploadMsgState[0], setUploadMsg = uploadMsgState[1];
      var distillState = useState(''); // '' | '蒸馏中…' | '蒸馏完成' | '蒸馏失败'
      var distill = distillState[0], setDistill = distillState[1];
      var detailState = useState(null); // {title, content, sources:[names]} | null
      var detail = detailState[0], setDetail = detailState[1];
      var qState = useState('');
      var query = qState[0], setQuery = qState[1];
      var resultsState = useState(null);
      var results = resultsState[0], setResults = resultsState[1];
      var msgsState = useState([]);
      var messages = msgsState[0], setMessages = msgsState[1];
      var inputState = useState('');
      var input = inputState[0], setInput = inputState[1];
      var sendingState = useState(false);
      var sending = sendingState[0], setSending = sendingState[1];
      var chatErrState = useState('');
      var chatError = chatErrState[0], setChatError = chatErrState[1];
      var srcViewState = useState(null); // {title, content} | null
      var sourceView = srcViewState[0], setSourceView = srcViewState[1];
      var materialAnchor = navigationTarget?.materialAnchor;
      var sourceGeneration = useRef(0);
      useEffect(function () {
        if (!materialAnchor) return;
        var generation = ++sourceGeneration.current;
        var { caseId, sourceId: chunkId } = navigationTarget;
        var { revision, page, candidate } = materialAnchor;
        setSourceView({ title: '材料原页', pending: true });
        api('/materials/source-page', { caseId, chunkId, revision, page }).then(function (item) {
          if (generation !== sourceGeneration.current) return;
          if (item.chunkId !== chunkId || item.revision !== revision || item.page !== page) {
            setSourceView({ title: '材料原页', match: { status: 'unavailable' } });
            return;
          }
          var quote = item.quote;
          var tentative = candidate || item.source !== 'text-layer';
          var match = item.pdfBase64
            ? { status: !normalizeQuoteText(quote) ? 'fabricated' : item.source === 'missing' ? 'unavailable' : 'pdf' }
            : verifyQuote(item.content, quote, tentative);
          var citation = match.status === 'pdf'
            ? { quote, verify: (text, passage) => verifyQuote(text, passage, tentative) } : undefined;
          setSourceView({ ...item, match, citation });
        }).catch(function () {
          if (generation === sourceGeneration.current) setSourceView({ title: '材料原页', match: { status: 'unavailable' } });
        });
        return function () { sourceGeneration.current++; };
      }, [navigationTarget, materialAnchor]);
      var threadIdRef = useRef(null);
      var fileInputRef = useRef(null);
      var folderInputRef = useRef(null);
      var liveRef = useRef(true);
      // 直绑 DOM onchange（blob-script 环境下 React 顶层委托对 file input 的
      // change 事件不可依赖——probe-b14 S 相实证 setInputFiles 不触发 React
      // onChange；onchange 属性=元素直listeners，单路径无双触发）。
      var onFilesChosenRef = useRef(null);
      // P12-W19 追加：当前已登记库 id（/status 回填）、按需巡检状态、搜索反馈状态。
      var wikiIdRef = useRef(null);
      // P14-W71 追加：同 id 的渲染态镜像（VoteBlock 依 wikiId 取/投票合计）。
      var wikiIdState = useState(null);
      var wikiId = wikiIdState[0], setWikiId = wikiIdState[1];
      var patrolState = useState({ busy: false, error: '', result: null });
      var patrol = patrolState[0], setPatrol = patrolState[1];
      var feedbackState = useState(null); // {receiptId, wikiId, open, busy, done, duplicate, error}
      var feedback = feedbackState[0], setFeedback = feedbackState[1];
      var fbFormState = useState({ outcome: '', observation: '', missing_knowledge: '', missing_sources: '', incorrect_relations: '', budget_failures: '' });
      var fbForm = fbFormState[0], setFbForm = fbFormState[1];

      useEffect(function () {
        liveRef.current = true;
        return function () { liveRef.current = false; };
      }, []);

      var refreshStatus = useCallback(function () {
        return api('/status', {}).then(function (data) {
          // P12-W19 追加：回填当前已登记库 id（巡检/反馈的明确 wiki_id 来源）。
          if (data && data.wiki && data.wiki.wiki_id) {
            wikiIdRef.current = data.wiki.wiki_id;
            setWikiId(data.wiki.wiki_id); // P14-W71 追加：渲染态镜像，供投票行使用。
          }
          setStatus({ state:data.state,hint:data.hint,ksOk: Boolean(data && data.ks && data.ks.ok), wikiStatus: data && data.wiki ? data.wiki.status : null, pageCount: data && data.wiki ? data.wiki.page_count : null });
          if(!data.wiki){wikiIdRef.current=null;setWikiId(null);}
          return data;
        });
      }, []);

      var refreshPages = useCallback(function () {
        return api('/pages/list', {}).then(function (data) {
          setPages((data && data.items) || []);
        });
      }, []);

      useEffect(function () {
        refreshStatus().then(function (data) { if(data?.wiki)return refreshPages(); setPages([]); }).catch(function (err) {
          setError(String(err && err.message ? err.message : err));
        });
      }, [refreshStatus, refreshPages]);

      // ---- 上传（≤10/批分批；后触发一次蒸馏轮询到 ready/failed） ----
      var pollDistill = useCallback(function () {
        setDistill('蒸馏中…');
        var tries = 0;
        var loop = function () {
          if (!liveRef.current) return;
          tries += 1;
          api('/status', {}).then(function (data) {
            setStatus({ state:data.state,hint:data.hint,ksOk: Boolean(data && data.ks && data.ks.ok), wikiStatus: data && data.wiki ? data.wiki.status : null, pageCount: data && data.wiki ? data.wiki.page_count : null });
            var st = data && data.wiki ? data.wiki.status : null;
            if (st === 'ready') { setDistill('蒸馏完成'); refreshPages().catch(function () {}); return; }
            if (st === 'failed') { setDistill('蒸馏失败' + (data.wiki && data.wiki.error ? '：' + data.wiki.error : '')); return; }
            if (tries >= 90) { setDistill('蒸馏超时（仍在后台继续，可稍后手动刷新）'); return; }
            setTimeout(loop, 2000);
          }).catch(function () {
            if (tries >= 90) { setDistill('蒸馏状态查询超时'); return; }
            setTimeout(loop, 2000);
          });
        };
        setTimeout(loop, 1500);
      }, [refreshPages]);

      var onFilesChosen = useCallback(function (fileList) {
        var files = Array.prototype.slice.call(fileList || []);
        if (files.length === 0) return;
        var accepted = [];
        var skipped = [];
        files.forEach(function (f) {
          var rel = f.webkitRelativePath || f.name;
          if (isTextFile(rel)) accepted.push(f);
          else skipped.push(rel);
        });
        if (skipped.length > 0) {
          setUploadMsg('跳过 ' + skipped.length + ' 个非文本文件（当前通道仅收 md/txt/html 等文本类）：' + skipped.slice(0, 3).join('、') + (skipped.length > 3 ? '…' : ''));
        } else {
          setUploadMsg('');
        }
        if (accepted.length === 0) { if (fileInputRef.current) fileInputRef.current.value = ''; if (folderInputRef.current) folderInputRef.current.value = ''; return; }
        setError('');
        setDistill('');
        var seq = accepted.map(function (f) { return f; });
        var idx = 0;
        setUploading({ done: 0, total: seq.length });
        var sendNext = function () {
          if (!liveRef.current) return;
          if (idx >= seq.length) {
            setUploading(null);
            pollDistill();
            if (fileInputRef.current) fileInputRef.current.value = '';
            if (folderInputRef.current) folderInputRef.current.value = '';
            return;
          }
          var chunk = seq.slice(idx, idx + 10);
          idx += chunk.length;
          Promise.all(chunk.map(function (f) { return f.text().then(function (content) { return { filename: f.name, content: content, encoding: 'utf8' }; }); }))
            .then(function (filesPayload) { return api('/upload', { files: filesPayload }); })
            .then(function () {
              setUploading({ done: Math.min(idx, seq.length), total: seq.length });
              sendNext();
            })
            .catch(function (err) {
              setUploading(null);
              setError('上传失败：' + String(err && err.message ? err.message : err));
              if (fileInputRef.current) fileInputRef.current.value = '';
              if (folderInputRef.current) folderInputRef.current.value = '';
            });
        };
        sendNext();
      }, [pollDistill]);
      onFilesChosenRef.current = onFilesChosen;
      debugUploadRef = function (fileList) { onFilesChosen(fileList); };

      // ---- 页详情 / 原文跳转 ----
      var openPage = useCallback(function (path, title) {
        setError('');
        api('/pages/read', { refs: [path] }).then(function (data) {
          var item = (data && data.items && data.items[0]) || null;
          var content = pageTextOf(item);
          setDetail({ title: title || (item && (item.title || item.ref || path)) || path, content: content, sources: parseFrontmatterSources(content) });
        }).catch(function (err) { setError(String(err && err.message ? err.message : err)); });
      }, []);

      var openRawByName = useCallback(function (rawName, fallbackPath, title) {
        setError('');
        api('/raw/read', { filenames: [rawName] }).then(function (data) {
          var item = (data && data.items && data.items[0]) || null;
          var content = item ? String(item.content ?? item.text ?? '') : '';
          var missing = !item || item.not_found === true || !content;
          if (missing && fallbackPath) return openPage(fallbackPath, title);
          setSourceView({ title: title || rawName, content: content || '（原文为空）' });
        }).catch(function () {
          if (fallbackPath) { openPage(fallbackPath, title); return; }
          setError('原文读取失败：' + rawName);
        });
      }, [openPage]);

      /** [来源 N] 统一跳转入口（渲染链接 + 来源芯片共用）：先读蒸馏页取
       * frontmatter sources（=raw 面的原始上传文件名），再 raw/read 原文；
       * 页缺 sources 或缺原文时回退展示蒸馏页全文（不静默丢）。 */
      var jumpToSource = useCallback(function (n) {
        var src = recentSourceMap[String(n)];
        if (!src) { setError('来源 ' + n + ' 映射不存在（本轮问答未携带该来源）'); return; }
        setError('');
        api('/pages/read', { refs: [src.path] }).then(function (data) {
          var item = (data && data.items && data.items[0]) || null;
          var content = pageTextOf(item);
          var names = parseFrontmatterSources(content);
          if (names.length === 0) {
            setSourceView({ title: src.title || src.path, content: content || '（原文与蒸馏页均为空）' });
            return null;
          }
          return api('/raw/read', { filenames: names }).then(function (rawData) {
            var rawItem = (rawData && rawData.items && rawData.items[0]) || null;
            var rawContent = rawItem ? String(rawItem.content ?? rawItem.text ?? '') : '';
            if (!rawContent || (rawItem && rawItem.not_found === true)) {
              setSourceView({ title: src.title || src.path, content: content });
              return null;
            }
            setSourceView({ title: names[0], content: rawContent });
            return null;
          });
        }).catch(function (err) {
          setError('原文读取失败：' + String(err && err.message ? err.message : err));
        });
      }, []);

      // ---- P12-W19 追加：按需巡检（A1315）与搜索反馈（A0859） ----
      var runPatrol = useCallback(function () {
        if (!wikiIdRef.current) {
          setPatrol({ busy: false, error: '当前没有已登记库：先上传材料等整理完成，再对已登记库巡检。', result: null });
          return;
        }
        setPatrol({ busy: true, error: '', result: null });
        api('/patrol', { wiki_id: wikiIdRef.current }).then(function (data) {
          setPatrol({ busy: false, error: '', result: data });
        }).catch(function (err) {
          // 具名错误原样展示（KS 不可达/未登记库/重复巡检），不用空结果冒充健康。
          setPatrol({ busy: false, error: String(err && err.message ? err.message : err), result: null });
        });
      }, []);

      /** 每轮 /search 成功后签发反馈回执；签发失败＝反馈不可用（不冒充可反馈）。 */
      var issueFeedbackForResults = useCallback(function (data) {
        var hits = data && Array.isArray(data.results) ? data.results : [];
        if (hits.length === 0 || !wikiIdRef.current) { setFeedback(null); return; }
        api('/feedback/issue', { wiki_id: wikiIdRef.current, results: hits }).then(function (r) {
          setFeedback({ receiptId: r && r.receiptId, wikiId: wikiIdRef.current, open: false, busy: false, done: false, duplicate: false, error: '' });
        }).catch(function () { setFeedback(null); });
      }, []);

      var toggleFeedbackForm = useCallback(function () {
        setFeedback(function (prev) { return prev ? Object.assign({}, prev, { open: !prev.open }) : prev; });
      }, []);

      var submitFeedbackAction = useCallback(function () {
        if (!feedback || !feedback.receiptId || feedback.busy || feedback.done) return;
        var lines = function (text) { return String(text || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean); };
        setFeedback(Object.assign({}, feedback, { busy: true, error: '' }));
        api('/feedback', {
          receiptId: feedback.receiptId,
          wiki_id: feedback.wikiId,
          outcome: fbForm.outcome,
          observation: fbForm.observation,
          missing_knowledge: lines(fbForm.missing_knowledge),
          missing_sources: lines(fbForm.missing_sources),
          incorrect_relations: lines(fbForm.incorrect_relations),
          budget_failures: lines(fbForm.budget_failures)
        }).then(function (res) {
          if (res && res.code === 'feedback_duplicate') {
            setFeedback(Object.assign({}, feedback, { busy: false, duplicate: true, open: false }));
          } else if (res && res.ok) {
            setFeedback(Object.assign({}, feedback, { busy: false, done: true, open: false }));
          } else {
            setFeedback(Object.assign({}, feedback, { busy: false, error: String(res && res.error ? res.error : '提交失败') }));
          }
        }).catch(function (err) {
          setFeedback(Object.assign({}, feedback, { busy: false, error: String(err && err.message ? err.message : err) }));
        });
      }, [feedback, fbForm]);

      // ---- 检索 ----
      const [diagnostic,setDiagnostic]=useState(null),[devWiki,setDevWiki]=useState('')
      useEffect(()=>{setDiagnostic(null)},[query,devWiki,wikiId])
      const [devLimit,setDevLimit]=useState(8),[devHop,setDevHop]=useState(0)
      async function inspectSearch(mode){
        const id=devWiki.trim()||wikiId||undefined
        setBusy(true);setError('');setDiagnostic(null)
        try{
          const result=await api('/diagnostics/'+mode,{wiki_id:id,query:query.trim(),limit:Number(devLimit),
            ...(mode==='retrieve'?{hop:Number(devHop)}:{})})
          if(liveRef.current)setDiagnostic(result)
        }catch(e){setError(e.message)}finally{if(liveRef.current)setBusy(false)}
      }
      var doSearch = useCallback(function () {
        var q = query.trim();
        if (!q || busy) return;
        setBusy(true); setError(''); setDetail(null);
        setFeedback(null); // P12-W19 追加：新搜索发出后旧回执按钮立即禁用。
        api('/search', { query: q, limit: 20 }).then(function (data) {
          setResults(data || { count: 0, results: [] });
          if(data?.results?.length)issueFeedbackForResults(data); // P12-W19 追加：对当次结果签发反馈回执。
        }).catch(function (err) {
          setResults({ count: 0, results: [],state:err.state,hint:err.state?err.message:"检索未完成" });
          setError(String(err && err.message ? err.message : err));
        }).finally(function () { if (liveRef.current) setBusy(false); });
      }, [query, busy, issueFeedbackForResults]);

      // ---- AI 对话（cut-120 RAG prompt 骨架 + 侧会话复用） ----
      var pollTurn = function (threadId, turnId) {
        var deadline = Date.now() + 240000;
        var loop = function () {
          if (!liveRef.current) return Promise.reject(new Error('页面已卸载'));
          return rt('/v1/threads/' + threadId + '/turns/' + turnId, 'GET').then(function (t) {
            if (t.status === 'completed') {
              var reasoning = ((t.items || []).filter(function (i) { return (i.kind === 'assistant_reasoning' || i.kind === 'reasoning_text') && i.text; }).map(function (i) { return i.text; }).join('\n\n'));
              var text = ((t.items || []).filter(function (i) { return i.kind === 'assistant_text' && i.text; }).map(function (i) { return i.text; }).join('\n\n'));
              return { content: text, reasoning: reasoning };
            }
            if (t.status === 'failed') throw new Error(t.error || 'AI 响应失败');
            if (t.status === 'aborted') throw new Error('对话被中断');
            if (Date.now() > deadline) throw new Error('AI 响应超时');
            return new Promise(function (r) { setTimeout(r, 1000); }).then(loop);
          });
        };
        return loop();
      };

      var sendChat = useCallback(function (overrideQ) {
        // overrideQ 仅收显式字符串（debug send）；React onClick 会把事件对象当
        // 首参传入（probe-b20 chatLog 实证 q='[object Object]' 全程零命中的根
        // 因）——非串一律回退受控输入状态。
        var q = String(typeof overrideQ === 'string' ? overrideQ : input).trim();
        dlog({ step: 'send', q: q.slice(0, 40), sending: sending, inputLen: input.length });
        if (!q || sending) return;
        setSending(true); setChatError('');
        var userMsg = { role: 'user', content: q, ts: Date.now() };
        var pending = { role: 'assistant', content: '…', pending: true, sources: [], ts: Date.now() };
        setMessages(function (prev) { return prev.concat([userMsg, pending]); });
        setInput('');

        var sourceMapping = {};
        var contextText = '（未检索到相关知识库内容）';
        var citations = '无';

        api('/search', { query: q, limit: 8 }).then(function searchWithRetry(data, attempt) {
          // 检索空窗重试：KS wiki.status=ready 不代表检索索引立即可查（ready 后
          // 索引可见性有秒级滞后，probe-b18 实证：发送瞬窗两查皆 0、数秒后同查
          // 询 2 命中）——空窗最多重试 3 次 ×3s，仍空按无检索内容应答（不静默
          // 丢，回答会如实说明依据不足）。
          attempt = attempt || 0;
          dlog({ step: 'search', attempt: attempt, count: data && data.count, hits: data && data.results ? data.results.length : null });
          if ((data && data.count) > 0) return data;
          if(data?.state&&data.state!=='ready_no_hits')throw new Error(data.hint||data.state);
          if (!(data && data.results) || attempt >= 3) return data;
          return new Promise(function (r) { setTimeout(r, 3000); }).then(function () {
            return api('/search', { query: q, limit: 8 }).then(function (d2) { return searchWithRetry(d2, attempt + 1); });
          });
        }).then(function (data) {
          var hits = (data && data.results) || [];
          if (hits.length === 0) return null;
          var top = hits.slice(0, 6);
          top.forEach(function (s, i) {
            var path = String(s.path || '');
            sourceMapping[String(i + 1)] = { path: path, title: String(s.title || path) };
          });
          setRecentSourceMap(sourceMapping);
          return api('/pages/read', { refs: top.map(function (s) { return String(s.path); }) }).then(function (pd) {
            var items = (pd && pd.items) || [];
            var parts = items.map(function (it) { return pageTextOf(it).slice(0, 1600); }).filter(Boolean);
            contextText = parts.join('\n\n---\n\n').slice(0, 4000) || contextText;
            citations = top.map(function (s, i) {
              return '[来源 ' + (i + 1) + '] ' + String(s.title || s.path) + '（' + String(s.path) + (s.score!=null?'，本次检索分 '+s.score:'')+'）';
            }).join('\n') || citations;
            return null;
          });
        }).then(function () {
          var prompt = '你是一个专业的法律知识助手。请基于以下从知识库中检索到的相关内容回答用户的问题。\n\n'
            + '## RAG 检索上下文\n' + contextText + '\n\n'
            + '## 可引用来源\n' + citations + '\n\n'
            + '## 用户问题\n' + q + '\n\n'
            + '## 回答要求\n'
            + '直接回答用户问题，不要在回答开头重复、改写或概括用户问题；引用来源时请标注对应的 [来源编号]（如 [来源 1]），不要编造未出现在上下文中的依据。如果内容不足以回答问题，请明确说明。';
          var ensureThread = threadIdRef.current
            ? Promise.resolve(threadIdRef.current)
            : Promise.resolve().then(function () {
                var dsGui = window.dsGui;
                return Promise.resolve(dsGui.getSettings ? dsGui.getSettings() : null).then(function (settings) {
                  var model = settings && settings.agents && settings.agents.juscite && settings.agents.juscite.model ? String(settings.agents.juscite.model).trim() : '';
                  var body = { workspace: (settings && settings.workspaceRoot) || '', title: ('知识库问答 · ' + q.slice(0, 24)), relation: 'side' };
                  if (model) body.model = model;
                  return rt('/v1/threads', 'POST', body).then(function (t) {
                    threadIdRef.current = t.id;
                    return t.id;
                  });
                });
              });
          return ensureThread.then(function (threadId) {
            return rt('/v1/threads/' + threadId + '/turns', 'POST', { prompt: prompt }).then(function (tr) {
              return pollTurn(threadId, tr.turnId);
            });
          });
        }).then(function (answer) {
          setMessages(function (prev) {
            return prev.map(function (m) {
              if (m !== pending) return m;
              return Object.assign({}, m, {
                pending: false,
                content: (answer && answer.content) || '（AI 未返回任何内容）',
                reasoning: (answer && answer.reasoning) || '',
                sources: Object.keys(sourceMapping).map(function (k) { return { n: k, title: sourceMapping[k].title }; })
              });
            });
          });
          dlog({ step: 'answered', sources: Object.keys(sourceMapping).length });
        }).catch(function (err) {
          dlog({ step: 'error', err: String(err && err.message ? err.message : err).slice(0, 120) });
          setMessages(function (prev) { return prev.filter(function (m) { return m !== pending; }); });
          setChatError(String(err && err.message ? err.message : err));
        }).finally(function () { if (liveRef.current) setSending(false); });
      }, [input, sending]);
      debugSendRef = function (q) { sendChat(q); };

      // [来源 N] 点击：容器级事件委托（渲染 HTML 里的 <a data-kb-source-ref>）
      var onSourceClick = function (event) {
        var target = event.target;
        while (target && target !== event.currentTarget) {
          if (target.getAttribute && target.getAttribute('data-kb-source-ref')) {
            event.preventDefault();
            jumpToSource(target.getAttribute('data-kb-source-ref'));
            return;
          }
          target = target.parentNode;
        }
      };

      // ---- 渲染 ----
      var statusPill = h(StatusPill, { status: status });
      var header = h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, padding: '2px 2px 6px' } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
          h('span', { style: { color: C.accent, display: 'flex' } }, svg(I_BOOK, 15)),
          h('span', { style: { fontSize: 13, fontWeight: 600, color: C.ink } }, '知识库')
        ),
        statusPill
      );
      var tabs = h('div', { style: { display: 'flex', gap: 6, paddingBottom: 8 } },
        h(TabButton, { tag: 'library', active: tab === 'library', onClick: function () { setTab('library'); setSourceView(null); }, icon: svg(I_FOLDER, 13), label: '库面' }),
        h(TabButton, { tag: 'chat', active: tab === 'chat', onClick: function () { setTab('chat'); setDetail(null); }, icon: svg(I_CHAT, 13), label: '问答' })
      );

      var uploadBlock = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 8 } },
        h('div', { style: { display: 'flex', gap: 6 } },
          h('button', {
            type: 'button', 'data-kb-upload-btn': '', onClick: function () { fileInputRef.current && fileInputRef.current.click(); },
            style: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, padding: '6px 0', fontSize: 12, borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: C.ink, cursor: 'pointer' }
          }, svg(I_UPLOAD, 13), '上传文件'),
          h('button', {
            type: 'button', 'data-kb-upload-folder-btn': '', onClick: function () { folderInputRef.current && folderInputRef.current.click(); },
            style: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, padding: '6px 0', fontSize: 12, borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: C.ink, cursor: 'pointer' }
          }, svg(I_FOLDER, 13), '上传文件夹')
        ),
        h('input', {
          ref: function (el) {
            fileInputRef.current = el;
            if (el) el.onchange = function (e) { if (onFilesChosenRef.current) onFilesChosenRef.current(e.target.files); };
          },
          type: 'file', multiple: true, 'data-kb-upload-input': '',
          accept: TEXT_EXTS.join(','), style: { display: 'none' }
        }),
        h('input', {
          ref: function (el) {
            folderInputRef.current = el;
            if (el) el.onchange = function (e) { if (onFilesChosenRef.current) onFilesChosenRef.current(e.target.files); };
          },
          type: 'file', multiple: true, 'data-kb-upload-folder-input': '',
          webkitdirectory: 'true', directory: 'true', style: { display: 'none' }
        }),
        h(Questions,{api,initialCase:navigationTarget?.caseId}),
        h('details',null,h('summary',null,'预读本案已登记材料'),
          ['caseId','materialId'].map(key=>h('label',{key},key==='caseId'?'案件编号':'材料编号',
            h('input',{value:source[key],disabled:reading,onChange:e=>{setPreview(null);setSource({...source,[key]:e.target.value})}}))),
          h('button',{disabled:!source.caseId||!source.materialId,onClick:reading?cancelStructured:readStructured},reading?'取消解析':'解析预览'),
          preview&&h('div',null,preview.error||[preview.truncated?'已截断':'',preview.needs_ocr?'需补充 OCR':'',...(preview.warnings||[]).map(w=>w.message)].join(' '),
            h('pre',{style:{maxHeight:240,overflow:'auto',whiteSpace:'pre-wrap'}},preview.text))),
        uploading ? h('div', { 'data-kb-upload-status': '', style: { fontSize: 11, color: C.muted } },
          '上传中 ' + uploading.done + '/' + uploading.total + '…') : null,
        uploadMsg ? h('div', { 'data-kb-upload-skip': '', style: { fontSize: 11, color: C.muted, wordBreak: 'break-all' } }, uploadMsg) : null,
        distill ? h('div', { 'data-kb-distill-status': '', style: { fontSize: 11, color: distill.indexOf('失败') >= 0 ? C.danger : (distill === '蒸馏完成' ? C.accent : C.muted) } }, distill) : null
      );

      const [expanded,setExpanded]=useState(false),[purpose,setPurpose]=useState('verify')
      const [retrieval,setRetrieval]=useState(null),pending=useRef(null)
      function cancelSearch(){
        const requestId=pending.current
        pending.current=null
        if(requestId) api('/materials/search',{expanded:true,cancel:true,requestId})
          .catch(err=>{if(liveRef.current)setError('取消检索未获确认 '+err.message)})
      }
      useEffect(()=>{
        setRetrieval(null)
        return ()=>{if(pending.current){cancelSearch();setBusy(false)}}
      },[query,source.caseId,expanded,purpose])
      async function searchMaterials(review) {
        const caseId=source.caseId.trim()
        if(!caseId||!query.trim()){setError('请填写案件编号和检索词');return}
        const requestId=crypto.randomUUID()
        pending.current=requestId
        setBusy(true);setError('');setRetrieval(null);setResults(null);setFeedback(null)
        try {
          const data=await api('/materials/search',{expanded:true,scope:'current_case',requestId,query:query.trim(),caseId,purpose,review})
          if(liveRef.current&&pending.current===requestId)setRetrieval(data)
        }catch(err){
          if(liveRef.current&&pending.current===requestId)setError(err.message)
        }finally{
          if(pending.current===requestId){pending.current=null;if(liveRef.current)setBusy(false)}
        }
      }
      const plan=retrieval?.plan
      const retrievalStatus=(on,used)=>used?'已采用':on?'未采用':'未启用'
      const advancedBlock=h('div',{style:{paddingBottom:8,overflowWrap:'anywhere'}},
        h('label',null,h('input',{type:'checkbox',checked:expanded,onChange:e=>{setExpanded(e.target.checked);setResults(null);setFeedback(null)}}),'扩展检索（本案已发布材料）'),
        expanded&&h('div',null,
          h('input',{'aria-label':'检索案件编号',placeholder:'案件编号',value:source.caseId,disabled:reading,onChange:e=>{setPreview(null);setSource({...source,caseId:e.target.value})}}),
          h('select',{'aria-label':'检索目的',value:purpose,onChange:e=>setPurpose(e.target.value)},
            [['verify','核对'],['quote','引用'],['timeline','时间线']].map(([value,label])=>h('option',{key:value,value},label))),
          pending.current&&h('button',{onClick:()=>{cancelSearch();setBusy(false)}},'取消检索'),
          retrieval&&h('div',{'aria-live':'polite'},
            !plan?h('p',null,'字段查询仅使用原词'):h('div',null,
              h('p',null,'原查询 '+plan.queries[0]+' · '+plan.mode+' · 已执行扩展 '+(plan.executed?.slice(1).join('、')||'无')),
              h('p',null,'语义 '+retrievalStatus(plan.semanticEnabled,plan.semanticApplied)+' · 精排 '+retrievalStatus(plan.rerankEnabled,plan.rerankApplied)+' · 模型用量 '+(plan.usage?.totalTokens??'无记录')),
              h('p',null,'未读 '+plan.unread.count+' 块 '+plan.unread.documents.join('、')),
              plan.reasons.length>0&&h('p',null,'保留本地结果 · '+plan.reasons.join('、')),
              plan.reasons.includes('review_required')&&h('button',{onClick:()=>searchMaterials({preview:true})},'预览脱敏出站内容'),
              plan.preview&&h('details',null,h('summary',null,'逐项审阅出站内容（两分钟内有效）'),
                h('pre',{style:{whiteSpace:'pre-wrap'}},JSON.stringify(plan.preview.payload,null,2)),
                h('button',{onClick:()=>searchMaterials({ticket:plan.preview.ticket,confirm:true})},'我已核对，发送本次内容')),
              plan.capsule&&h('ol',null,plan.capsule.parts.filter(p=>p.text).map(p=>h('li',{key:p.chunkId},p.assessment.day,' ',p.text,' · ',p.chunkId,' ',p.assessment.gaps.join('、'))))),
            h('p',null,'候选 '+retrieval.items.length+' 条，请回原文核对'),
            retrieval.items.map(item=>h('details',{key:item.chunkId||item.id},h('summary',null,item.documentTitle||item.title||item.chunkId,' · ',item.page||'页码待核',' · ',item.revision),item.quote||item.content)))))
      var searchBlock = h('div', { style: { display: 'flex', gap: 6, paddingBottom: 8 } },
        h('input', {
          value: query, 'data-kb-search-input': '',
          onChange: function (e) { setQuery(e.target.value); },
          onKeyDown: function (e) { if (e.key === 'Enter' && !busy) expanded ? searchMaterials() : doSearch(); },
          placeholder: '检索知识库…',
          style: { flex: 1, minWidth: 0, height: 30, fontSize: 12.5, borderRadius: 8, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '0 8px', outline: 'none', boxSizing: 'border-box' }
        }),
        h('button', {
          type: 'button', 'data-kb-search-btn': '', onClick: expanded?()=>searchMaterials():doSearch, disabled: busy,
          style: { display: 'flex', alignItems: 'center', gap: 4, padding: '0 10px', height: 30, fontSize: 12, borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: C.ink, cursor: 'pointer' }
        }, svg(I_SEARCH, 13), '检索')
      );

      var resultRows = null;
      if (results) {
        var hits = results.results || [];
        // P05-W50 追加：检索回执三件分区展示 + 同参复验（stale 标注）。
        var receiptBlock = results.receipt ? h('details', { 'data-kb-receipt': '', style: { fontSize: 11, color: C.muted, padding: '2px 2px 4px' } },
          h('summary', null, '检索回执 · ' + String(results.receipt.query_plan_sha256).slice(0, 12) + '… · 来源分区 ' + (results.receipt.origin === 'user_original' ? '用户原件' : 'wiki 提炼')),
          h('div', null,
            h('div', null, '计划：' + JSON.stringify(results.receipt.query_plan)),
            h('div', null, '来源绑定 ' + (results.receipt.source_bindings?.length ?? 0) + ' 条 · 事件头 ' + results.receipt.audit_head?.kind + (results.receipt.audit_head?.digest ? '（' + String(results.receipt.audit_head.digest).slice(0, 12) + '…）' : '')),
            h('div', null, '缺口：' + results.receipt.gaps.join('、') + (results.receipt.gaps.includes('legal_source_partition_not_connected') ? '（未接已核法源分区——检索结果不作法律效力认定）' : '')),
            h('div', null, 'legal_authority=' + results.receipt.legal_authority + '（不借 official 标签）'),
            h('button', {
              type: 'button', 'data-kb-receipt-replay': '', disabled: busy,
              onClick: function () {
                var receipt = results.receipt;
                setBusy(true);
                api('/search', { query: receipt.query_plan.query, limit: receipt.query_plan.limit, hop: receipt.query_plan.hop, wiki_id: receipt.query_plan.wiki_id || undefined, receipt: receipt })
                  .then(function (data) { setResults(data || { count: 0, results: [] }); })
                  .catch(function (err) { setError(String(err && err.message ? err.message : err)); })
                  .finally(function () { if (liveRef.current) setBusy(false); });
              }
            }, '同参复验本回执'),
            results.receipt_verification ? h('div', { 'data-kb-receipt-verification': results.receipt_verification.stale ? 'stale' : String(results.receipt_verification.valid), role: 'status' },
              results.receipt_verification.stale ? '回执已过期（' + results.receipt_verification.reasons.join('、') + '）' : results.receipt_verification.valid ? '回执复验有效：同源同计划，来源未变化' : '复验未通过：' + results.receipt_verification.reasons.join('、')) : null
          )) : null;
        resultRows = h('div', { 'data-kb-search-results': '', 'data-kb-state':results.state, style: { paddingBottom: 8 } },
          hits.length>0&&h('div', { style: { fontSize: 11, color: C.muted, padding: '0 2px 4px' } }, '检索命中 ' + (results.count || hits.length) + ' 条'),
          hits.length === 0 ? h('div', { style: { fontSize: 11.5, color: C.muted, padding: '2px 2px 6px' } }, results.hint||'本次未返回结果，知识库状态未确认') : null,
          hits.map(function (s, i) {
            return h(Row, {
              key: 'r' + i, tag: 'search', icon: svg(I_DOC, 13),
              title: String(s.title || s.path || ('结果 ' + (i + 1))),
              subtitle: (s.score != null ? '本次检索分 ' + s.score + ' · ' : '') + String(s.snippet || s.path || '').slice(0, 60),
              onClick: function () { openPage(String(s.path), String(s.title || s.path)); }
            });
          }),
          receiptBlock,
          // P12-W19 追加：绑定当次搜索回执的反馈按钮（结果列表尾部）。
          renderFeedbackButtons(feedback, fbForm, setFbForm, submitFeedbackAction, toggleFeedbackForm)
        );
      }

      var pageRows = h('div', { 'data-kb-pages-list': '', style: { paddingBottom: 8 } },
        h('div', { style: { fontSize: 11, color: C.muted, padding: '0 2px 4px' } }, '库内页面 ' + pages.length),
        pages.length === 0 && !busy ? h('div', { style: { fontSize: 11.5, color: C.muted, padding: '2px 2px 6px' } }, '库为空。上传 md/txt 等文本文件后自动蒸馏成页。') : null,
        pages.map(function (p, i) {
          var path = String(p.path || p.ref || '');
          var title = String(p.title || path || ('页 ' + (i + 1)));
          return h(Row, { key: 'p' + i, tag: 'page', icon: svg(I_DOC, 13), title: title, subtitle: path, onClick: function () { openPage(path, title); } });
        })
      );

      // P12-W19 追加：按需巡检块（库面底部）——「巡检此库」按钮 + 四区巡检面板。
      var patrolBlock = h('div', { 'data-kb-patrol-block': '', style: { display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 8 } },
        h('button', {
          type: 'button', 'data-kb-patrol-btn': '', disabled: patrol.busy,
          onClick: runPatrol,
          style: { alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, padding: '5px 12px', borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: patrol.busy ? C.faint : C.ink, cursor: patrol.busy ? 'default' : 'pointer' }
        }, svg(I_SEARCH, 13), patrol.busy ? '巡检中…' : '巡检此库'),
        patrol.error ? h('div', { 'data-kb-patrol-error': '', style: { fontSize: 11, color: C.danger, wordBreak: 'break-all' } }, patrol.error) : null,
        patrol.busy ? h('div', { style: { fontSize: 11, color: C.muted } }, '单次只读巡检进行中（页面关闭即结束）。') : null,
        renderPatrolPanel(patrol)
      );

      var libraryView = h('div', { style: { display: 'flex', flexDirection: 'column', minHeight: 0, overflowY: 'auto', flex: 1 } },
        uploadBlock,
        searchBlock,
        h(SourceManager,{api,initialCase:navigationTarget?.caseId,wiki:wikiId}),
        h('div', { 'data-kb-p13-w44': '', style: { display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 2px', borderTop: '1px solid ' + C.borderSoft } },
          h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '巡检候选与投影预览（authority=derived，仅提示不改事实）'),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
            h('button', { type: 'button', 'data-kb-patrol-candidates-btn': '', onClick: function () { void api('/patrol/candidates', {}).catch(function (e) { setError(e.message); }); }, style: { fontSize: 11.5, padding: '3px 8px', borderRadius: 6, border: '1px solid ' + C.borderSoft, background: C.card, color: C.ink, cursor: 'pointer' } }, '查看待审候选'),
            h('button', { type: 'button', 'data-kb-projections-preview-btn': '', onClick: function () { void api('/projections/preview', { sources: [] }).catch(function (e) { setError(e.message); }); }, style: { fontSize: 11.5, padding: '3px 8px', borderRadius: 6, border: '1px solid ' + C.borderSoft, background: C.card, color: C.ink, cursor: 'pointer' } }, '投影差异预览'),
            h('button', { type: 'button', 'data-kb-projections-activate-btn': '', onClick: function () { void api('/projections/activate', { sources: [] }).catch(function (e) { setError(e.message); }); }, style: { fontSize: 11.5, padding: '3px 8px', borderRadius: 6, border: '1px solid ' + C.borderSoft, background: C.card, color: C.ink, cursor: 'pointer' } }, '激活派生页（失败保旧页）')
          )
        ),
        h(ImaPanel,{api,threadId:activeThreadId,key:activeThreadId}),
        h(ResearchPanel,{api,initialCase:navigationTarget?.caseId,verifyQuote,activeThreadId}),
        !expanded&&h('details',{'data-kb-dev':'',style:{paddingBottom:8}},
          h('summary',null,'开发者模式 · 只读检索诊断'),
          h('p',null,'采用上方查询词，仅查本机，不创建知识库或保存诊断词。下方显示最近一次结果。'),
          h('label',null,'知识库 ID ',h('input',{value:devWiki,placeholder:wikiId||'当前默认库',onChange:e=>setDevWiki(e.target.value)})),
          h('label',null,' 返回上限 ',h('input',{type:'number',min:1,max:100,value:devLimit,onChange:e=>setDevLimit(e.target.value)})),
          h('label',null,' 图跳数 ',h('input',{type:'number',min:0,max:5,value:devHop,onChange:e=>setDevHop(e.target.value)})),
          h('button',{type:'button',disabled:busy||!query.trim(),onClick:()=>inspectSearch('retrieve')},'诊断本次检索'),
          h('button',{type:'button',disabled:busy||!query.trim()||!(devWiki.trim()||wikiId),onClick:()=>inspectSearch('compare')},'对照 0 跳与 2 跳'),
          diagnostic&&h('div',{role:'status','data-kb-diagnostic':diagnostic.state},
            diagnostic.wiki_id&&h('p',null,'目标库 '+diagnostic.wiki_id),
            h('p',null,diagnostic.hint,' ',diagnostic.notice||''),
            diagnostic.forwarded&&h('p',null,'实际转发上限 '+diagnostic.forwarded.limit+'，图跳数 '+diagnostic.forwarded.hop+'，命中 '+(diagnostic.hitCount??'未知')+'。候选拒绝原因不可得。'),
            diagnostic.comparable===false&&h('p',null,'不可比较，失败分支 '+diagnostic.failedBranch),
            diagnostic.plans?.map(plan=>h('section',{key:plan.hop},h('strong',null,plan.hop+' 跳，返回上限 '+plan.limit+'，命中 '+plan.hitCount),
              h('ol',null,plan.paths.map((path,i)=>h('li',{key:i},path))),h('p',null,'独有页 '+(plan.only.join('、')||'无')))),
            diagnostic.intersection&&h('p',null,'共同页 '+(diagnostic.intersection.join('、')||'无')))),
        advancedBlock,
        resultRows,
        h(CapsulePanel,{results}),
        h(SnapshotPanel,{api}),
        h(WatchPanel,{api}),
        h(BrandingPanel, { api: api, wikiId: wikiId }),
        h(LibraryExtensionsPanel, { wikiId: wikiId }),
        pageRows,
        h(VoteBlock, { wikiId: wikiId }), // P14-W71 追加：库投票行（up/down/撤票/票态/合计 + 角标）。
        patrolBlock
      );

      var detailView = detail ? h('div', { 'data-kb-page-view': '', style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 4, paddingBottom: 6 } },
          h('button', {
            type: 'button', 'data-kb-back-btn': '', onClick: function () { setDetail(null); },
            style: { display: 'flex', alignItems: 'center', gap: 2, fontSize: 12, color: C.muted, background: 'transparent', border: 'none', cursor: 'pointer', padding: '2px 4px' }
          }, svg(I_BACK, 13), '返回'),
          h('span', { style: { fontSize: 12.5, fontWeight: 600, color: C.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 } }, detail.title)
        ),
        h('div', {
          'data-kb-page-content': '', onClick: onSourceClick,
          dangerouslySetInnerHTML: { __html: renderMarkdown(detail.content || '（空页）') },
          style: { fontSize: 12.5, lineHeight: 1.6, color: C.ink, whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowY: 'auto', flex: 1, minHeight: 0, background: C.card, border: '1px solid ' + C.borderSoft, borderRadius: 9, padding: '8px 10px' }
        }),
        detail.sources && detail.sources.length > 0 ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 6 } },
          detail.sources.map(function (name) {
            return h('button', {
              key: name, type: 'button', 'data-kb-raw-link': '', onClick: function () { openRawByName(name, null, name); },
              style: { fontSize: 11, color: C.accent, background: 'transparent', border: '1px solid ' + C.borderSoft, borderRadius: 999, padding: '2px 8px', cursor: 'pointer', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
            }, '原文 · ' + name);
          })
        ) : null
      ) : null;

      var chatView = h('div', { style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 } },
        h('div', {
          'data-kb-chat-messages': '', onClick: onSourceClick,
          style: { flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, padding: '2px 0 6px' }
        },
          messages.length === 0 ? h('div', { style: { fontSize: 11.5, color: C.muted, padding: '8px 2px' } }, '就库内资料提问（自动检索并引用 [来源 N]，点来源跳原文）。') : null,
          messages.map(function (m, i) {
            var isUser = m.role === 'user';
            return h('div', { key: 'm' + i, style: { display: 'flex', justifyContent: isUser ? 'flex-end' : 'flex-start' } },
              h('div', {
                'data-kb-message': isUser ? 'user' : 'assistant',
                style: {
                  maxWidth: '92%', padding: '7px 10px', borderRadius: 12, fontSize: 12.5, lineHeight: 1.6,
                  whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                  border: '1px solid ' + (isUser ? 'transparent' : C.borderSoft),
                  background: isUser ? 'color-mix(in srgb, ' + C.accent + ' 16%, transparent)' : C.card,
                  color: C.ink
                }
              },
                h('div', { dangerouslySetInnerHTML: { __html: renderMarkdown(m.content) } }),
                !isUser && m.sources && m.sources.length > 0 ? h('div', { 'data-kb-source-chips': '', style: { display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 6 } },
                  m.sources.map(function (s) {
                    return h('button', {
                      key: s.n, type: 'button', 'data-kb-source-chip': '', 'data-kb-source-ref': s.n,
                      onClick: function () { jumpToSource(s.n); },
                      style: { fontSize: 11, color: C.accent, background: 'transparent', border: '1px solid ' + C.borderSoft, borderRadius: 999, padding: '1px 8px', cursor: 'pointer', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
                    }, '[来源 ' + s.n + '] ' + s.title);
                  })
                ) : null
              )
            );
          })
        ),
        chatError ? h('div', { 'data-kb-chat-error': '', style: { fontSize: 11, color: C.danger, padding: '0 2px 4px', wordBreak: 'break-all' } }, chatError) : null,
        h('div', { style: { display: 'flex', gap: 6, paddingBottom: 2 } },
          h('input', {
            value: input, 'data-kb-chat-input': '',
            onChange: function (e) { setInput(e.target.value); },
            onKeyDown: function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } },
            placeholder: sending ? '回答中…' : '就知识库提问…', disabled: sending,
            style: { flex: 1, minWidth: 0, height: 32, fontSize: 12.5, borderRadius: 10, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '0 9px', outline: 'none', boxSizing: 'border-box' }
          }),
          h('button', {
            type: 'button', 'data-kb-chat-send': '', onClick: function () { sendChat(); }, disabled: sending || !input.trim(),
            style: { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, borderRadius: 10, border: '1px solid ' + C.borderSoft, background: C.card, color: C.accent, cursor: input.trim() && !sending ? 'pointer' : 'default' }
          }, svg(I_SEND, 14))
        )
      );

      var sourceMatch = sourceView?.match;
      var sourceStatus = sourceMatch && {
        exact: '已核对逐字引文', candidate: '定位候选（非逐字）', mismatch: '原页未匹配引文',
        ambiguous: '引文在本页多处重复', fabricated: '缺少逐字引文', unavailable: '无源或原页不可读取'
      }[sourceMatch.status];
      var sourceContent = sourceView?.content;
      if (sourceMatch?.status === 'exact') {
        sourceContent = [
          sourceContent.slice(0, sourceMatch.charStart),
          h('mark', { key: 'quote', 'data-kb-char-start': sourceMatch.charStart,
            style: { background: 'rgba(58, 200, 123, .32)', color: 'inherit' } },
            sourceContent.slice(sourceMatch.charStart, sourceMatch.charEnd)),
          sourceContent.slice(sourceMatch.charEnd)
        ];
      }
      if (sourceView?.pdfBase64) {
        var PdfPreview = window.__ModuleLoader__.require('juscite/pdf-preview');
        sourceContent = h(React.Suspense, { fallback: h('div', { role: 'status' }, '正在加载 PDF…') },
          h(PdfPreview, { base64Content: sourceView.pdfBase64, fileName: sourceView.title,
            pageNumber: sourceView.page, citation: sourceView.citation }));
      }
      var sourceOverlay = sourceView ? h('div', {
        'data-kb-source-view': '',
        style: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', background: 'var(--ds-bg, inherit)', padding: 6, boxSizing: 'border-box', zIndex: 5 }
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 4, paddingBottom: 6 } },
          h('button', {
            type: 'button', 'data-kb-source-back-btn': '', onClick: function () { sourceGeneration.current++; setSourceView(null); },
            style: { display: 'flex', alignItems: 'center', gap: 2, fontSize: 12, color: C.muted, background: 'transparent', border: 'none', cursor: 'pointer', padding: '2px 4px' }
          }, svg(I_BACK, 13), '返回'),
          h('span', { style: { fontSize: 12.5, fontWeight: 600, color: C.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 } }, '来源 · ' + sourceView.title)
        ),
        sourceView.pending && h('div', { role: 'status' }, '正在读取原页…'),
        sourceStatus && h('div', { role: 'status', 'data-kb-quote-status': sourceMatch.status,
          'data-kb-source-page': sourceView.page,
          style: sourceMatch.status === 'candidate' ? { background: 'rgba(248, 196, 60, .28)' } : undefined }, sourceStatus),
        h('div', {
          'data-kb-source-content': '',
          style: { fontSize: 12, lineHeight: 1.6, color: C.ink, whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowY: 'auto', flex: 1, minHeight: 0, background: C.card, border: '1px solid ' + C.borderSoft, borderRadius: 9, padding: '8px 10px' }
        }, sourceContent)
      ) : null;

      return h('div', {
        'data-kb-app': '',
        onClick: onSourceClick,
        style: {
          position: 'relative', display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0,
          overflow: 'hidden', fontSize: 12.5, color: C.ink, boxSizing: 'border-box'
        }
      },
        header,
        tabs,
        error ? h('div', { 'data-kb-error': '', style: { fontSize: 11.5, color: C.danger, padding: '0 2px 6px', wordBreak: 'break-all' } }, error) : null,
        tab === 'library' ? (detail ? detailView : libraryView) : chatView,
        sourceOverlay
      );
    }

    // ------------------------------------------------------------------
    // apply：sidebar.pages keyed slot 登记 + 会话域清空自愈（具名边界见头注）
    // ------------------------------------------------------------------

    var keepAliveTimers = [];
    var registeredDisposers = [];

    function registerOnce(ctx) {
      var dispose = ctx.slots.register(SLOT_DECL, function (props) {
        return h(KnowledgeApp, props || {});
      });
      registeredDisposers.push(dispose);
      return dispose;
    }

    export default {
      name: 'juscite-knowledge-client',
      inject: ['slots'],
      apply: function (ctx) {
        var current = registerOnce(ctx);
        // 会话域自愈（行在场守卫式）：壳 AppShell 于 thread 切换 clearSessionScope
        // 清空全部登记（批4-01 钉定 scope，re-register 事件面=design.md v2 残项）。
        // 检测信号=侧栏插件行在 DOM 的在场性（宿主公开渲染面，零壳内省）：行在
        // =登记活着，零扰动（早期无条件 dispose+register 每次生成新 entryId →
        // React key 变化 → 页体整组件周期重挂、状态清零——probe-b14 多轮随机步
        // 骤失败的已证根因，故只补登记不做周期性换登记）；行消失=被清空，disposer
        // 先行 + 重登记（恰一登记项，零重复）。
        var timer = setInterval(function () {
          var alive = false;
          try {
            var btns = document.querySelectorAll('button[data-sidebar-hover-target]');
            for (var i = 0; i < btns.length; i++) {
              if ((btns[i].textContent || '').indexOf('知识库') >= 0) { alive = true; break; }
            }
          } catch (e) { alive = true; /* DOM 不可读时不扰动 */ }
          if (alive) return;
          try { current(); } catch (e) { /* 已被清空的登记项 disposer 幂等 */ }
          registeredDisposers = [];
          current = registerOnce(ctx);
        }, 2000);
        keepAliveTimers.push(timer);

        // 探针诊断面（非产品功能）：renderMarkdown/markSourceReferences 纯函数
        // + 最近来源映射读面。卸载（清单去行）后本面随 bundle 消失=无死入口。
        if (typeof window !== 'undefined') {
          window.__JUSCITE_KB_DEBUG__ = {
            version: 1,
            markSourceReferences: markSourceReferences,
            renderMarkdown: renderMarkdown,
            parseFrontmatterSources: parseFrontmatterSources,
            renderLibraryManager: renderLibraryManager,
            renderLineagePanel: renderLineagePanel,
            renderArticleEditor: renderArticleEditor,
            jumpToPdfSource: function (target, totalPages) {
              var src = target && target.sourceId ? String(target.sourceId) : '';
              var pg = Number(target && target.pageNumber);
              var validPage = Number.isInteger(pg) && pg >= 1 && (!totalPages || pg <= totalPages);
              var r = target && target.rect;
              var validRect = r && typeof r.x === 'number' && typeof r.y === 'number' && r.width > 0 && r.height > 0
                ? { x: r.x, y: r.y, width: r.width, height: r.height }
                : null;
              var res = {
                ok: Boolean(src && validPage),
                sourceId: src,
                pageNumber: validPage ? pg : 0,
                rect: validRect,
                quote: String((target && target.quote) || '')
              };
              debugLog.push({ event: 'pdf_source_jump', target: res });
              return res;
            },
            sources: function () { return JSON.parse(JSON.stringify(recentSourceMap)); },
            upload: function (fileList) {
              if (!debugUploadRef) return false;
              debugUploadRef(fileList);
              return true;
            },
            send: function (q) {
              if (!debugSendRef) return false;
              debugSendRef(String(q || ''));
              return true;
            },
            log: function () { return JSON.parse(JSON.stringify(debugLog)); }
          };
        }
      }
    };

