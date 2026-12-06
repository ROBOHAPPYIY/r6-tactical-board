'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const cases = [], pack = { revision:'a'.repeat(64), calls:{ bank:{ 'Main Stairs':'测试楼梯' }, newmap:{ 'Future Room':'新房间' } }, spawns:{ newmap:{ 'Main Gate':'正门' } } };
const checkedAt = Date.UTC(2026,11,3,0,0);
async function main() {
  let storage;
  const r = await fixture({ configureHost(win) {
    win.fetch = async url => ({ ok:true, json:async () => {
      if (url.includes('/catalog/status')) return {ok:true, catalog:null, calloutSupport:true};
      if (url.includes('callouts=1')) return {ok:true, revision:'b'.repeat(64), update:false, summary:{operatorsAdded:0,operatorsUpdated:0,itemsAdded:0,itemsUpdated:0}, callouts:pack, checkedAt};
      return {ok:true,installed:[],updates:[]};
    } });
  } });
  try {
    const w = r.win, names = w.MobileMapCallouts, resources = w.MobileResourceUpdates;
    const initial = names.resolve('bank','calls','Main Stairs');
    await resources.check();
    assert(resources.getState().updates.some(i => i.kind === 'callouts'));
    assert.equal(names.getState().lastChecked,checkedAt);
    assert.equal(names.resolve('bank','calls','Main Stairs'), initial);
    await resources.installPending([]);
    assert.equal(names.resolve('bank','calls','Main Stairs'), initial);
    r.engine.setFloors(1,2);
    const svg = r.byId('map-left').querySelector('svg'), text = node => [...node.querySelectorAll('text,tspan')].map(n=>n.textContent.trim());
    assert(text(svg).includes(initial));
    r.engine.setDrawingMode('pen'); r.engine.setDrawingShape('triangle'); r.stroke(0,[[.45,.45]]);
    await resources.installPending(['map-callouts']);
    assert.equal(r.byId('map-left').querySelector('svg'),svg);
    assert(text(svg).includes('测试楼梯')); assert(text(r.engine.configureFloorSvg(1)).includes('测试楼梯'));
    assert(r.engine.getState().drawing.shapePending);
    cases.push('A vocabulary-only update respects selection and refreshes the open Bank SVG and export without destroying a drawing draft.');
    assert.equal(names.resolve('newmap','calls','  FUTURE   ROOM '),'新房间');
    assert.equal(names.resolve('newmap','spawns','Main Gate'),'正门');
    assert.equal(names.resolve('newmap','calls','West Basement'),'西侧地下室');
    assert.equal(names.resolve('newmap','calls','Unlisted Xyzz'),'Unlisted Xyzz');
    assert.equal(names.resolve('newmap','spawns','A'),'A');
    cases.push('Future map IDs, spawn names, letter markers, normalized names, directional names and unknown proper nouns are handled separately.');
    r.byId('callout-editor').open = true; await r.settle();
    const select = r.byId('callout-select'), name = r.byId('callout-name');
    select.selectedIndex = [...select.options].findIndex(o=>o.textContent.startsWith('Main Stairs ·'));
    assert(select.selectedIndex >= 0); select.dispatchEvent(new w.Event('change'));
    name.value = '本机楼梯'; name.dispatchEvent(new w.Event('input')); r.click('callout-save');
    assert(text(svg).includes('本机楼梯')); assert(text(r.engine.configureFloorSvg(1)).includes('本机楼梯'));
    names.offer({revision:'x'}); assert.equal(names.resolve('bank','calls','Main Stairs'),'本机楼梯');
    storage = Object.fromEntries(Object.keys(w.localStorage).map(k=>[k,w.localStorage.getItem(k)]));
    cases.push('The in-app editor changes only the selected callout and a malformed remote pack preserves saved names.');
  } finally { await r.close(); }
  const offline = await fixture({storage, configureHost(w) { w.fetch = async()=>{ throw Error('offline'); }; }});
  try {
    const names = offline.win.MobileMapCallouts;
    assert.equal(names.getState().message,'已下载的报点词表可离线使用');
    assert.equal(names.getState().lastChecked,checkedAt);
    assert.equal(offline.win.MobileResourceUpdates.getState().lastChecked,checkedAt);
    assert.equal(offline.byId('update-callout-state').textContent.includes('尚未检查'),false);
    cases.push('A successful vocabulary check remains visible after reopening offline, independently of the icon and map check records.');
    assert.equal(names.resolve('bank','calls','Main Stairs'),'本机楼梯');
    names.setCustom('bank','calls','Main Stairs',''); assert.equal(names.resolve('bank','calls','Main Stairs'),'测试楼梯');
    const proto = offline.win.Storage.prototype, set = proto.setItem;
    names.offer({...pack,revision:'f'.repeat(64),calls:{bank:{'Main Stairs':'替换楼梯'}}});
    try {
      proto.setItem = ()=>{throw Error('quota')}; names.installPending();
      assert(names.getState().update); assert.equal(names.resolve('bank','calls','Main Stairs'),'测试楼梯');
      assert.throws(()=>names.setCustom('bank','calls','Main Stairs','本机楼梯'));
    } finally { proto.setItem = set; }
    cases.push('Downloaded and manual names survive offline restart. Reset restores the downloaded name. Failed writes preserve the active dictionary and can be retried.');
  } finally { await offline.close(); }
  await deferredUpdatePanel();
  await damagedStorage();
  await conflictingSourceAliases();
  cases.push('Conflicting translations for the same normalized map label preserve an earlier verified value or the English name while healthy labels update, including offline.');
  await preserveTranslationsAtPlaceholders();
  cases.push('English placeholders keep the previous Chinese map and room names online and after offline restart, while a healthy room translation updates.');
  fs.writeFileSync(path.join(__dirname,'mobile-map-callouts-regression.json'),JSON.stringify({pass:true,cases},null,2));
}
async function preserveTranslationsAtPlaceholders() {
  const id='future-annex', name='Future Annex', room='New Signal Room', healthy='Healthy Room';
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 480"><g id="Floor 1"><rect width="80" height="40"/></g></svg>';
  const installed=[{id,name,revision:1,minFloorNumber:1,maxFloorNumber:2,scaleFactor:1,viewBox:[0,0,800,480],floorIds:[1],
    updatedAt:1,bytes:svg.length,sha256:'a'.repeat(64)}];
  function page(storage) {
    return fixture({storage,configureHost(win){
      win.fetch=async url=>{
        if(url==='/api/maps/status')return {ok:true,json:async()=>({ok:true,installed})};
        if(url==='/api/catalog/status')return {ok:true,json:async()=>({ok:true,catalog:null,calloutSupport:true})};
        if(url.startsWith('/api/maps/cached/'))return {ok:true,text:async()=>svg};
        throw Error('unexpected URL '+url);
      };
    }});
  }
  function verify(r){
    assert.equal(r.win.MobileMapData.maps.find(record=>record.id===id).nameZh,'未来附楼');
    assert.equal(r.win.MobileMapCallouts.resolve(id,'calls',room),'新信号室');
    assert.equal(r.win.MobileMapCallouts.resolve(id,'calls',healthy),'健康房间');
  }
  const live=await page();
  let stored;
  try{
    const names=live.win.MobileMapCallouts,maps=live.win.MobileMapUpdates;
    maps.offerNames({[name]:'未来附楼'});
    names.offer({revision:'1'.repeat(64),calls:{[id]:{[room]:'新信号室',[healthy]:'旧名称'}},spawns:{}});
    names.installPending();
    maps.offerNames({'FUTURE  ANNEX':'future annex'});
    names.offer({revision:'2'.repeat(64),calls:{[id]:{[room]:'NEW  SIGNAL ROOM',[healthy]:'健康房间'}},spawns:{}});
    assert.match(names.getState().message,/跳过 1 条英文占位译名/);
    names.installPending();
    verify(live);
    stored=Object.fromEntries(Object.keys(live.win.localStorage).map(key=>[key,live.win.localStorage.getItem(key)]));
  }finally{await live.close();}
  const offline=await page(stored);
  try{verify(offline);assert.deepEqual(offline.errors,[]);}finally{await offline.close();}
}

