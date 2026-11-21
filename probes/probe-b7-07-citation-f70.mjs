#!/usr/bin/env node
/**
 * probe-b7-07-citation-f70 — 批7-07（issue #25）引证核验对照取强落地门。
 * 取强合并 = zcode 冻结仓 citation_verifier.py（F70，607 行，工单 W2a-U14）
 * 语义移植进既有 runtime/src/knowledge/citation-verifier.ts（票面落点列强制
 * 「既有 citation-engine/verifier 模块内合并升级」；salvage-zcode.md 漏项 ④/
 * 捞回 A 组第 7 项，业主 2026-11-21 圈定「捞+对照取强」）。零新增路由/工具。
 *
 * 断言两组（背书方案探针——胜出面断言）：
 *   E 组（zcode implementation/tests/test_f70_wiring.py 35 test 合成面逐针
 *         1:1 移植，载体按主仓形态改 CSV：.documents/.contents 双 CSV 夹具）：
 *         中文法定数字全程/引用解析形状（书名号+条文+款项跟随）/引文归段首
 *         条文/纯标题引用/确定性+span 有序/CSV 行组条状态机（含中途引用不算
 *         起点+之三插条）/八状态逐条（现行真引文 verified_scoped/伪引文
 *         QUOTE_NOT_IN_REAL_TEXT/他条引文 QUOTE_MISATTRIBUTED 张冠李戴/条文
 *         不存在 ARTICLE_NOT_IN_REAL_TEXT/已废止有期无期/已修订/同名新版替代/
 *         虚构 LOCAL_FACE_TITLE_MISS 携 local_only 缺口声明/尚未施行 fail-closed
 *         未知/无码 FACE_STRUCTURAL_GAP/缺 as_of 与畸形 as_of 具名拒/双现行
 *         ambiguous/标题级 scope）+ 全文记账纪律（逐条独立状态/by_status 互不
 *         覆盖/反例三态永不全核/无文档级 PASS 五连禁串/零引用空账/有序 span
 *         起于书名号）+ 状态闭集与永不全核三态导出在位；
 *   F 组（真镜像实锚——lccc 公开入口在位才跑，缺席具名红）：documents/
 *         contents CSV 跨物理行逻辑行扫描 host（gateOf=既有 citationGateFromRow
 *         真件同链）——PIPL 单版现行真载体（自文引文 verified_scoped+条文回读
 *         含条号 token）/伪引文误引/他条引文张冠李戴/超界条文误引（第九十九
 *         条）/多版本同名法（商标法族）版本定版与独立复算对表（恰一 ALLOWED/
 *         零 ALLOWED→SXRQ 最新唯一/替代态）+ 数据衍生期望（不硬编码旧行值，
 *         镜像更新稳态）+ KB [N] 面共存直证（verifyPaperCitations 三态零改动）。
 *
 * 裁剪记账（败方面退役/降兜底——票面 DoD）：
 *   - zcode split_articles md 载体态（frontmatter/`- **第N条**` 行）不搬：
 *     主仓唯一事实源=镜像四 CSV，条文正文=contents 行「第N条」token 起条
 *     （2026-11-21 真镜像 PIPL 181 行实测），同语义 CSV 行组条状态机重写接入；
 *   - lccc_consumer 冻结面/find_by_title 不搬：host 注入（本模块纯函数契约），
 *     真镜像段=探针侧流式扫描实现；
 *   - F64 付费/web 降级链 gap 对象降兜底：local_only 链声明（law-library.ts
 *     批5-01 具名不搬同口径），虚构态不判全局不存在；
 *   - legal_entry citation.* 方法组与「恰一条」入参闸不搬（废弃面）：主仓出
 *     口=parse/verify 函数各司其职（探针 E2 断言一句两引解析出 2 条）；
 *   - zcode 真实数据段的 md 载体期望值不硬编码：改数据衍生断言（F6），防镜
 *     像更新漂移假红。
 *
 * 用法：node probes/probe-b7-07-citation-f70.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const LCCC_ROOT = 'D:/Codex/1.法律工作区/legal-cn-core-codices工作区/legal-cn-core-codices';

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建（probe-b7-06 同款）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-b707-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1500)); return false; }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-b7-07-citation-f70'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const cv = await imp('knowledge/citation-verifier.js');
const { citationGateFromRow, parseCsvLine } = await imp('modules/law-library.js');

// ---------------------------------------------------------------------------
// 2) 合成 codices CSV 夹具（zcode SYN_DOCS/SYN_MD 组态 1:1；载体=documents/
//    contents 双 CSV，条号 token 直接起条——真镜像同形态）
// ---------------------------------------------------------------------------
console.log('== 2) synthetic codices CSV fixture ==');
const body31 = (date8, seq = '0001') => '0100' + '0000001001' + date8 + seq + '000' + '00';
const SYN_DOCS = [
  ['中华人民共和国合成数据保护法', body31('20210820', '0091'), '01', '20211101', ''],
  ['中华人民共和国合成旧管理条例', body31('20150101'), '04', '20150601', '20200101'],
  ['中华人民共和国合成无期废止法', body31('20170101'), '04', '20170601', ''],
  ['中华人民共和国合成修订贸易法', body31('20081227'), '03', '20090101', ''],
  ['中华人民共和国合成换代测定法', body31('20050101'), '03', '20050601', ''],
  ['中华人民共和国合成换代测定法', body31('20210101'), '02', '20270101', ''],
  ['中华人民共和国合成未来施行法', body31('20260626'), '02', '20270101', ''],
  ['中华人民共和国合成无码条例', body31('20200101'), '01', '20200601', ''],
  ['中华人民共和国合成双现行法', body31('20200101', '0001'), '01', '20200601', ''],
  ['中华人民共和国合成双现行法', body31('20220101', '0002'), '01', '20220601', ''],
];
const wjbsOf = (date8, seq = '0001') => '1.2.156.3005.6-' + body31(date8, seq);
const CUR_WJBS = wjbsOf('20210820', '0091');
const OLD_HUAN_WJBS = wjbsOf('20050101');

const SYN_CONTENTS = [
  // 合成数据保护法（三条；第二条含款2与项1续行——组条状态机主战场）
  [CUR_WJBS, '000000000001000000', '第一条　　为了规范合成数据处理活动，保护合成数据权益，制定本法。'],
  [CUR_WJBS, '000000000002000000', '第二条　　在中华人民共和国境内处理合成数据，适用本法。'],
  [CUR_WJBS, '000000000002010000', '境外处理合成数据，有下列情形之一的，也适用本法：'],
  [CUR_WJBS, '000000000002010100', '（一）以向境内提供产品或者服务为目的；'],
  [CUR_WJBS, '000000000003000000', '第三条　　处理合成数据应当遵循合法、正当、必要原则。'],
  // 合成换代测定法旧版（2005；两条件文）
  [OLD_HUAN_WJBS, '000000000001000000', '第一条　　旧版合成换代测定法总则条款。'],
  [OLD_HUAN_WJBS, '000000000002000000', '第二条　　旧版合成换代测定法附则条款。'],
];
const SYN_CONTENTS_HEADER = 'DE_01001,DE_02001,DE_02002';

const FIXTURE = mkdtempSync(join(tmpdir(), 'juscite-b707-'));
process.on('exit', () => { try { rmSync(FIXTURE, { recursive: true, force: true }); } catch {} });
{
  const docsRows = SYN_DOCS.map(([bt, body, sxx, sxrq, shxrq]) => {
    const useCode = bt === '中华人民共和国合成无码条例' ? '0' : body;
    return ['1.2.156.3005.6-' + body, bt, body.slice(14, 22), sxx, sxx, sxrq, shxrq, useCode].join(',');
  });
  writeFileSync(join(FIXTURE, 'legal_documents.csv'), '\uFEFFWJBS,BT,GBRQ,SXX,DE_01018,SXRQ,SHXRQ,DE_01001\n' + docsRows.join('\n') + '\n', 'utf8');
  const contentRows = SYN_CONTENTS.map(([wjbs, code, text]) => {
    const body = wjbs.replace('1.2.156.3005.6-', '');
    // 文本内不含逗号/引号/换行（合成材料自守），直排三列
    return `${body},${code},${text}`;
  });
  writeFileSync(join(FIXTURE, 'legal_contents.csv'), '\uFEFF' + SYN_CONTENTS_HEADER + '\n' + contentRows.join('\n') + '\n', 'utf8');
}

/** 合成夹具 host（探针侧镜像扫描实现；真实现=law-library 流式读同姿势）。 */
function makeSyntheticHost(root) {
  const readCsv = (file) => {
    const raw = readFileSync(join(root, file), 'utf8').replace(/^\uFEFF/, '');
    const lines = raw.split(/\r?\n/).filter((l) => l !== '');
    const header = parseCsvLine(lines[0]);
    return lines.slice(1).map((l) => {
      const cells = parseCsvLine(l);
      const row = {};
      header.forEach((h, i) => { row[h] = (cells[i] ?? '').trim(); });
      return row;
    });
  };
  return {
    async findRowsByExactTitle(title) {
      return readCsv('legal_documents.csv').filter((r) => r.BT === title);
    },
    gateOf(row, asOf) { return citationGateFromRow(row, asOf); },
    async readArticleRows(wjbs) {
      const body = wjbs.startsWith('1.2.156.3005.6-') ? wjbs.slice('1.2.156.3005.6-'.length) : wjbs;
      return readCsv('legal_contents.csv')
        .filter((r) => r.DE_01001 === wjbs || r.DE_01001 === body)
        .map((r) => ({ code: r.DE_02001, text: r.DE_02002 }));
    },
  };
}
const synthHost = makeSyntheticHost(FIXTURE);

