'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {createHash} = require('node:crypto');
const {fixture} = require('./mobile-v18-layout-integration-regression.cjs');
const clone = value => JSON.parse(JSON.stringify(value));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  const started = Date.now();
  while (!check()) { if (Date.now() - started > 9000) throw Error('Timed out: ' + check); await wait(20); }
}
function version(id,rev,floors,box) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+box.join(' ')+'">'
    + floors.map(n=>'<g id="Floor '+n+'"><g id="'+n+'-duct"><path d="M0 0L1 1"/></g></g>').join('') + '</svg>';
  return {svg, descriptor:{id,name:id==='bank'?'Bank':id,revision:rev,minFloorNumber:Math.min(...floors),
    maxFloorNumber:Math.max(...floors),floorIds:floors,viewBox:box,scaleFactor:1,sha256:createHash('sha256').update(svg).digest('hex'),
    bytes:Buffer.byteLength(svg),origin:'downloaded',storage:'private'}};
}
function server() {
  const latest=version('bank',20,[1,2,4],[10,20,640,320]), previous=version('bank',17,[1,7],[80,90,800,500]);
  const result={latest,previous,selected:'previous',updates:[],requests:[]};
  const json=(body,status=200)=>({ok:status===200,status,json:async()=>clone(body)});
  result.fetch=async raw=>{
    const u=new URL(raw,'http://local.test'), id=u.searchParams.get('id');result.requests.push([u.pathname,id]);
    if (u.pathname==='/api/catalog/status') return json({ok:true,catalog:null});
    if (u.pathname==='/api/maps/status') {
      if (result.statusGate) await result.statusGate;
      return json({ok:true,mapVersionSupport:true,versionMapIds:['gone','bank'],installed:[latest.descriptor]});
    }
    if (u.pathname==='/api/maps/versions') {
      if(id==='gone')return json({ok:false,error:'missing record'},404);
      if (result.versionGate) await result.versionGate;
      return json({ok:true,id,latest:latest.descriptor,previous:previous.descriptor,selected:result[result.selected].descriptor,selectedSlot:result.selected});
    }
    if (u.pathname==='/api/maps/version-file') {
      const v=[latest,previous].find(v=>v.descriptor.sha256===u.searchParams.get('sha256'));
      return {ok:true,status:200,text:async()=>v.svg};
    }
    if (u.pathname==='/api/maps/check') {
      const definitions={floorDefinitions:[{number:1,name:'北侧平台'}],detailLayerIds:['duct']};
      Object.assign(latest.descriptor, definitions);
      return json({ok:true,maps:[latest.descriptor]});
    }
    if (u.pathname==='/api/maps/select') {
      const previousValue=result[result.selected];
      assert.equal(previousValue.descriptor.sha256, u.searchParams.get('fromSha256'));
      result.selected=latest.descriptor.sha256===u.searchParams.get('sha256')?'latest':'previous';
      return result.fetch('/api/maps/versions?id=bank');
    }
    if (u.pathname==='/api/maps/cached/bank.svg') return {ok:true,text:async()=>latest.svg};
    throw Error('Unexpected route '+u.pathname);
  };
  return result;
}

async function retryRequestedMapAfterReadFailure(fault) {
  const prefKey='r6calls.mobile.v1', journalKey='r6calls.mobile.backupRecovery.v1';
  const saved={version:1,currentMap:'bank',views:{bank:{mapId:'bank',leftFloor:2,rightFloor:1,angle:15,
    scale:1.7,markers:[{id:'keep',x:555,y:320}]}}};
  const savedText=JSON.stringify(saved);
  let blocked=true, failures=0, readStored;
  const r=await fixture({expectStartupError:true,storage:{[prefKey]:savedText},configureHost(win) {
    if(fault===journalKey) win.indexedDB=null;
    const get=win.Storage.prototype.getItem;
    readStored=()=>get.call(win.localStorage,prefKey);
    win.Storage.prototype.getItem=function(key) {
      if(blocked && key===fault) { failures++; throw new win.DOMException('Temporary storage read failure','UnknownError'); }
      return get.call(this,key);
    };
  }});
  try {
    async function selectWhileBlocked(id) {
      r.click('map-switch');
      const card=[...r.doc.querySelectorAll('.map-card')].find(button=>button.querySelector('img')?.getAttribute('src')==='img/thumbnails/'+id+'.webp');
      assert.ok(card); const reads=failures; card.click();
      await until(()=>failures>reads && !r.byId('retry-map').hidden && !r.byId('map-stage').inert);
    }
    await selectWhileBlocked('border');
    await selectWhileBlocked('villa');
    const reads=failures;
    r.click('retry-map');
    await until(()=>failures>reads && !r.byId('retry-map').hidden);
    const failuresBeforeRetry=failures;
    const storedBeforeRetry=readStored();
    const errorBeforeRetry=r.byId('message-detail').textContent;
    blocked=false;
    r.click('retry-map');
    await until(()=>r.byId('map-message').hidden && r.engine.getState().mapId);
    const actual=r.engine.getState().mapId;
    return {fault,failedReads:failuresBeforeRetry,errorBeforeRetry,requested:'villa',loaded:actual,
      bytesUnchangedWhileBlocked:storedBeforeRetry===savedText,
      previousBankViewUnchanged:JSON.stringify(JSON.parse(readStored()).views.bank)===JSON.stringify(saved.views.bank),
      storedSelection:JSON.parse(readStored()).currentMap,errors:r.errors};
  } finally { await r.close(); }
}

