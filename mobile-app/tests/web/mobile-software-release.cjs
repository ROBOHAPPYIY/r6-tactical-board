'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const web = path.join(__dirname, '../mobile-app/web');
const dom = new JSDOM(fs.readFileSync(path.join(web, 'index.html'), 'utf8'), {runScripts:'outside-only',url:'https://appassets.androidplatform.net/assets/index.html'});
const host = dom.window, doc = host.document;
const button = doc.getElementById('software-check'), status = doc.getElementById('software-status'), page = doc.getElementById('software-release');
const checks = [];
let requests = 0, reply;
host.fetch = async (url) => { assert.equal(url, '/api/software/latest'); requests++; return await reply; };
host.eval(fs.readFileSync(path.join(web, 'software-updates.js'), 'utf8'));
const response = (installed, tag, installedCode = 134, latestCode = 134) => ({ok:true,json:async () => ({installed,tag,installedCode,latestCode})});
async function click(value) {
  reply = value;
  button.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(button.disabled,false);
}
async function run() {
  assert.equal(requests,0); checks.push('Startup does not contact GitHub.');
  await click(response('2.9.9','v2.10.0'));
  assert.match(status.textContent,/发现新版 2.10.0/); assert.equal(page.hidden,false);
  assert.equal(page.href,'https://github.com/ROBOHAPPYIY/r6-tactical-board/releases/tag/v2.10.0'); checks.push('A numerically newer stable version links to its exact release.');
  await click(response('2.0.1','v2.0.1')); assert.match(status.textContent,/已是最新/);assert.equal(page.hidden,true);checks.push('Equal versions show current with no download action.');
  await click(response('2.0.0','v2.0.0',133,134)); assert.match(status.textContent,/同版本更新/); assert.ok(page.href.endsWith('/tag/v2.0.0')); checks.push('A higher build of the same release is offered.');
  await click(response('2.0.0','v2.0.0',134,133)); assert.match(status.textContent,/高于/); assert.equal(page.hidden,true); checks.push('An older same-version build is not offered.');
  await click(response('2.0.0','v2.0.0',134,null)); assert.match(status.textContent,/未注明构建号/); checks.push('Unlabelled same-version APKs do not claim a definitive match.');
  await click({ok:false,status:422});assert.match(status.textContent,/暂未提供/);checks.push('An absent usable APK is reported separately.');
  await click(response('2.0.1','v2.0.0'));assert.match(status.textContent,/高于/);assert.equal(page.hidden,true);checks.push('The app never recommends a downgrade.');
  await click(response('2.0.1','v2.1.0-beta'));assert.match(status.textContent,/未能完成/);assert.ok(page.href.endsWith('/latest'));checks.push('An unsupported tag is not treated as an installable update.');
  await click({ok:false,status:429});assert.match(status.textContent,/限制访问/);checks.push('Rate limits offer a release page and retry.');
  await click({ok:false,status:404});assert.match(status.textContent,/找不到公开正式版/);checks.push('A missing public release is distinct from being current.');
  let reject;reply=new Promise((resolve,r)=>{reject=r;});const before=requests;
  button.click();button.click();assert.equal(requests,before+1);assert.equal(button.disabled,true);reject(new Error('offline'));
  await new Promise(resolve=>setImmediate(resolve));assert.equal(button.disabled,false);assert.match(status.textContent,/确认网络/);
  await click(response('2.0.0','v2.0.1'));assert.match(status.textContent,/发现新版/);checks.push('Offline failure is retryable, repeated taps share one check.');
  fs.writeFileSync(path.join(__dirname,'mobile-software-release.json'),JSON.stringify({pass:true,cases:checks},null,2));
  dom.window.close();
}
run().catch(error=>{console.error(error);process.exitCode=1;});