// 单条核验便捷器：先解析取首条，再带条文号/引文核验（主仓出口=函数各司其职）
async function verifyOne(citation, asOf = '20261015', host = synthHost) {
  const parsed = cv.parseStatuteCitations(citation);
  if (parsed.length !== 1) throw new cv.StatuteCitationError(`citation_exactly_one_expected_got:${parsed.length}`);
  const p = parsed[0];
  return cv.verifyStatuteCitation(
    { citationText: p.citationText, title: p.title, articleNumber: p.articleNumber, articleSub: p.articleSub, quote: p.quote, asOf },
    host,
  );
}
const account = (text, asOf = '20261015', host = synthHost) => cv.verifyStatuteDocument(text, asOf, host);

// ---------------------------------------------------------------------------
// 3) E 组：zcode test_f70_wiring.py 逐针移植
// ---------------------------------------------------------------------------
console.log('== 3) E-group: zcode test_f70_wiring 1:1 ports ==');
{
  // E1 中文法定数字全程（test_chinese_numerals_full_range）
  const numCases = [['一', 1], ['十', 10], ['十五', 15], ['二十', 20], ['一百零一', 101], ['九十九', 99], ['一千二百六十', 1260], ['二千零一', 2001]];
  const numOk = numCases.every(([t, want]) => cv.parseCnNumeral(t) === want)
    && cv.parseCnNumeral('1') === null && cv.parseCnNumeral('第') === null && cv.parseCnNumeral('') === null;
  check('E1', '中文法定数字全程（一/十/十五/二十/一百零一/九十九/一千二百六十/二千零一）+非汉字拒（1/第/空）',
    numOk, JSON.stringify(numCases.map(([t]) => [t, cv.parseCnNumeral(t)])));

  // E2 基础引用形状（test_parse_basic_citation_shapes）——两引文一句各成条
  const e2 = cv.parseStatuteCitations('依据《甲法》第一条及《乙法》第二十条第三款，处理如下。');
  check('E2', '解析形状：两书名号各成条+条文号 20+款项跟随（第三款）',
    e2.length === 2 && e2[0].citationText === '《甲法》第一条' && e2[1].citationText === '《乙法》第二十条第三款'
    && e2[1].articleNumber === 20 && e2[1].subrefs === '第三款',
    JSON.stringify(e2.map((i) => [i.citationText, i.articleNumber, i.subrefs])));

  // E3 引文归段首条文（test_parse_quote_attached_to_first_article_in_sentence）+
  // 引文含句号不断段（quote-aware 状态机）
  const e3a = cv.parseStatuteCitations('《甲法》第一条规定：“引文内容甲。”');
  const e3b = cv.parseStatuteCitations('《甲法》第一条、第二条共同规定：“同句引文。”');
  check('E3', '引文归段首条文（第二条 quote=null）+引文内句号不算句界',
    e3a[0].quote === '引文内容甲。' && e3b[0].quote === '同句引文。' && e3b[1].quote === null
    && e3b.length === 2,
    JSON.stringify([e3a[0].quote, e3b.map((i) => i.quote)]));

  // E4 纯标题引用（test_parse_title_only_citation）
  const e4 = cv.parseStatuteCitations('根据《甲法》处理。');
  check('E4', '纯标题引用成条（条文号 null，核验停在标题级）',
    e4.length === 1 && e4[0].articleNumber === null && e4[0].citationText === '《甲法》',
    JSON.stringify(e4));

  // E5 确定性+span 有序（test_same_input_same_output_and_sorted_spans）
  const e5text = '《甲法》第一条。《乙法》第二条。《甲法》第三条之一。';
  const e5a = cv.parseStatuteCitations(e5text);
  const e5b = cv.parseStatuteCitations(e5text);
  const e5same = JSON.stringify(e5a) === JSON.stringify(e5b);
  const e5sorted = e5a.every((i, k) => k === 0 || e5a[k - 1].span[0] <= i.span[0]);
  check('E5', '同输入同输出（确定性）+span 有序+之X 插条解析（第三条之一 sub=一）',
    e5same && e5sorted && e5a.length === 3 && e5a[2].articleNumber === 3 && e5a[2].articleSub === '一',
    JSON.stringify({ same: e5same, spans: e5a.map((i) => i.span), sub: e5a[2].articleSub }));

  // E6 CSV 行组条状态机（test_split_articles_state_machine_on_real_carrier_format
  // 的 CSV 载体移植——中途「本法第一条的引用」不算条文起点）
  const e6 = cv.groupStatuteArticleRows([
    { code: '000000000001000000', text: '第一条　　总则条款内容。' },
    { code: '000000000001010000', text: '续行内容，含子项：' },
    { code: '000000000001010100', text: '（一）子项甲；' },
    { code: '000000000002000000', text: '第二条　　分则条款内容，本法第一条的引用不算条文起点。' },
    { code: '000000000003010000', text: '第三条之一　　修正插条。' },
  ]);
  const e6keys = [...e6.keys()].sort();
  check('E6', 'CSV 行组条状态机（键 1/2/3之一；续行与子项归并；中途引用不算起点）',
    JSON.stringify(e6keys) === JSON.stringify(['1', '2', '3之一'])
    && e6.get('1').includes('总则条款内容') && e6.get('1').includes('子项甲')
    && e6.get('2').includes('分则条款内容') && e6.get('3之一').includes('修正插条'),
    JSON.stringify({ keys: e6keys, a1: e6.get('1'), a2: e6.get('2') }));

  // E7 现行+真载体引文 verified_scoped（test_current_with_real_carrier_quote_verified）
  const e7 = await verifyOne('《中华人民共和国合成数据保护法》第一条规定：“为了规范合成数据处理活动，保护合成数据权益，制定本法。”');
  check('E7', '现行真引文：现行+verifiedScoped+ALLOWED+articleLocated+quoteInArticle+条文回读含条号与内容',
    e7.status === '现行' && e7.verifiedScoped === true && e7.decision === 'ALLOWED'
    && e7.support.articleLocated === true && e7.support.quoteInArticle === true
    && e7.support.articleText.includes('第一条') && e7.support.articleText.includes('制定本法')
    && e7.scope.includes('quote:supported_in_located_article'),
    JSON.stringify({ status: e7.status, scoped: e7.verifiedScoped, dec: e7.decision, sup: e7.support }));

  // E8 伪引文（test_miscited_quote_fabricated）
  const e8 = await verifyOne('《中华人民共和国合成数据保护法》第一条规定：“凭空捏造的引文。”');
  check('E8', '伪引文：误引+QUOTE_NOT_IN_REAL_TEXT+quoteInArticle/Document 双 false',
    e8.status === '误引' && e8.verifiedScoped === false && e8.code === 'QUOTE_NOT_IN_REAL_TEXT'
    && e8.support.quoteInArticle === false && e8.support.quoteInDocument === false,
    JSON.stringify({ status: e8.status, code: e8.code, sup: [e8.support.quoteInArticle, e8.support.quoteInDocument] }));

  // E9 他条引文=张冠李戴（test_miscited_quote_in_other_article_misattribution）
  const e9 = await verifyOne('《中华人民共和国合成数据保护法》第一条规定：“在中华人民共和国境内处理合成数据，适用本法。”');
  check('E9', '他条引文：误引+QUOTE_MISATTRIBUTED（quoteInDocument true/quoteInArticle false）',
    e9.status === '误引' && e9.code === 'QUOTE_MISATTRIBUTED'
    && e9.support.quoteInDocument === true && e9.support.quoteInArticle === false,
    JSON.stringify({ status: e9.status, code: e9.code, sup: [e9.support.quoteInArticle, e9.support.quoteInDocument] }));

  // E10 条文不存在（test_miscited_article_number_not_in_real_text）
  const e10 = await verifyOne('《中华人民共和国合成数据保护法》第九十九条');
  check('E10', '超界条文：误引+ARTICLE_NOT_IN_REAL_TEXT（articleLocated false）',
    e10.status === '误引' && e10.code === 'ARTICLE_NOT_IN_REAL_TEXT' && e10.support.articleLocated === false,
    JSON.stringify({ status: e10.status, code: e10.code }));

  // E11 已废止有期/无期（test_abolished_with_and_without_expiry）
  const e11a = await verifyOne('《中华人民共和国合成旧管理条例》第五条');
  const e11b = await verifyOne('《中华人民共和国合成无期废止法》第五条');
  check('E11', '已废止（有失效日/无失效日同判）ABOLISHED_NOT_CITABLE+verifiedScoped false',
    e11a.status === '已废止' && e11a.code === 'ABOLISHED_NOT_CITABLE'
    && e11b.status === '已废止' && e11b.verifiedScoped === false,
    JSON.stringify([e11a.status, e11a.code, e11b.status, e11b.verifiedScoped]));

  // E12 已修订（test_amended）
  const e12 = await verifyOne('《中华人民共和国合成修订贸易法》第二十一条');
  check('E12', '已修订：SUPERSEDED_NOT_CITABLE+replacement unknown',
    e12.status === '已修订' && e12.code === 'SUPERSEDED_NOT_CITABLE' && e12.replacement === 'unknown',
    JSON.stringify({ status: e12.status, code: e12.code, repl: e12.replacement }));

  // E13 同名新版在库→替代（test_superseded_when_newer_same_title_version_exists）
  const e13 = await verifyOne('《中华人民共和国合成换代测定法》第一条');
  check('E13', '多版本（03 现行态+02 未施行）：零 ALLOWED→定版旧版+同名更新版在库→替代',
    e13.status === '替代' && e13.verifiedScoped === false
    && String(e13.replacementReason).includes('legal_relations'),
    JSON.stringify({ status: e13.status, ident: e13.identifier, replReason: e13.replacementReason }));

  // E14 虚构（test_fabricated_title_local_miss_with_declared_gaps）——主仓降兜底
  // 形态=local_only 链声明（不判全局不存在）
  const e14 = await verifyOne('《中华人民共和国合成月球管辖法》第一条');
  check('E14', '虚构：LOCAL_FACE_TITLE_MISS+local_only 缺口声明（本地未命中≠全局不存在）',
    e14.status === '虚构' && e14.code === 'LOCAL_FACE_TITLE_MISS' && e14.verifiedScoped === false
    && e14.degradation?.chain === 'local_only' && String(e14.degradation?.reason).includes('未命中≠全局不存在'),
    JSON.stringify({ status: e14.status, code: e14.code, degr: e14.degradation }));

  // E15 尚未施行 fail-closed（test_not_yet_in_force_fails_closed_unknown）
  const e15 = await verifyOne('《中华人民共和国合成未来施行法》第一条');
  check('E15', '尚未施行：未知+NOT_YET_IN_FORCE_AT_AS_OF（不签任何现行）',
    e15.status === '未知' && e15.code === 'NOT_YET_IN_FORCE_AT_AS_OF' && e15.verifiedScoped === false,
    JSON.stringify({ status: e15.status, code: e15.code }));

  // E16 无码 fail-closed（test_missing_gb_code_fails_closed）
  const e16 = await verifyOne('《中华人民共和国合成无码条例》第一条');
  check('E16', '无 GB 码结构缺口：未知+FACE_STRUCTURAL_GAP_FAIL_CLOSED 前缀',
    e16.status === '未知' && String(e16.code).startsWith('FACE_STRUCTURAL_GAP'),
    JSON.stringify({ status: e16.status, code: e16.code }));

  // E16b 双现行 ambiguous（_resolve_version 恰一 ALLOWED 规则的 >1 分支）
  const e16b = await verifyOne('《中华人民共和国合成双现行法》第一条');
  check('E16b', '同名双版皆可引：版本不可定 fail-closed（VERSION_UNRESOLVED_FAIL_CLOSED）',
    e16b.status === '未知' && e16b.code === 'VERSION_UNRESOLVED_FAIL_CLOSED'
    && e16b.scope.includes('version_resolution:ambiguous'),
    JSON.stringify({ status: e16b.status, code: e16b.code, scope: e16b.scope }));

  // E17 as_of fail-closed（test_missing_as_of_fails_closed + test_malformed_as_of_rejected）
  const e17 = [];
  for (const bad of ['2021-10-31', '2021103', 20261015]) {
    try { await verifyOne('《甲法》第一条', bad); e17.push(`no-throw:${bad}`); }
    catch (err) { e17.push(err.code === 'citation_as_of_must_be_yyyymmdd' ? 'ok' : `wrong:${err.code}`); }
  }
  for (const args of [{ asOf: null }, { asOf: undefined }]) {
    try { await cv.verifyStatuteCitation({ citationText: '《甲法》第一条', title: '甲法', articleNumber: 1, quote: null, asOf: args.asOf }, synthHost); e17.push('no-throw'); }
    catch (err) { e17.push(err.code === 'citation_as_of_required_fail_closed' ? 'ok' : `wrong:${err.code}`); }
  }
  check('E17', 'as_of fail-closed：畸形三形态具名拒（yyyymmdd）+缺省两形态具名拒（required）',
    e17.length === 5 && e17.every((v) => v === 'ok'), JSON.stringify(e17));

  // E18 标题级 scope（test_title_only_citation_scopes_to_statute_level）
  const e18 = await verifyOne('《中华人民共和国合成数据保护法》');
  check('E18', '标题级引用：现行+verifiedScoped+scope 含 title_lookup:hit+articleLocated false',
    e18.status === '现行' && e18.verifiedScoped === true && e18.scope.includes('title_lookup:hit')
    && e18.support.articleLocated === false && e18.support.documentTextPresent === true,
    JSON.stringify({ status: e18.status, scoped: e18.verifiedScoped, scope: e18.scope }));

  // E19 全文记账逐条独立状态（test_per_citation_records_with_independent_status）
  const BAD_DOC = '原告主张《中华人民共和国合成旧管理条例》第五条（已废止）。'
    + '被告引用《中华人民共和国合成月球管辖法》第一条（虚构）。'
    + '法院认为《中华人民共和国合成数据保护法》第九十九条（条文不存在）'
    + '与《中华人民共和国合成数据保护法》第三条：“处理合成数据应当遵循合法、正当、必要原则。”（现行真引文）应当一并考量。';
  const GOOD_DOC = '本案依据《中华人民共和国合成数据保护法》第一条处理：“为了规范合成数据处理活动，保护合成数据权益，制定本法。”另参《中华人民共和国合成数据保护法》第二条。';
  const e19 = await account(BAD_DOC);
  const byText = new Map(e19.citations.map((r) => [r.citationText, r]));
  check('E19', '全文逐条记账：四引用独立状态互不覆盖（已废止/虚构/误引/现行）+by_status 恰 {已废止:1,虚构:1,误引:1,现行:1}',
    byText.get('《中华人民共和国合成旧管理条例》第五条')?.status === '已废止'
    && byText.get('《中华人民共和国合成月球管辖法》第一条')?.status === '虚构'
    && byText.get('《中华人民共和国合成数据保护法》第九十九条')?.status === '误引'
    && byText.get('《中华人民共和国合成数据保护法》第三条')?.status === '现行'
    && JSON.stringify(e19.summary.byStatus) === JSON.stringify({ 已废止: 1, 虚构: 1, 误引: 1, 现行: 1 })
    && e19.summary.total === 4,
    JSON.stringify({ byStatus: e19.summary.byStatus, total: e19.summary.total }));

  // E20 反例三态永不全核（test_counterexamples_never_fully_verified）
  const e20bad = e19.citations.filter((r) => cv.STATUTE_NEVER_FULLY_VERIFIED.includes(r.status));
  check('E20', '反例（虚构+误引=2）在册且逐一 verifiedScoped=false（已废止另计）',
    e20bad.length === 2 && e20bad.every((r) => r.verifiedScoped === false)
    && cv.STATUTE_NEVER_FULLY_VERIFIED.join(',') === '虚构,失效,误引',
    JSON.stringify({ bad: e20bad.map((r) => r.status), never: cv.STATUTE_NEVER_FULLY_VERIFIED }));

  // E21 无文档级 PASS 笼统结论（test_no_document_level_pass_verdict_ever）
  const e21dumped = [];
  for (const text of [GOOD_DOC, BAD_DOC, '本文无任何引用。']) {
    const res = await account(text);
    e21dumped.push(JSON.stringify(res));
  }
  const banned = ['"document_pass"', '"all_verified"', '"pass": true', '"overall"', '"verified_document"'];
  const e21ok = e21dumped.every((d) => banned.every((b) => !d.includes(b)));
  check('E21', '三文档（好/坏/零引用）JSON 全文无文档级 PASS 语义字段（五连禁串）+accounting=per_citation_scoped',
    e21ok && e19.summary.accounting === 'per_citation_scoped' && e19.summary.note.includes('无文档级 PASS'),
    JSON.stringify({ bannedHit: banned.filter((b) => e21dumped.some((d) => d.includes(b))), accounting: e19.summary.accounting }));

  // E21b 好文档同样只出逐条记录+计数（好文档不出笼统结论）
  const e21b = await account(GOOD_DOC);
  check('E21b', '好文档：逐条记录数==summary.total（两引皆现行、无全核字段）',
    e21b.citations.length === e21b.summary.total && e21b.summary.byStatus['现行'] === 2,
    JSON.stringify({ total: e21b.summary.total, byStatus: e21b.summary.byStatus }));

  // E22 文档级入参 fail-closed（test_empty_document_yields_zero_citations_not_error
  // + test_document_requires_text_and_as_of）
  const e22zero = await account('本文无任何引用。');
  const e22errors = [];
  for (const [t, a] of [[undefined, '20261015'], ['《甲法》第一条', undefined], [undefined, undefined], ['', '20261015']]) {
    try { await cv.verifyStatuteDocument(t, a, synthHost); e22errors.push('no-throw'); }
    catch (err) { e22errors.push(err instanceof cv.StatuteCitationError ? 'ok' : `wrong:${err.message}`); }
  }
  check('E22', '零引用文档出空账（total 0/byStatus {}）不报错+缺文/缺时点四形态具名拒',
    e22zero.summary.total === 0 && JSON.stringify(e22zero.summary.byStatus) === '{}'
    && e22errors.length === 4 && e22errors.every((v) => v === 'ok'),
    JSON.stringify({ zero: e22zero.summary.total, errors: e22errors }));

  // E23 span 有序且起于书名号（test_spans_cover_all_citations_in_order）
  const e23spans = e19.citations.map((r) => r.span);
  const e23ok = e23spans.every((s, k) => k === 0 || e23spans[k - 1][0] <= s[0])
    && e19.citations.every((r) => BAD_DOC.slice(r.span[0], r.span[0] + 20).startsWith('《'));
  check('E23', 'span 升序且每条起点落在书名号（输入文本回切实证）',
    e23ok, JSON.stringify(e23spans));

  // E24 状态闭集导出在位（06 行 acceptance 七状态+fail-closed 未知）
  check('E24', '八状态闭集导出在位（现行/已修订/已废止/替代/虚构/失效/误引/未知）',
    [cv.STATUTE_STATUS_CURRENT, cv.STATUTE_STATUS_AMENDED, cv.STATUTE_STATUS_ABOLISHED, cv.STATUTE_STATUS_SUPERSEDED,
      cv.STATUTE_STATUS_FABRICATED, cv.STATUTE_STATUS_EXPIRED, cv.STATUTE_STATUS_MISCITED, cv.STATUTE_STATUS_UNKNOWN]
      .join(',') === '现行,已修订,已废止,替代,虚构,失效,误引,未知',
    '8-status closed set exported');
}

