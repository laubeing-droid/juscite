/**
 * 法规时点效力判定（resolveEffectivityFromRow）与 F69 引证闸（citationGateFromRow）。
 */
import { DATE8_RE, SUPERSEDED_LAW_STATUS_CODES } from '../../shared/runtime-utils.js';
import { WJBS_PREFIX } from './csv-mirror.js';

export const EFFECT_CODES: Record<string, string> = {
  '01': '有效', '02': '尚未施行', '03': '已修改', '04': '已废止', '05': '已失效',
};
export const REPLACEMENT_UNKNOWN_REASON = 'legal_relations 空表（lccc 唯一镜像现形态：替代链数据缺，恒 unknown 不编造）';
const WJBS_BODY_RE = /^\d{31}$/;

export interface EffectivityCheck { name: string; result: 'pass' | 'fail'; detail: string }
export interface EffectivityResult {
  identifier: string; found: boolean; title: string | null; status_code: string | null;
  status_label: string; in_force_window: 'yes' | 'no' | 'unknown'; signs_current: boolean;
  replacement: 'unknown'; replacement_reason: string; text_permission: 'unknown';
  checks: EffectivityCheck[]; reasons: string[]; timepoint_positioned: boolean; note: string;
}
export type CitationDecision = 'ALLOWED' | 'BLOCKED' | 'UNKNOWN';
export interface CitationGateResult {
  identifier: string; decision: CitationDecision; code: string; status_label: string | null;
  in_force_window: 'yes' | 'no' | 'unknown' | null; signs_current: boolean;
  replacement: 'unknown'; replacement_reason: string; reasons: string[];
}

function evaluateTimepointWindow(result: EffectivityResult, sxx: string, sxrq: string, shxrq: string, asOf: string): void {
  if (!DATE8_RE.test(asOf)) { result.reasons.push('AS_OF_MALFORMED'); return; }
  if (!sxrq) { result.reasons.push('NO_EFFECTIVE_DATE_WINDOW_UNKNOWN'); return; }
  let win: 'yes' | 'no' = sxrq <= asOf ? 'yes' : 'no';
  if (win === 'yes') {
    if (shxrq && asOf >= shxrq) win = 'no';
    else if (sxx === '02') { result.reasons.push('STATUS_WINDOW_CONFLICT_NOT_YET_IN_FORCE'); result.in_force_window = 'unknown'; return; }
    else if (SUPERSEDED_LAW_STATUS_CODES.has(sxx) && !shxrq) { result.reasons.push('SUPERSEDED_WITHOUT_EXPIRY_DATE_WINDOW_UNKNOWN'); result.in_force_window = 'unknown'; return; }
  }
  result.in_force_window = win;
  result.signs_current = sxx === '01' && win === 'yes';
  if (sxx === '01' && win === 'no') result.reasons.push('BEFORE_EFFECTIVE_DATE_AT_AS_OF');
}

export function resolveEffectivityFromRow(doc: Record<string, string>, asOf: string | null): EffectivityResult {
  const wjbs = (doc.WJBS ?? '').trim();
  const result: EffectivityResult = {
    identifier: wjbs, found: true, title: doc.BT ?? null, status_code: null, status_label: 'unknown',
    in_force_window: 'unknown', signs_current: false, replacement: 'unknown',
    replacement_reason: REPLACEMENT_UNKNOWN_REASON, text_permission: 'unknown',
    checks: [], reasons: [], timepoint_positioned: asOf !== null,
    note: '主仓形态=lccc 唯一镜像本地段：F64 付费/web 降级链与 text_permission 渠道分类具名不搬；效力判定骨架=lccc_consumer 冻结面 resolve_effectivity 转写',
  };
  const check = (name: string, ok: boolean, detail = ''): boolean => { result.checks.push({ name, result: ok ? 'pass' : 'fail', detail }); return ok; };
  const body = wjbs.startsWith(WJBS_PREFIX) ? wjbs.slice(WJBS_PREFIX.length) : '';
  if (!check('identifier_format', WJBS_BODY_RE.test(body), wjbs)) { result.reasons.push('INVALID_WJBS_FORMAT'); return result; }
  const gbrq = (doc.GBRQ ?? '').trim(), sxx = (doc.SXX ?? '').trim(), de01018 = (doc.DE_01018 ?? '').trim();
  const sxrq = (doc.SXRQ ?? '').trim(), shxrq = (doc.SHXRQ ?? '').trim();
  const hasCode = !!body, codeOk = hasCode && body === (doc.DE_01001 ?? '').trim();
  check('has_gb_file_code', hasCode, hasCode ? body : 'DE_01001 empty');
  if (hasCode) check('wjbs_body_matches_de01001', codeOk);
  if (hasCode && codeOk) check('code_promulgation_date_matches_gbrq', body.slice(14, 22) === gbrq, `${body.slice(14, 22)} vs ${gbrq}`);
  const statusAgree = sxx === de01018 && sxx in EFFECT_CODES;
  check('sxx_matches_de01018', sxx === de01018, `${sxx} vs ${de01018}`);
  check('sxx_in_effect_codes', sxx in EFFECT_CODES, sxx);
  const datesOk = [gbrq, sxrq, shxrq].every((v) => !v || DATE8_RE.test(v));
  check('date_fields_wellformed', datesOk, `GBRQ=${gbrq} SXRQ=${sxrq} SHXRQ=${shxrq}`);
  if (statusAgree) { result.status_code = sxx; result.status_label = EFFECT_CODES[sxx]!; }
  if (!(hasCode && codeOk && body.slice(14, 22) === gbrq && statusAgree && datesOk)) {
    result.reasons.push(!hasCode ? 'NO_GB_FILE_CODE_SCOPE_GAP' : !codeOk ? 'WJBS_BODY_MISMATCH' : body.slice(14, 22) !== gbrq ? 'CODE_DATE_VS_GBRQ_CONFLICT' : !statusAgree ? 'SXX_VS_DE01018_CONFLICT' : 'DATE_FIELD_MALFORMED');
    return result;
  }
  if (asOf !== null) evaluateTimepointWindow(result, sxx, sxrq, shxrq, asOf);
  else result.signs_current = sxx === '01';
  return result;
}

