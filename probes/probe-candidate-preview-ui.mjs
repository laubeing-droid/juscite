#!/usr/bin/env node
/** Actual candidate EXE -> model settings, chat Mermaid and uploaded CJK PDF.
 * Synthetic loopback provider and one-page fixture only, with the existing rig.
 * Fixture generated with ReportLab standard CID fonts; no font files embedded.
 */
// @cat: 守卫
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { copyFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withCandidatePage, waitForCandidateClients } from './candidate-product-rig.mjs';

assert.ok(process.argv[2], 'usage: node probes/probe-candidate-preview-ui.mjs <final-app-dir>');
const appDir = resolve(process.argv[2]);
const checks = [], sockets = new Set(); let artifactRoot, hits = 0;
const reply = 'SYNTHETIC PREVIEW REGRESSION\n\n```mermaid\nflowchart LR\n A[合成材料] --> B[人工复核]\n B --> C["$$x^2 + \\frac{1}{2}$$"]\n```\n\n**仅用于合成验证**';
const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') { res.setHeader('content-type','application/json'); return res.end(JSON.stringify({object:'list',data:[{id:'synthetic-preview-only',object:'model'}]})); }
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404); return res.end(); }
  const parts=[]; for await (const part of req) parts.push(part);
  const body=JSON.parse(Buffer.concat(parts)); assert.equal(body.model,'synthetic-preview-only'); hits++;
  res.writeHead(200,{'content-type':'text/event-stream'});
  for(const [delta, finish_reason] of [[{role:'assistant'},null],[{content:reply},null],[{},'stop']]) res.write('data: '+JSON.stringify({id:'synthetic-preview',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
  res.end('data: [DONE]\n\n');
});
server.on('connection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s));});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const check=(id,ok)=>{checks.push({id,status:ok?'PASS':'FAIL'});assert.ok(ok,id);console.log('PASS '+id);};
try {
  await withCandidatePage(appDir, async ({page,root})=>{
    artifactRoot=root; const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(20000);
    const setup=page.getByRole('dialog').filter({has:page.locator('#initial-setup-title')});
    if(await setup.isVisible())await setup.getByRole('button',{name:'关闭',exact:true}).first().click();
    await page.locator('[data-u6-activity-rail]').getByRole('button',{name:'设置',exact:true}).click();
    await page.getByRole('tablist',{name:'设置分类',exact:true}).getByRole('tab',{name:'模型网关',exact:true}).click();
    await page.getByRole('button',{name:/^自定义/}).click();
    await page.locator('[data-model-gateway-models] input[type=password]').fill('synthetic-preview-only-key');
    await page.getByLabel('接口地址',{exact:true}).fill('http://127.0.0.1:'+server.address().port+'/v1');
    await page.getByRole('button',{name:'测试连接并拉取清单',exact:true}).click();
    await page.getByText('已读取实际模型清单；选择模型并应用后生效。',{exact:true}).waitFor();
    await page.getByLabel('默认对话模型',{exact:true}).selectOption('synthetic-preview-only');
    await page.getByRole('button',{name:'使用此模型并重新连接',exact:true}).click();
    await page.getByText(/模型设置已应用/).waitFor();await waitForCandidateClients(page);
    check('normal-model-settings',true);
    await page.getByRole('button',{name:/^← /}).click();
    await page.locator('[data-u6-activity-rail]').getByRole('button',{name:'工作台',exact:true}).click();
    const pdf=join(root,'synthetic-preview.pdf');copyFileSync(new URL('fixtures/preview-regression-zh.pdf',import.meta.url),pdf);
    await page.locator('input[type=file][accept="*/*"]').setInputFiles(pdf);
    await page.getByText('synthetic-preview.pdf',{exact:true}).first().waitFor();
    await page.locator('textarea').last().fill('请展示合成流程图；附件仅供预览测试。');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    const answer=page.locator('[data-message-anchor] .ds-chat-answer').filter({hasText:'SYNTHETIC PREVIEW REGRESSION'}).last();
    await answer.waitFor({timeout:60000});await answer.locator('.ds-mermaid-canvas > svg').waitFor({timeout:60000});
    check('normal-mermaid-svg',await answer.locator('.ds-mermaid-canvas').getByText('人工复核',{exact:true}).isVisible());
    const math=answer.locator('.ds-mermaid-canvas math').first();await math.waitFor();
    check('normal-mermaid-math',await math.evaluate(n=>{const r=n.getBoundingClientRect();return r.width>10&&r.height>10&&n.textContent.includes('x')&&n.textContent.includes('2');}));
    check('svg-no-active-handlers',await answer.locator('svg [onload],svg [onerror],svg script,svg a[href^="javascript:"]').count()===0);
    await page.screenshot({path:join(root,'mermaid.png'),fullPage:true});
    // Observe the normal files control before selecting its attachment preview.
    writeFileSync(join(root,'buttons.json'),JSON.stringify(await page.getByRole('button').allTextContents(),null,2));
    await page.getByRole('button',{name:/对话文件/}).click();
    await page.getByRole('button',{name:/synthetic-preview\.pdf/}).last().click();
    const image=page.getByRole('img',{name:'synthetic-preview.pdf 第 1 页',exact:true});await image.waitFor({timeout:60000});
    check('normal-pdf-page-image',await image.evaluate(n=>n.complete&&n.naturalWidth>200&&n.naturalHeight>50));
    await page.locator('.pdfjs-text-layer').getByText('SYNTHETIC PDF PREVIEW 20261205',{exact:true}).waitFor({timeout:30000});
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('.pdfjs-text-layer')).some(e=>e.textContent.includes('合成中文文书')&&e.textContent.includes('本机预览')),undefined,{timeout:30000});
    check('pdf-worker-font-text-layer',true);
    check('no-page-exceptions',errors.length===0);check('actual-loopback-chat',hits>0);
    await page.screenshot({path:join(root,'pdf-preview.png'),fullPage:true});
  });
} finally {
  for(const socket of sockets)socket.destroy();server.closeAllConnections();await new Promise(done=>server.close(done));
  if(artifactRoot)writeFileSync(join(artifactRoot,'preview-regression.json'),JSON.stringify({appDir,planned:8,checks,hits},null,2));
}