// ---------------------------------------------------------------------------
// 4) F 组：真镜像实锚（数据衍生期望；镜像缺席=具名红不静默）
// ---------------------------------------------------------------------------
console.log('== 4) F-group: real mirror (lccc public entry) ==');
{
  if (!check('F0/mirror', 'lccc 镜像在本机可达（legal_documents.csv+legal_contents.csv 在位）',
    existsSync(join(LCCC_ROOT, 'legal_documents.csv')) && existsSync(join(LCCC_ROOT, 'legal_contents.csv')), LCCC_ROOT)) {
    process.exit(finish('probe-b7-07-citation-f70'));
  }

  // 跨物理行逻辑行 CSV 扫描（law-library CsvLineAssembler 同款姿势）
  const countOpenQuotes = (s) => s.replace(/""/g, '').split('"').length - 1;
  function scanCsv(file, visit) {
    return new Promise((resolve, reject) => {
      const rl = createInterface({ input: createReadStream(join(file), { encoding: 'utf8' }), crlfDelay: Infinity });
      let buf = '';
      let header = null;
      let first = true;
      rl.on('line', (line) => {
        buf = buf === '' ? (first ? line.replace(/^\uFEFF/, '') : line) : buf + '\n' + line;
        first = false;
        if (countOpenQuotes(buf) % 2 !== 0) return; // 引号未闭合：续物理行
        const logical = buf;
        buf = '';
        if (header === null) { header = parseCsvLine(logical); return; }
        if (visit(header, parseCsvLine(logical)) === false) rl.close();
      });
      rl.on('close', () => resolve(header));
      rl.on('error', reject);
    });
  }

  // 单遍 documents 扫描：PIPL 单版 + 同名多版本族（商标法）一并采集
  const docsByTitle = new Map(); // BT -> rows[]
  const WANT_TITLES = new Set(['中华人民共和国个人信息保护法']);
  let multiVersionTitle = null;
  await scanCsv(join(LCCC_ROOT, 'legal_documents.csv'), (header, cells) => {
    const idx = {};
    header.forEach((h, i) => { idx[h] = i; });
    const bt = (cells[idx.BT] ?? '').trim();
    if (!WANT_TITLES.has(bt) && !bt.endsWith('商标法')) return;
    const row = {};
    for (const k of ['WJBS', 'BT', 'GBRQ', 'SXX', 'DE_01018', 'SXRQ', 'SHXRQ', 'DE_01001']) row[k] = (cells[idx[k]] ?? '').trim();
    if (!docsByTitle.has(bt)) docsByTitle.set(bt, []);
    docsByTitle.get(bt).push(row);
  });
  for (const [bt, rows] of docsByTitle) {
    if (rows.length >= 2 && bt.endsWith('商标法')) { multiVersionTitle = bt; break; }
  }
  const piplRows = docsByTitle.get('中华人民共和国个人信息保护法') ?? [];
  check('F1/docs', '真镜像 documents 精确对表：PIPL 采集在案+同名多版本族（商标法）在案',
    piplRows.length === 1 && piplRows[0].SXX === '01' && Boolean(multiVersionTitle) && (docsByTitle.get(multiVersionTitle)?.length ?? 0) >= 2,
    JSON.stringify({ pipl: piplRows.length, sxx: piplRows[0]?.SXX, multi: multiVersionTitle, multiN: docsByTitle.get(multiVersionTitle)?.length }));

  // contents 扫描：PIPL 条文行全量（双形 WJBS 匹配，law-library issue #10 同款）
  const piplWjbs = piplRows[0].WJBS;
  const piplBody = piplWjbs.startsWith('1.2.156.3005.6-') ? piplWjbs.slice('1.2.156.3005.6-'.length) : piplWjbs;
  const piplContents = [];
  await scanCsv(join(LCCC_ROOT, 'legal_contents.csv'), (header, cells) => {
    const idx = {};
    header.forEach((h, i) => { idx[h] = i; });
    const w = (cells[idx.DE_01001] ?? '').trim();
    if (w !== piplWjbs && w !== piplBody) return;
    const text = (cells[idx.DE_02002] ?? '').trim();
    if (!text) return;
    piplContents.push({ code: (cells[idx.DE_02001] ?? '').trim(), text });
  });

  // 真镜像 host（gateOf=既有 citationGateFromRow 真件同链）
  const realHost = {
    async findRowsByExactTitle(title) { return docsByTitle.get(title) ?? []; },
    gateOf(row, asOf) { return citationGateFromRow(row, asOf); },
    async readArticleRows(wjbs) {
      if (wjbs !== piplWjbs) return [];
      return piplContents;
    },
  };

  // F2 现行真载体：自文引文（条文回读取真文本为引文——wiring 直证；准确性由
  // E 组手写引文针承担）
  const f2parsed = cv.parseStatuteCitations('《中华人民共和国个人信息保护法》第一条');
  const grouped = cv.groupStatuteArticleRows(piplContents);
  const art1 = grouped.get('1') ?? '';
  const art1Quote = art1.trim().replace(/^第一条\s*/, '').trim();
  const f2 = await cv.verifyStatuteCitation(
    { citationText: f2parsed[0].citationText, title: f2parsed[0].title, articleNumber: 1, quote: art1Quote, asOf: '20261101' }, realHost);
  check('F2', '真镜像 PIPL 第一条：现行+verifiedScoped+articleLocated+quoteInArticle+条文回读含「第一条」',
    f2.status === '现行' && f2.verifiedScoped === true && f2.support.articleLocated === true
    && f2.support.quoteInArticle === true && f2.support.textCarrier === 'legal_contents.csv'
    && f2.support.articleText.includes('第一条'),
    JSON.stringify({ status: f2.status, ident: f2.identifier, scoped: f2.verifiedScoped, located: f2.support.articleLocated, n: piplContents.length }));

  // F3 伪引文（全文亦无）
  const f3 = await cv.verifyStatuteCitation(
    { citationText: '《中华人民共和国个人信息保护法》第一条', title: '中华人民共和国个人信息保护法', articleNumber: 1, quote: '合成材料伪引文：风力发电机组应当并网运行。', asOf: '20261101' }, realHost);
  check('F3', '真镜像伪引文：误引+QUOTE_NOT_IN_REAL_TEXT（quoteInDocument false）',
    f3.status === '误引' && f3.code === 'QUOTE_NOT_IN_REAL_TEXT' && f3.support.quoteInDocument === false,
    JSON.stringify({ status: f3.status, code: f3.code }));

  // F4 他条引文=张冠李戴（第二条原文引在第一条名下）
  const art2 = grouped.get('2') ?? '';
  const art2Quote = art2.trim().replace(/^第二条\s*/, '').trim();
  const f4 = await cv.verifyStatuteCitation(
    { citationText: '《中华人民共和国个人信息保护法》第一条', title: '中华人民共和国个人信息保护法', articleNumber: 1, quote: art2Quote, asOf: '20261101' }, realHost);
  check('F4', '真镜像张冠李戴：误引+QUOTE_MISATTRIBUTED（引文在文中他处）',
    f4.status === '误引' && f4.code === 'QUOTE_MISATTRIBUTED'
    && f4.support.quoteInDocument === true && f4.support.quoteInArticle === false,
    JSON.stringify({ status: f4.status, code: f4.code, inDoc: f4.support.quoteInDocument }));

  // F5 超界条文（PIPL 全 74 条——第九十九条不在真文本）
  const f5 = await cv.verifyStatuteCitation(
    { citationText: '《中华人民共和国个人信息保护法》第九十九条', title: '中华人民共和国个人信息保护法', articleNumber: 99, quote: null, asOf: '20261101' }, realHost);
  check('F5', '真镜像超界条文：误引+ARTICLE_NOT_IN_REAL_TEXT',
    f5.status === '误引' && f5.code === 'ARTICLE_NOT_IN_REAL_TEXT' && f5.support.articleLocated === false,
    JSON.stringify({ status: f5.status, code: f5.code, groupedN: grouped.size }));

  // F6 多版本族定版与独立复算对表（数据衍生期望，不硬编码旧行值）
  const multiRows = docsByTitle.get(multiVersionTitle);
  const asOfPast = '20150101';
  // 独立复算：按引证闸决策+施行日规则重推期望（不调用被测合并件）
  const gatesAt = multiRows.map((r) => [r.WJBS, citationGateFromRow(r, asOfPast).decision]);
  const allowedPast = gatesAt.filter(([, d]) => d === 'ALLOWED').map(([w]) => w);
  const eligible = multiRows.filter((r) => r.SXRQ && r.SXRQ <= asOfPast);
  const latestSxrq = eligible.reduce((acc, r) => (r.SXRQ > acc ? r.SXRQ : acc), '');
  const tiedPast = eligible.filter((r) => r.SXRQ === latestSxrq);
  const f6 = await cv.verifyStatuteCitation(
    { citationText: `《${multiVersionTitle}》第一条`, title: multiVersionTitle, articleNumber: 1, quote: null, asOf: asOfPast }, realHost);
  let f6Expect;
  if (allowedPast.length === 1) f6Expect = { status: '现行', ident: allowedPast[0] };
  else if (tiedPast.length === 1) {
    const newer = multiRows.some((r) => r.WJBS !== tiedPast[0].WJBS && r.SXRQ && r.SXRQ > tiedPast[0].SXRQ);
    f6Expect = { status: newer ? '替代' : (citationGateFromRow(tiedPast[0], asOfPast).code === 'ABOLISHED_NOT_CITABLE' ? '已废止' : '已修订'), ident: tiedPast[0].WJBS };
  } else f6Expect = { status: '未知', ident: null };
  check('F6/versioning', `多版本族（${multiVersionTitle}，${multiRows.length} 版）as_of=${asOfPast}：定版与独立复算对表（恰一 ALLOWED/零 ALLOWED→SXRQ 最新唯一→替代/废止/修订）`,
    f6.status === f6Expect.status && f6.identifier === f6Expect.ident,
    JSON.stringify({ gates: gatesAt, chosen: f6.identifier, got: f6.status, expect: f6Expect }));

  // F7 KB [N] 面共存直证（verifyPaperCitations 三态零改动——模块内两共后面互不干扰）
  const kbDocs = [
    { title: '合成知识文档甲', relativePath: 'a.md' },
    { title: '合成知识文档乙', relativePath: 'b.md' },
  ];
  const f7draft = '结论如下[1]。另一说[2]。再一说[3]。\n\n## 参考文献\n\n[1] 合成知识文档甲\n[2] 合成知识文档乙\n[3] 完全无关的编造文献';
  const f7 = cv.verifyPaperCitations(f7draft, { documents: kbDocs, chunks: [] });
  const st = Object.fromEntries(f7.checks.map((c) => [c.indices.join(','), c.status]));
  check('F7/kb-face', 'KB [N] 面共存直证：verified/not_found_in_kb 三态如旧（法条面合并不扰动）',
    st['1'] === 'verified' && st['2'] === 'verified' && st['3'] === 'not_found_in_kb'
    && f7.documentStats.verified === 2 && f7.documentStats.notFound === 1,
    JSON.stringify({ stats: f7.documentStats, checks: st }));
}

process.exit(finish('probe-b7-07-citation-f70'));
