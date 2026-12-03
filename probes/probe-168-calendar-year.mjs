#!/usr/bin/env node
/** Same registered calendar route, over real isolated HTTP; no second annual dataset. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Router } from '../runtime/dist/server/router.js';
import { mountDeadlineLawModule } from '../runtime/dist/modules/deadline-law.js';
import { makeChecks } from './rig.mjs';
const router = new Router(), { host } = mountDeadlineLawModule(router), { check, finish } = makeChecks();
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1'), route = router.resolve(req.method, url.pathname);
  try {
    assert.ok(route && typeof route === 'object');
    const result = await route.handler(req, { params: route.params, query: url.searchParams }, undefined, res);
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(result));
  } catch (error) { res.writeHead(error.status ?? 500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: error.message })); }
});
try {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const call = async query => { const response = await fetch('http://127.0.0.1:' + server.address().port + '/v1/juscite.deadline.law/calendar' + query); return { status: response.status, value: await response.json() }; };
  let result = await call('');
  check('existing-shape', 'no-year query retains the existing three-year summary', result.status === 200 && result.value.years.length === 3 && !result.value.holidays);
  for (const [year, holidayDays, makeupDays] of [[2026, 33, 6], [2027, 29, 5]]) {
    result = await call('?year=' + year);
    check('year-' + year, 'annual date projection matches the rechecked official notice', result.status === 200 && result.value.year === year && result.value.available === true && result.value.holidays.length === holidayDays && result.value.makeup.length === makeupDays && result.value.source.url.startsWith('https:'));
    check('unique-' + year, 'each projected date occurs once and keeps its label', new Set(result.value.holidays.map(row => row.date)).size === holidayDays && result.value.holidays.every(row => row.name && row.date.startsWith(year + '-')));
  }
  for (const query of ['?year=2024', '?year=2028']) {
    result = await call(query); check(query, 'unknown years retain named fail-closed refusal', result.status === 400 && result.value.error.includes('HOLIDAY_YEAR_UNKNOWN'));
  }
  for (const query of ['?year=', '?year=2026x', '?year=2026&year=2027']) {
    result = await call(query); check(query, 'invalid or duplicated year parameters are rejected', result.status === 400);
  }
} finally { server.closeAllConnections(); await new Promise(done => server.close(done)); host.disposeAll(); }
process.exitCode = finish('CALENDAR-YEAR');