async function conflictingSourceAliases() {
  const packKey='r6calls.mobile.mapCallouts.v1';
  const localPack={revision:'3'.repeat(64),calls:{bank:{'Main Stairs':'已核对主梯','Server Junction':'旧版交换间',
    'Reactive &amp;quot; Door':'原始译名 &amp;quot; 保留'}},spawns:{}};
  const incoming={revision:'4'.repeat(64),calls:{bank:{'Main Stairs':'冲突楼梯一','MAIN  STAIRS':'冲突楼梯二',
    'Server Junction':'交汇甲','SERVER JUNCTION':'交汇乙','Fresh Room':'新房间','FRESH  ROOM':'新房间',
    'Reactive &amp;quot; Door':'冲突门甲','REACTIVE  &amp;quot;  DOOR':'冲突门乙',
    'Uncertain Nook':'小角落甲','UNCERTAIN  NOOK':'小角落乙'}},spawns:{}};
  let persisted;
  const r=await fixture({storage:{[packKey]:JSON.stringify(localPack)}});
  function expected(names) {
    assert.equal(names.resolve('bank','calls','Main Stairs'),'已核对主梯');
    assert.equal(names.resolve('bank','calls','SERVER JUNCTION'),'旧版交换间');
    assert.equal(names.resolve('bank','calls','Fresh Room'),'新房间');
    assert.equal(names.resolve('bank','calls','Reactive &amp;quot; Door'),'原始译名 &quot; 保留');
    assert.equal(names.resolve('bank','calls','Uncertain Nook'),'Uncertain Nook');
  }
  try {
    const names=r.win.MobileMapCallouts;
    names.offer(incoming);assert(names.getState().update);
    assert.match(names.getState().message,/跳过 8 条异常译名/);
    names.installPending();expected(names);
    names.offer(incoming);assert.equal(names.getState().update,false);
    r.engine.setFloors(1,2);
    const svg=r.byId('map-left').querySelector('svg');
    assert([...svg.querySelectorAll('text,tspan')].some(node=>node.textContent.trim()==='已核对主梯'));
    persisted=r.win.localStorage.getItem(packKey);
  } finally {await r.close();}
  const offline=await fixture({storage:{[packKey]:persisted},configureHost(win){win.fetch=async()=>{throw Error('offline');};}});
  try {expected(offline.win.MobileMapCallouts);} finally {await offline.close();}
  const legacy=await fixture({storage:{[packKey]:JSON.stringify(incoming)},configureHost(win){win.fetch=async()=>{throw Error('offline');};}});
  try {
    const names=legacy.win.MobileMapCallouts;
    assert.equal(names.resolve('bank','calls','Server Junction'),'Server Junction');
    assert.equal(names.resolve('bank','calls','Uncertain Nook'),'Uncertain Nook');
    assert.equal(names.resolve('bank','calls','Fresh Room'),'新房间');
  } finally {await legacy.close();}
}

