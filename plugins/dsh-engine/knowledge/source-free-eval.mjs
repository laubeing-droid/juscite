import { DatabaseSync } from 'node:sqlite'
import { closeSync, existsSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname, isAbsolute, relative, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'

function fail(code){throw Error('source_free_eval:'+code)}
function nonblank(s){return typeof s==='string'&&s.trim().length>0}

export function parseCases(raw){
  const ids=new Set(),rows=[]
  for(const [i,line] of raw.replace(/^\uFEFF/,'').split(/\r?\n/).entries()){
    if(!line.trim())continue
    let row
    try{row=JSON.parse(line)}catch{fail('invalid_json_line_'+(i+1))}
    if(!nonblank(row?.id)||!nonblank(row.query)||row.query.length>4000)fail('invalid_case_line_'+(i+1))
    const id=row.id.trim()
    if(ids.has(id))fail('duplicate_id')
    ids.add(id)
    const {expected_paths:expected=[],forbidden_paths:forbidden=[],expected_empty:empty=false}=row
    if(typeof empty!=='boolean'||[expected,forbidden].some(list=>!Array.isArray(list)||!list.every(nonblank)))fail('invalid_assertions')
    if(!expected.length&&!forbidden.length&&!empty)fail('missing_assertion')
    if((empty&&expected.length)||expected.some(path=>forbidden.includes(path)))fail('contradictory_assertions')
    rows.push({id,query:row.query.trim(),expected,forbidden,empty})
  }
  if(!rows.length)fail('empty_cases')
  return rows
}

export function aggregate(results){
  if(!results.length)fail('empty_cases')
  const ranking=results.filter(r=>r.ranked)
  const ratio=field=>results.filter(r=>r[field]).length/results.length
  return {total:results.length,ranked:ranking.length,retrievalRate:ratio('retrieval'),constraintRate:ratio('constraints'),
    passRate:ratio('passed'),hitAt1:ranking.length?ranking.filter(r=>r.rank===1).length/ranking.length:null,
    mrr:ranking.length?ranking.reduce((sum,r)=>sum+(r.rank?1/r.rank:0),0)/ranking.length:null}
}

export function evaluate(rows,search,revision,anchorId){
  const anchor=anchorId?rows.find(r=>r.id===anchorId):rows.find(r=>r.expected.length)
  if(!anchor?.expected.length)fail('positive_anchor_required')
  const start=revision()
  const check=()=>{
    if(revision()!==start)fail('revision_changed')
    const paths=search(anchor.query)
    if(!paths.some(p=>anchor.expected.includes(p)))fail('anchor_lost')
    return paths
  }
  const before=check()
  const cases=rows.map(({id,query,expected,forbidden,empty})=>{
    const paths=search(query)
    const rank=paths.findIndex(path=>expected.includes(path))+1
    const retrieval=empty?paths.length===0:!expected.length||rank>0
    const violations=paths.filter(path=>forbidden.includes(path))
    return {id,paths,rank:rank||null,ranked:!!expected.length,retrieval,constraints:!violations.length,
      violations,passed:retrieval&&!violations.length}
  })
  if(JSON.stringify(check())!==JSON.stringify(before)||revision()!==start)fail('anchor_changed')
  return {revision:start,anchor:anchor.id,cases,summary:aggregate(cases)}
}

const stopWords=new Set('的 是 了 什么 在 有 和 与 对 从 the is a an what how are was were do does did be been being have has had it its in on at to for of with by this that these those'.split(' '))
function expression(query){
  const tokens=[]
  for(const word of query.toLowerCase().split(/[\s,，。！？、；："'（）()\-_/\\·~～…\[\]【】{}《》<>]+/)){
    const mixed=/[a-z]/.test(word)&&/[\u3400-\u4dbf\u4e00-\u9fff]/.test(word)
    const pieces=mixed?word.split(/(?<=[a-z0-9])(?=[\u4e00-\u9fff])|(?<=[\u4e00-\u9fff])(?=[a-z0-9])/):[word]
    for(const piece of pieces){
      if(!piece||stopWords.has(piece))continue
      const chars=[...piece]
      if((mixed?/[\u4e00-\u9fff]/:/[\u3400-\u4dbf\u4e00-\u9fff]/).test(piece))
        for(let i=1;i<chars.length;i++)tokens.push(chars[i-1]+chars[i])
      tokens.push(piece)
    }
  }
  return tokens.map(t=>'"'+t.replaceAll('"','""')+'"*').join(' OR ')
}

function parseCliConfig() {
  let options;
  try {
    options = parseArgs({ options: Object.fromEntries(['wiki', 'limit', 'cases', 'report', 'data-dir', 'anchor-id'].map((k) => [k, { type: 'string' }])) }).values;
  } catch { fail('invalid_arguments'); }
  const { wiki, cases, report, limit = '20' } = options;
  if (!/^[a-z0-9_-]{1,200}$/i.test(wiki || '') || !cases || !report) fail('arguments_required');
  if (!/^(?:[1-9]\d?|100)$/.test(limit)) fail('invalid_limit');
  const root = options['data-dir'] || (process.env.DSH_HOME && join(process.env.DSH_HOME, 'data/dsh-plugins/knowledge/data'));
  if (!root || !isAbsolute(root) || /^[/\\]{2}/.test(root)) fail('test_data_dir_required');
  const dir = resolve(root);
  const output = existsSync(report) && statSync(report).isDirectory() ? join(report, 'source-free-' + wiki + '.json') : resolve(report);
  if (!output.endsWith('.json') || output === resolve(cases) || !existsSync(dirname(output)) || (existsSync(output) && realpathSync(output) === realpathSync(cases))) fail('report_path');
  const rel = relative(dir, realpathSync(dirname(output)));
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) fail('report_inside_index');
  return { wiki, cases, limit: Number(limit), dir, output, anchorId: options['anchor-id'] };
}

function run() {
  const { wiki, cases, limit, dir, output, anchorId } = parseCliConfig();
  const rows = parseCases(readFileSync(cases, 'utf8'));
  const dbFile = (...parts) => {
    const file = join(dir, ...parts);
    if (realpathSync(file) !== file || !lstatSync(file).isFile()) fail('unsafe_index_path');
    return file;
  };
  const lock = output + '.lock';
  const temp = output + '.' + randomUUID() + '.tmp';
  let handle, registry, index;
  try {
    try { handle = openSync(lock, 'wx'); } catch (e) { if (e.code === 'EEXIST') fail('report_busy'); throw e; }
    registry = new DatabaseSync(dbFile('knowledge.db'), { readOnly: true });
    const current = registry.prepare("SELECT version,status FROM knowledge_wiki WHERE wiki_id=? AND service_id='juscite' AND team_id='local' AND deleted_at IS NULL");
    const revision = () => { const row = current.get(wiki); if (row?.status !== 'ready') fail('wiki_not_ready'); return row.version; };
    revision();
    const indexPath = dbFile('juscite', 'local', wiki, 'index.db');
    index = new DatabaseSync(indexPath, { readOnly: true });
    index.exec('PRAGMA query_only=ON');
    const seeds = index.prepare('SELECT page_id,bm25(wiki_fts,5.0,1.0) AS score FROM wiki_fts WHERE wiki_fts MATCH ? ORDER BY score LIMIT ?');
    const meta = index.prepare('SELECT rel_path FROM page_meta WHERE page_id=?');
    const version = () => index.prepare('PRAGMA data_version').get().data_version;
    const prior = version();
    const snapshot = statSync(indexPath);
    const data = evaluate(rows, (q) => {
      const expr = expression(q);
      return expr ? seeds.all(expr, limit).map(({ page_id }) => { const p = meta.get(page_id)?.rel_path; if (!p) fail('missing_path'); return p; }) : [];
    }, revision, anchorId);
    if (version() !== prior || statSync(indexPath).ino !== snapshot.ino) fail('index_changed');
    const result = { wiki_id: wiki, limit, hop: 0, ...data };
    writeFileSync(temp, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temp, output);
    console.log(JSON.stringify(result.summary));
  } finally {
    index?.close(); registry?.close();
    if (handle !== undefined) { closeSync(handle); rmSync(temp, { force: true }); rmSync(lock, { force: true }); }
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{run()}catch(e){console.error(e.message.startsWith('source_free_eval:')?e.message:'source_free_eval:'+(e.code||'index_unavailable'));process.exitCode=1}
}

