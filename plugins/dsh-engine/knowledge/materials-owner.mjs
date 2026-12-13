const ownerError = (code, message, status) => Object.assign(new Error(message), {code, status});
export async function businessRequest(path, body, requestHeaders, signal) {
  if (!process.env.JUSCITE_RUNTIME_URL) throw ownerError('dependency_unavailable', '本机业务接口未接通', 503)
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw ownerError('dependency_unavailable', '业务请求仅允许本机127.0.0.1', 503)
  const headers = { 'content-type': 'application/json' }, cookie = new Headers(requestHeaders).get('cookie')
  if (cookie) headers.cookie = cookie
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal, redirect: 'error' })
  const result = await response.json()
  if (!response.ok) throw ownerError(result.code || 'dependency_unavailable', typeof result.error === 'string' ? result.error : result.error?.message || result.message || `业务接口HTTP ${response.status}`, response.status)
  return result
}

const CASES = '/v1/dsh/plugin-api/api/juscite-cases';
export async function authorizeMaterialSearch({ scope, caseId, field, topK = 20 }, { headers, signal }) {
    const read = path => businessRequest(CASES + path, undefined, headers, signal);
    const matches = (text, field) => {
        const value = String(text ?? '');
        if (field.mode === 'exact') return value === field.value;
        if (field.mode === 'contains') return value.toLocaleLowerCase().includes(field.value.toLocaleLowerCase());
        const pattern = field.value.split('*').map(part => RegExp.escape(part)).join('.*');
        return new RegExp(`^${pattern}$`, 'iu').test(value);
    };
    if (scope === 'legal' || scope === 'precedent') return {};
    if (caseId) {
        const { case: row } = await read('/workbench/case?id=' + encodeURIComponent(caseId));
        if (row?.id !== caseId) throw ownerError('material_scope_forbidden', '案件归属不符', 403);
        if (scope === 'all' && field?.name === 'caseNo' && matches(row.caseNo, field)) {
            return { authorizedCaseIds: [row.id], records: [caseResult(row)] };
        }
        return { authorizedCaseIds: [row.id] };
    }
    const { cases } = await read('/workbench/cases');
    const authorizedCaseIds = cases.map(row => row.id);
    if (field?.name === 'caseNo') {
        return { authorizedCaseIds, records: cases.filter(row => matches(row.caseNo, field)).slice(0, topK).map(caseResult) };
    }
    if (field?.name !== 'contact') return { authorizedCaseIds };
    const records = [];
    for (let page = 1; records.length < topK; page++) {
        const q = field.mode === 'wildcard' ? '' : field.value;
        const result = await read('/clients/profiles?' + new URLSearchParams({ q, pageSize: '200', page: String(page) }));
        for (const row of result.records.filter(row => matches(row.name, field))) {
            records.push({ type: 'contact', owner: 'cases', sourceDocumentId: row.id,
                sourceRevision: row.revision ?? row.updated_at ?? null, documentTitle: row.name, positions: [], position: null });
        }
        if (page * 200 >= result.total) break;
    }
    return { authorizedCaseIds, records: records.slice(0, topK) };
}
export function readOwnerMaterialPage(anchor, { headers, signal }) {
    return businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/materials/source-page', anchor, headers, signal);
}

function caseResult(row) {
    return { type: 'case', owner: 'cases', sourceDocumentId: row.id, caseId: row.id,
        sourceRevision: row.revision ?? row.updated_at ?? null, documentTitle: row.title, positions: [], position: null };
}
