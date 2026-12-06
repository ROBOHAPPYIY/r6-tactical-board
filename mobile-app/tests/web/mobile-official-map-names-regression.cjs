'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');

const nameKey = 'r6calls.mobile.mapNames.v1';
const old = {id:'atlas-legacy', name:'Legacy Atlas', revision:1, minFloorNumber:1, maxFloorNumber:2, scaleFactor:1};
const added = {...old, id:'atlas-new', name:'New Atlas'};
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 480"><g id="Floor 1"><rect width="80" height="40"/></g></svg>';
function record(base) {
  return {...base, floorIds:[1], viewBox:[0,0,800,480], updatedAt:1, bytes:svg.length, sha256:'a'.repeat(64)};
}
function mockNative(installed) {
  const server = {installed, requests:[], names:{'New Atlas':'测试场','Legacy Atlas':'测试场',Bank:'银行测试名'}};
  server.fetch = async url => {
    server.requests.push(url);
    let body;
    if (url === '/api/maps/status') body = {installed:server.installed};
    else if (url === '/api/catalog/status') body = {catalog:null,calloutSupport:true,deepCheckSupport:true};
    else if (url.startsWith('/api/maps/cached/')) return {ok:true, text:async()=>svg};
    else if (server.offline) throw Error('offline');
    else if (url === '/api/maps/check') {
      if (server.mapGate) await server.mapGate;
      body = {maps:[old,added]};
    } else if (url.startsWith('/api/catalog/check')) {
      if (server.languageGate) await server.languageGate;
      body = {mapNames:server.names,iconError:'单独图标检查失败',calloutError:'词表单独失败'};
    } else if (url === '/api/maps/install?id=atlas-new&revision=1') {
      const map = record(added); server.installed.push(map); body = {map};
    } else throw Error('unexpected path ' + url);
    return {ok:true, json:async()=>({ok:true,...body})};
  };
  return server;
}
async function until(test) {
  const limit = Date.now()+8000;
  while (!test()) {
    if (Date.now()>limit) throw Error('Timed out: '+test);
    await new Promise(resolve=>setTimeout(resolve,15));
  }
}
const card = (r,id) => r.doc.querySelector('.map-favorite-button[data-map-id="'+id+'"]')?.parentElement.querySelector('.map-card');
function query(r, text) {
  const input=r.byId('map-search');
  input.value=text; input.dispatchEvent(new r.win.Event('input',{bubbles:true}));
}
function storage(r) {
  const store=r.win.localStorage;
  return Object.fromEntries(Array.from({length:store.length},(_,i)=>{const k=store.key(i);return [k,store.getItem(k)];}));
}
const page=(server,saved)=>fixture({storage:saved,configureHost(win){win.fetch=server.fetch;}});

