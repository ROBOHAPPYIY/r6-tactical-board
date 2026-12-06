'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Maps = require('../mobile-app/web/map-updates.js');
const { create: createTransport } = require('../mobile-app/web/update-http.js');
const { create: createTasks } = require('../mobile-app/web/update-task.js');

const tick = () => new Promise(resolve => setImmediate(resolve));
function testClock() {
  const pending = new Map();
  let time = 0, id = 0;
  function setTimeout(fn, delay) {
    const key = id++;
    pending.set(key, { at: time + delay, fn });
    return key;
  }
  function clearTimeout(key) { pending.delete(key); }
  async function advance(to) {
    await tick();
    for (;;) {
      let next;
      for (const entry of pending) {
        if (entry[1].at <= to && (!next || entry[1].at < next[1].at)) next = entry;
      }
      if (!next) break;
      time = next[1].at;
      pending.delete(next[0]);
      next[1].fn();
      await tick();
    }
    time = to;
    await tick();
  }
  return { now: () => time, pending, setTimeout, clearTimeout, advance };
}

function environment(snapshot, finishTime, supportsTasks = true) {
  const clock = testClock(), cancels = [];
  const oldMap = { id: 'bank', name: 'Bank', nameZh: '银行', revision: 1, minFloorNumber: 0, maxFloorNumber: 2 };
  const offered = { ...oldMap, revision: 2 };
  const installed = { ...offered, floorIds: [0,1,2], viewBox: [0,0,100,110], sha256: 'a'.repeat(64), bytes: 100 };
  let activeId, deliver, requests = 0, polls = 0, lastBytes = 0;
  const json = body => ({ ok: body.ok, json: async () => body });
  const host = {
    MobileMapData: { maps: [oldMap] }, localStorage: { getItem: () => null, setItem() {} },
    AbortController, performance: { now: clock.now }, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    async fetch(raw, options) {
      const url = new URL(raw, 'https://offline.local');
      const id = url.searchParams.get('task');
      if (url.pathname.endsWith('/status')) return json({ ok: true, taskSupport: supportsTasks, installed: [] });
      if (url.pathname.endsWith('/check')) return json({ ok: true, checkedAt: 10, maps: [offered] });
      if (url.pathname.endsWith('/cancel')) {
        cancels.push(clock.now());
        if (deliver) deliver({ ok: false, error: '已取消更新，旧资料已保留' });
        return json({ ok: true, task: { id, state: 'cancelled', phase: 'downloading' } });
      }
      if (url.pathname.endsWith('/task')) {
        assert.equal(id, activeId);
        polls++;
        const value = snapshot(clock.now(), id);
        lastBytes = value.bytes;
        return json({ ok: true, task: value });
      }
      assert(url.pathname.endsWith('/install'));
      activeId = id;
      requests++;
      return new Promise((resolve, reject) => {
        let nativeTimer;
        deliver = body => {
          if (nativeTimer !== undefined) clock.clearTimeout(nativeTimer);
          resolve(json(body));
        };
        if (options.signal) options.signal.addEventListener('abort', () => {
          if (nativeTimer !== undefined) clock.clearTimeout(nativeTimer);
          reject(new Error('fetch aborted'));
        }, { once: true });
        if (Number.isFinite(finishTime)) nativeTimer = clock.setTimeout(() => deliver({ ok: true, map: installed }), finishTime);
      });
    }
  };
  const maps = Maps.create(host);
  return { clock, host, maps, cancels, stats: () => ({ requests, polls, lastBytes }) };
}
const moving = (t,id) => ({ id, state: 'running', phase: 'downloading', name: 'Bank', bytes: Math.floor(t/1000)*16000 });
async function startMap(env) {
  await env.maps.initialize();
  await env.maps.check();
  return { done: env.maps.installPending(['bank']) };
}
async function run() {
  const cases = [];
  let env = environment(moving, 605000);
  let { done } = await startMap(env);
  await env.clock.advance(605000);
  await done;
  assert.equal(env.maps.getState().installedCount,1);
  assert.deepEqual(env.maps.getState().lastInstalledIds,['bank']);
  assert.deepEqual(env.cancels,[]);
  assert.deepEqual(env.maps.getState().updates,[]);
  assert.equal(env.clock.pending.size,0);
  cases.push('十分钟内不断收到字节的银行更新超过两次旧上限，只有选中的地图提交，任务和计时器正常结束');

  env = environment((t,id) => {
    const bytes = t < 60000 ? Math.floor(t / 1000) * 10000 : Math.floor((t - 60000) / 1000) * 100;
    return {id, state:'running', phase:'downloading', name:'Bank', bytes, transferredBytes:(t < 60000 ? 0 : 600000) + bytes};
  }, 380000);
  ({ done } = await startMap(env));
  await env.clock.advance(380000); await done;
  assert.equal(env.maps.getState().installedCount,1);
  assert.deepEqual(env.cancels,[]);
  assert.equal(env.clock.pending.size,0);
  cases.push('源站换版全量重下时文件进度归零，新版持续收到的数据仍让任务保活，即使长时间未赶上旧进度');

  env = environment((t,id)=>moving(Math.min(t,120000),id),Infinity);
  ({ done } = await startMap(env));
  await env.clock.advance(359500);
  assert(env.maps.getState().busy);
  await env.clock.advance(361000);
  await done;
  assert.equal(env.cancels.length,1);
  assert(env.cancels[0]>=359500 && env.cancels[0]<=360500);
  assert.equal(env.maps.getState().installedCount,0);
  assert.deepEqual(env.maps.getState().updates.map(x=>x.id),['bank']);
  assert.match(env.maps.getState().message,/连接超时/);
  assert.equal(env.clock.pending.size,0);
  cases.push('字节停止后相同的轮询响应不会延长等待；空闲达到限时后取消原生任务，保留旧地图和重试入口');

  for (const profile of [() => { throw new Error('progress unreadable'); },
       (t,id)=>({ ...moving(t,id), id:'other-task' }), (t,id)=>({ ...moving(t,id), state:'idle',phase:'idle' })]) {
    env = environment(profile,Infinity);
    ({ done } = await startMap(env));
    await env.clock.advance(240500);
    await done;
    assert.deepEqual(env.cancels,[240000]);
    assert.equal(env.maps.getState().installedCount,0);
    assert.equal(env.clock.pending.size,0);
  }
  cases.push('失联、等待启动或来自其他任务的状态无法给下载续时');

  env = environment((t,id)=>({ id,state:'running',phase:t<180000?'downloading':'validating',name:'Bank',bytes:100 }),300000);
  ({ done } = await startMap(env));
  await env.clock.advance(300000);
  await done;
  assert.equal(env.maps.getState().installedCount,1);
  assert.deepEqual(env.cancels,[]);
  env = environment(moving,Infinity);
  ({ done } = await startMap(env));
  await env.clock.advance(250000);
  await env.maps.cancel();
  await done;
  assert.equal(env.maps.getState().installedCount,0);
  assert(env.cancels.every(t=>t===250000));
  assert.equal(env.clock.pending.size,0);
  cases.push('转入原生校验可继续等待，下载超过旧时限后仍可由用户立即取消');

  env = environment(moving,Infinity,false);
  ({ done } = await startMap(env));
  await env.clock.advance(240100);
  await done;
  assert.match(env.maps.getState().message,/连接超时/);
  assert.equal(env.stats().polls,0);
  assert.equal(env.maps.getState().installedCount,0);
  assert.equal(env.clock.pending.size,0);
  cases.push('没有原生任务进度的旧主机继续遵守原有固定限时');

  env = environment((t,id)=>({ id,state:'running',phase:'downloading',name:t<50000?'图标 A':'图标 B',bytes:100 }),110000);
  const request = createTransport(env.host,{failure:'失败'}), task = createTasks(env.host, request, '/api/catalog', null, ()=>true);
  const catalog = task.run('/api/catalog/install?revision=fixture',false,90000);
  await env.clock.advance(110000);
  assert.equal((await catalog).ok,true);
  assert.deepEqual(env.cancels,[]);
  assert.equal(env.clock.pending.size,0);
  cases.push('同一原生图标任务转到下一份资料时字节可重新计数，其他请求维持各自独立限时');
  return {pass:true,cases,scope:'Production map updater, native task observer and HTTP transport on a virtual clock with controlled native status responses.'};
}
run().then(data => {
  fs.writeFileSync(path.join(__dirname,'mobile-active-update-timeout-regression.json'),JSON.stringify(data,null,2)+'\n');
  console.log(JSON.stringify(data));
}).catch(error => { console.error(error); process.exitCode=1; });