(async()=>{
  const retryFailures=[];
  for (const key of ['r6calls.mobile.v1','r6calls.mobile.backupRecovery.v1']) {
    retryFailures.push(await retryRequestedMapAfterReadFailure(key));
  }
  for (const row of retryFailures) {
    assert.ok(row.bytesUnchangedWhileBlocked, 'failed storage reads wrote existing tactical preferences');
    assert.ok(row.failedReads>=4);
    assert.equal(row.loaded,row.requested,row.fault+' lost the requested map');
    assert.equal(row.storedSelection,row.requested);
    assert.ok(row.previousBankViewUnchanged);
    assert.deepEqual(row.errors,[]);
  }
  const cases=[
    'Retry keeps the last chosen map through repeated failures to read saved views and red points.',
    'Retry keeps the last chosen map through repeated failures to read the tactical backup recovery journal.'
  ], s=server(), pref={version:1,currentMap:'bank',views:{bank:{mapId:'bank',leftFloor:7,rightFloor:1,split:true,
    x:10,y:-20,scale:1.45,angle:13,coordinateSpace:s.previous.descriptor.viewBox,markers:[{id:'kept',x:360,y:210}]}}};
  let release; s.statusGate=new Promise(resolve=>{release=resolve;});
  function blockedExportEntries(r) {
    r.byId('export-open').click();
    assert.equal(r.byId('export-dialog').hidden,true);
    r.byId('annotation-export').click();
    assert.equal(r.byId('export-dialog').hidden,true);
    r.click('help-open');
    r.click('task-guide-open'); r.click('task-guide-next'); r.click('task-guide-next'); r.click('task-guide-go');
    assert.equal(r.byId('export-dialog').hidden,true);
    r.click('help-close');
  }
  let r=await fixture({storage:{'r6calls.mobile.v1':JSON.stringify(pref)},configureHost(w){w.fetch=s.fetch;}});
  try {
    assert.equal(r.engine.getState().mapId,'bank'); assert(!r.engine.getState().availableFloors.includes(7));
    assert.equal(JSON.parse(r.win.localStorage.getItem('r6calls.mobile.v1')).views.bank.leftFloor,7);
    blockedExportEntries(r);
    cases.push('All three export entries reject the temporary bundled preview while the older installed source is being discovered.');
    release();const service=r.win.MobileMapUpdates;
    await until(()=>r.engine.getState().leftFloor===7 && r.byId('map-message').hidden);
    const loaded=r.engine.getState();
    assert.equal(loaded.scale,1.45); assert.deepEqual(clone(loaded.markers),pref.views.bank.markers);
    cases.push('An upgraded v46 preference with no version index displays the bundled preview during a delayed local status, then restores the native selected previous source including its exclusive floor 7, camera and marker.');
    assert.deepEqual(clone(await service.ensureVersionCatalog()),['gone']);
    await service.ensureVersionCatalog(['bank','house']);
    await assert.rejects(service.ensureVersionCatalog(['gone']),/gone/);
    cases.push('A missing remote-only version record is isolated from startup, best-effort enumeration, a known good map and a bundled-only map; explicitly saving that unreadable map is refused.');
    await service.check();
    assert(!r.win.MobileMapData.maps.find(m=>m.id==='bank').detailLayerIds);
    assert.equal(r.byId('floor-chips').textContent.includes('北侧平台'),false);
    cases.push('Refreshing latest definitions on a pinned previous version leaves both the catalog and the open floor picker on their historical labels.');
    r.click('layers-button'); r.click('export-open');
    assert.equal(r.byId('export-dialog').hidden,false);
    let releaseVersion;
    s.versionGate=new Promise(resolve=>{releaseVersion=resolve;});
    r.click('global-settings-open'); r.click('map-version-switch');
    await until(()=>r.byId('map-version-status').textContent.includes('正在读取底图'));
    r.click('global-settings-close');
    r.click('export-close');
    assert.equal(r.byId('map-stage').inert,true);
    blockedExportEntries(r);
    assert.equal(r.byId('map-stage').inert,true);
    releaseVersion(); s.versionGate=null;
    cases.push('All three export entries reject a switching base version and closing the export dialog leaves the version switch input lock in place.');
    await until(()=>r.byId('map-version-status').textContent.includes('正在使用最新底图') && !r.byId('map-version-switch').disabled);
    assert(r.byId('floor-chips').textContent.includes('北侧平台'));assert(r.engine._layerIds.has('duct'));
    cases.push('Switching from historical to latest displays the new native floor label and uses the correct tactical layer IDs.');
  }finally{await r.close();}
  const s2=server();s2.selected='latest';
  r=await fixture({configureHost(w){w.fetch=s2.fetch;},storage:{'r6calls.mobile.updates.v1':JSON.stringify({versionMapIds:['bank']})}});
  try {
    let meta=r.win.MobileMapData.maps.find(m=>m.id==='bank');assert(!meta.detailLayerIds);
    const seq=r.engine.getState().sourceGeneration; await r.win.MobileMapUpdates.check();
    meta=r.win.MobileMapData.maps.find(m=>m.id==='bank');
    assert.equal(meta.floors.find(f=>f.id===1).label,'北侧平台');assert.deepEqual(clone(meta.detailLayerIds),['duct']);
    assert(r.byId('floor-chips').textContent.includes('北侧平台'));assert(r.engine._layerIds.has('duct'));
    assert.equal(r.engine.getState().sourceGeneration,seq);
    cases.push('A same-revision definition check updates selected latest metadata, active floor controls and live layer semantics without reloading the map.');
    fs.writeFileSync(path.join(__dirname,'mobile-map-version-recovery-regression.json'),JSON.stringify({pass:true,cases,retryFailures,scope:'Production page and SVG engine in JSDOM, simulated local native catalog and IDB.'},null,2));console.log(cases.length+' version recovery cases passed');
  }finally{await r.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