(async()=>{
  const cases=[], scratch=fs.mkdtempSync(path.join(os.tmpdir(),'r6-map-names-'));
  let r;
  try {
    const server=mockNative([record(old)]);
    r=await page(server);
    r.click('map-switch');
    assert.equal(card(r,old.id).querySelector('.map-card-copy').textContent,old.name);
    assert.equal(card(r,old.id).querySelector('.map-card-copy>span'),null);
    card(r,old.id).click();
    await until(()=>r.engine.getState().mapId===old.id && r.byId('map-message').hidden);
    const surface=r.byId('map-left').querySelector('.mobile-map-svg');
    r.click('map-switch');query(r,'测试场');
    assert.equal(card(r,old.id),undefined);
    cases.push('An older downloaded map without a translation appears once by its English name.');

    let release;
    server.languageGate=new Promise(resolve=>{release=resolve;});
    const checking=r.win.MobileResourceUpdates.check();
    await until(()=>r.win.MobileMapUpdates.getState().updates.some(item=>item.id===added.id));
    assert.equal(r.byId('update-list').querySelector('strong').textContent,added.name);
    release();await checking;
    assert.equal(r.byId('update-list').querySelector('strong').textContent,'测试场');
    assert.equal(r.byId('map-name').textContent,'测试场');
    assert.equal(r.byId('map-switch').getAttribute('aria-label'),'当前地图：测试场，选择其他地图');
    assert.equal(r.byId('map-left').querySelector('.mobile-map-svg'),surface);
    assert.equal(card(r,old.id).querySelector('.map-card-copy>span').textContent,old.name);
    assert.equal(r.win.MobileMapData.maps.find(map=>map.id==='bank').nameZh,'银行');
    assert.equal(server.requests.filter(url=>url.startsWith('/api/catalog/check')).length,1);
    cases.push('Names arriving after the map list refresh the checkbox, open map title and live picker search while independent icon/callout checks fail; the map SVG and curated bundled name are retained.');

    await r.win.MobileResourceUpdates.installPending([added.id]);
    assert.equal(r.doc.querySelectorAll('.map-card').length,2);
    assert.notEqual(card(r,old.id),card(r,added.id));
    card(r,added.id).click();
    await until(()=>r.engine.getState().mapId===added.id && r.byId('map-message').hidden);
    assert.match(r.byId('map-subtitle').textContent,/New Atlas/);
    cases.push('A newly downloaded map immediately shares the official name; two maps with the same translation keep separate IDs, accessible cards and English subtitles.');

    server.names={'New Atlas':'新版试验场','Legacy Atlas':' ','invalid':'Z'.repeat(161)};
    await r.win.MobileCatalogUpdates.check({deep:true});
    assert.equal(r.byId('map-name').textContent,'新版试验场');
    assert.equal(r.win.MobileMapData.maps.find(map=>map.id===old.id).nameZh,'测试场');
    const file=path.join(scratch,'snapshot.json');
    fs.writeFileSync(file,JSON.stringify({storage:storage(r),installed:server.installed}));
    await r.close();r=null;
    const saved=JSON.parse(fs.readFileSync(file,'utf8')), offline=mockNative(saved.installed);
    offline.offline=true;
    r=await page(offline,saved.storage);
    await until(()=>r.engine.getState().mapId===added.id && r.byId('map-message').hidden);
    assert.equal(r.byId('map-name').textContent,'新版试验场');
    r.click('map-switch');query(r,'新版试验');
    assert.equal(card(r,added.id).querySelector('strong').textContent,'新版试验场');
    assert(!offline.requests.some(url=>url.includes('/check')));
    cases.push('A deep language refresh is persisted; a fresh offline page and reconstructed native cache restore the translated current map and Chinese search with no network check.');

    const maps=r.win.MobileMapUpdates, store=r.win.localStorage;
    const proto=Object.getPrototypeOf(store), originalWrite=proto.setItem;
    let writes=0;
    proto.setItem=function(key,value){ if(key===nameKey){writes++;throw Error('quota');}return originalWrite.call(this,key,value); };
    maps.offerNames({'New Atlas':'新译名'});
    assert.equal(r.byId('map-name').textContent,'新译名');
    assert.equal(JSON.parse(store.getItem(nameKey))['New Atlas'],'新版试验场');
    assert.match(maps.getState().message,/未能保存/);
    proto.setItem=originalWrite;
    maps.offerNames({'New Atlas':'新译名'});
    assert.equal(writes,1);assert.equal(JSON.parse(store.getItem(nameKey))['New Atlas'],'新译名');
    assert.doesNotMatch(maps.getState().message,/未能保存/);
    cases.push('When the name cache cannot be written, the previous durable table survives, current-session labels work, and an identical next response retries persistence.');

    const fresh=mockNative([]);
    await r.close();r=null;r=await page(fresh,{[nameKey]:'invalid-json'});
    fresh.mapGate=new Promise(resolve=>{release=resolve;});
    const early=r.win.MobileResourceUpdates.check();
    await until(()=>r.win.localStorage.getItem(nameKey)?.includes('测试场'));
    release();await early;
    assert.equal(r.byId('update-list').querySelector('strong').textContent,'测试场');
    fresh.offline=true;await r.win.MobileResourceUpdates.check();
    assert.equal(r.byId('update-list').querySelector('strong').textContent,'测试场');
    assert.deepEqual(r.errors,[]);
    cases.push('Names arriving before map metadata work with an unusable prior local record; loss of the source connection keeps the last usable list.');
    const accented={...old,id:'cafe-ridge',name:'Café Ridge'};
    const liveNames=mockNative([record(old),record(added),record(accented)]);
    await r.close();r=await page(liveNames);
    const mapName=id=>r.win.MobileMapData.maps.find(map=>map.id===id).nameZh;
    liveNames.names={'nEW  ATLAS':'新版地图','legacy ATLAS':'旧名甲','LEGACY  ATLAS':'旧名乙','CAFE\u0301  RIDGE':'咖啡岭'};
    await r.win.MobileCatalogUpdates.check({deep:true});
    assert.equal(mapName(added.id),'新版地图');
    assert.equal(mapName(old.id),old.name);
    assert.equal(mapName(accented.id),'咖啡岭');
    const nameService=r.win.MobileMapUpdates;
    for(let batch=0;batch<3;batch++){
      const incoming={};
      for(let n=0;n<256;n++)incoming['Other Map '+batch+' '+n]='其他地图 '+n;
      nameService.offerNames(incoming);
    }
    assert.equal(mapName(added.id),'新版地图');
    assert.equal(mapName(old.id),old.name);
    assert.equal(mapName(accented.id),'咖啡岭');
    const aged=storage(r);
    assert.equal(Object.keys(JSON.parse(aged[nameKey])).length,512);
    await r.close();r=null;
    liveNames.offline=true;r=await page(liveNames,aged);
    assert.equal(mapName(added.id),'新版地图');
    assert.equal(mapName(old.id),old.name);
    assert.equal(mapName(accented.id),'咖啡岭');
    r.click('map-switch');query(r,'新版地');
    assert.equal(card(r,added.id).querySelector('strong').textContent,'新版地图');
    r.win.MobileMapUpdates.offerNames({'Legacy Atlas':'旧图正式名'});
    assert.equal(mapName(old.id),'旧图正式名');
    assert.deepEqual(r.errors,[]);
    cases.push('Map name checks recover case and spacing variants through a capped offline cache, leave conflicting aliases unresolved, and prefer an exact name.');
    const report={pass:true,cases,scope:'Shipped page, update coordinator, catalog/map adapters and map picker in JSDOM. Native network/cache endpoints are fixtures; cold restart opens a fresh page from a disk snapshot.'};
    fs.writeFileSync(path.join(__dirname,'mobile-official-map-names-regression.json'),JSON.stringify(report,null,2)+'\n');
    console.log(cases.length+' map name cases passed');
  } finally {
    if(r) await r.close();
    fs.rmSync(path.join(scratch,'snapshot.json'),{force:true});fs.rmdirSync(scratch);
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