export function citationGateFromRow(doc: Record<string, string>, asOf: string | null): CitationGateResult {
  const gate = (b: EffectivityResult, decision: CitationDecision, code: string, reasons: string[]): CitationGateResult => ({
    identifier: b.identifier, decision, code, status_label: b.status_label, in_force_window: b.in_force_window,
    signs_current: b.signs_current === true && decision === 'ALLOWED', replacement: b.replacement, replacement_reason: b.replacement_reason, reasons,
  });
  if (asOf === null) return gate(resolveEffectivityFromRow(doc, null), 'UNKNOWN', 'AS_OF_REQUIRED_FAIL_CLOSED', ['缺适用时点（as_of）：时点定位不可做，不签现行']);
  const basis = resolveEffectivityFromRow(doc, asOf);
  const reasons = [...basis.reasons], status = basis.status_label, win = basis.in_force_window;
  if (!basis.found) return gate(basis, 'UNKNOWN', `NOT_FOUND_UNKNOWN:${reasons[0] ?? 'LOCAL_FACE_NOT_FOUND'}`, reasons);
  if (!basis.checks.every((c) => c.result === 'pass')) return gate(basis, 'UNKNOWN', `FACE_STRUCTURAL_GAP_FAIL_CLOSED:${reasons[0] ?? 'STRUCTURAL'}`, reasons);
  if (reasons.includes('AS_OF_MALFORMED')) return gate(basis, 'UNKNOWN', 'AS_OF_MALFORMED_FAIL_CLOSED', reasons);
  if (status === '已废止') return gate(basis, 'BLOCKED', 'ABOLISHED_NOT_CITABLE', [...reasons, '被废除检索到也不许引（F69 引证闸原样）']);
  if (status === '已修改' || status === '已失效') return gate(basis, 'BLOCKED', 'SUPERSEDED_NOT_CITABLE', [...reasons, '已被替代版本提示=unknown；被替代检索到也不许引']);
  if (status === 'unknown') return gate(basis, 'UNKNOWN', 'STATUS_UNKNOWN_FAIL_CLOSED', reasons);
  if (status === '尚未施行') return gate(basis, win === 'unknown' ? 'UNKNOWN' : 'BLOCKED', win === 'unknown' ? 'STATUS_WINDOW_CONFLICT_FAIL_CLOSED' : 'NOT_YET_IN_FORCE_AT_AS_OF', reasons);
  if (win === 'unknown') return gate(basis, 'UNKNOWN', 'WINDOW_UNKNOWN_FAIL_CLOSED', reasons);
  if (win === 'no') return gate(basis, 'BLOCKED', 'NOT_YET_IN_FORCE_AT_AS_OF', reasons.includes('BEFORE_EFFECTIVE_DATE_AT_AS_OF') ? reasons : [...reasons, 'BEFORE_EFFECTIVE_DATE_AT_AS_OF']);
  return gate(basis, 'ALLOWED', 'CURRENT_IN_FORCE_CITABLE', reasons);
}