async function deferredUpdatePanel() {
  const r = await fixture({storage:{'r6calls.mobile.mapCalloutChecks.v1':'Infinity'}});
  try {
    const w = r.win, names = w.MobileMapCallouts;
    assert.equal(names.getState().lastChecked,null);
    const text = node => [...node.querySelectorAll('tspan')].map(n=>n.textContent.trim());
    const initial = names.resolve('bank','calls','Main Stairs');
    r.engine.setFloors(1,2);
    r.click('update-open');
    names.offer(pack);
    const exportBusy = w.MobileMapExport.isBusy;
    w.MobileMapExport.isBusy = () => true;
    await w.MobileResourceUpdates.installPending(['map-callouts']);
    assert(text(r.byId('map-left')).includes(initial));
    assert(text(r.engine.configureFloorSvg(1)).includes(initial));
    assert.match(r.byId('update-callout-state').textContent, /将在导出完成后生效/);
    names.offer(pack,checkedAt);
    assert.match(names.getState().message,/将在导出完成后生效/);
    w.MobileMapExport.isBusy = exportBusy;
    w.dispatchEvent(new w.Event('r6-map-export-idle'));
    assert.match(r.byId('update-callout-state').textContent, /词表已更新，可离线使用/);
    assert(text(r.byId('map-left')).includes('测试楼梯'));
    cases.push('The open update panel refreshes when an export finishes and the deferred dictionary becomes active.');
  } finally { await r.close(); }
}
async function damagedStorage() {
  const key = 'r6calls.mobile.mapCalloutNames.v1', backup = 'r6calls.mobile.mapCalloutNames.damaged.v1';
  const unaffected = JSON.stringify(['bank','calls','office']);
  const original = JSON.stringify([[unaffected,'自订办公室'],['invalid-row']]);
  const r = await fixture({storage:{[key]:original}});
  try {
    const w = r.win, names = w.MobileMapCallouts;
    assert.equal(names.resolve('bank','calls','Office'),'自订办公室');
    const proto = w.Storage.prototype, write = proto.setItem;
    try {
      proto.setItem = function (name,value) {
        if (name === key) throw Error('quota');
        write.call(this,name,value);
      };
      assert.throws(()=>names.setCustom('bank','calls','Main Stairs','恢复后楼梯'), /译名保存失败/);
      assert.equal(w.localStorage.getItem(key),original);
      assert.equal(w.localStorage.getItem(backup),original);
    } finally { proto.setItem = write; }
    r.byId('callout-editor').open = true; await r.settle();
    const select = r.byId('callout-select'), input = r.byId('callout-name');
    select.selectedIndex = [...select.options].findIndex(o=>o.textContent.startsWith('Main Stairs ·'));
    assert(select.selectedIndex >= 0);
    select.dispatchEvent(new w.Event('change'));
    input.value = '恢复后楼梯'; input.dispatchEvent(new w.Event('input')); r.click('callout-save');
    assert.match(r.byId('callout-status').textContent,/已保留原损坏记录/);
    assert.equal(names.resolve('bank','calls','Office'),'自订办公室');
    assert.equal(names.resolve('bank','calls','Main Stairs'),'恢复后楼梯');
    assert.deepEqual(JSON.parse(w.localStorage.getItem(key)),[[unaffected,'自订办公室'],[JSON.stringify(['bank','calls','main stairs']),'恢复后楼梯']]);
    w.localStorage.setItem(key,'{broken');
    assert(names.setCustom('bank','calls','Main Stairs','重存楼梯'));
    assert.equal(w.localStorage.getItem(backup),'{broken');
    assert.equal(names.resolve('bank','calls','Office'),'自订办公室');
    assert.equal(names.resolve('bank','calls','Main Stairs'),'重存楼梯');
    cases.push('A damaged row or JSON payload can be recovered on save, preserving valid names and retaining damaged bytes before replacing the active record.');
  } finally { await r.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
