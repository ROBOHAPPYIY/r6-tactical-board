'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { IDBFactory } = require('fake-indexeddb');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const KEY = 'r6calls.mobile.v1';
const copy = value => JSON.parse(JSON.stringify(value));
async function until(check) {
  for (let i=0;i<600;i++) { if (check()) return; await new Promise(resolve=>setTimeout(resolve,10)); }
  assert.fail('Timed out waiting for plans to settle');
}
async function start(database, storage, configureFileBridge) {
  let service, journalValue = null, failClear = false;
  const r = await fixture({storage,configureHost(win) {
    win.indexedDB = database;
    if (configureFileBridge) configureFileBridge(win);
    let api;
    Object.defineProperty(win,'MobileTacticalBackup',{configurable:true,get:()=>api,set(value){
      api=value; const create=value.create;
      value.create=options=>(service=create({...options,journal:{
        get:async()=>copy(journalValue),
        put:async next=>{journalValue=copy(next);},
        clear:async()=>{if(failClear){failClear=false;throw Error('injected commit fault');}journalValue=null;}
      }}));
    }});
  }});
  return { ...r, service, failNextClear:()=>{failClear=true;}, journal:()=>journalValue };
}
function fileBridge(win, file) {
  let chunks = [], incoming, shared = false;
  const ok = values => JSON.stringify({ok:true,...values});
  win.NativeTacticalBackup = {
    beginSave(filename) { file.filename = filename; chunks = []; shared = false;return ok({session:'save'}); },
    append(id,index,chunk) { assert.equal(id,'save'); assert.equal(index,chunks.length); chunks.push(Buffer.from(chunk,'base64')); return ok({}); },
    commit() { file.saved = JSON.parse(Buffer.concat(chunks).toString()); return ok({}); },
    commitShare() { shared = true; file.shared = JSON.parse(Buffer.concat(chunks).toString()); return ok({}); },
    beginOpen() { incoming = Buffer.from(JSON.stringify(file.incoming),'utf8'); return ok({session:'open'}); },
    hasExternalPlan() { return !!file.external; },
    beginExternalPlan() {
      incoming = Buffer.from(JSON.stringify(file.external),'utf8'); file.external = null; return ok({session:'open'});
    },
    status(id) { return id === 'save' ? ok({session:id,state:shared?'shared':'saved'}) : ok({session:id,state:'ready',bytes:incoming.length}); },
    read(id,offset,size) { assert.equal(id,'open');return ok({offset,data:incoming.subarray(offset,offset+size).toString('base64')}); },
    cancel(id) { return ok({session:id,state:id === 'save' ? 'saved' : 'cancelled'}); }
  };
}
const storage = r => Object.fromEntries(Object.keys(r.win.localStorage).map(k=>[k,r.win.localStorage.getItem(k)]));
async function redraw(r) {
  await until(()=>!r.byId('plan-dialog').hasAttribute('aria-busy')&&r.engine.getState().annotations.ready&&r.engine.getState().drawing.ready);
}
function open(r) { r.click('plan-open'); assert(!r.byId('plan-dialog').hidden); }
function planMore(r,id=r.engine.getTacticalPlanId()) {
  const entry=r.doc.querySelector('[data-plan-more="'+(id||'default')+'"]');
  assert(entry,'plan menu button exists');
  if(entry.getAttribute('aria-expanded')!=='true') entry.click();
  assert(!r.byId('plan-row-actions').hidden);
  return entry;
}
function planAction(r,action,id=r.engine.getTacticalPlanId()){
  planMore(r,id);r.click('plan-'+action);
}
function form(r,site,name) {
  r.byId('plan-site').value=site; r.byId('plan-name').value=name;
  r.byId('plan-form').dispatchEvent(new r.win.Event('submit',{bubbles:true,cancelable:true}));
}
async function newPlan(r,site,name) {
  r.click('plan-new'); form(r,site,name); await redraw(r);
  assert(r.byId('plan-form').hidden,r.byId('plan-status').textContent);
  const active=r.engine.getTacticalPlanId(); assert.match(active,/^[a-f0-9]{32}$/);
  return active;
}
async function choose(r,id){
  if(r.byId('plan-dialog').hidden)open(r);
  r.doc.querySelector('[data-plan-id="'+(id||'default')+'"]').click();
  await redraw(r);
  assert.equal(r.engine.getTacticalPlanId(),id,r.byId('plan-status').textContent);
  if(!r.byId('plan-dialog').hidden)r.click('plan-close');
}
async function paint(r, offset) {
  const {engine}=r, floor=engine.getState().leftFloor;
  await redraw(r);
  engine.setDrawingMode('pen');
  r.stroke(0,[[offset,.5],[offset+.045,.55]]);
  engine.setDrawingMode('off');
  engine.chooseAnnotation('equipment-attack-drone');
  r.stroke(0,[[offset,.58]]);
  engine.setAnnotationMode(false);
  engine.toggleMarkerAt(...r.screen(0,offset,.68),r.byId('map-left'));
  await engine.flushDrawings();await engine.flushAnnotations();
  r.win.mobileApp.saveState();
  return {floor,...await records(r)};
}
async function records(r) {
  const floor=r.engine.getState().leftFloor;
  return copy({ink:(await r.engine.getDrawingFloorSnapshot(floor)).strokes,icons:(await r.engine.getAnnotationFloorSnapshot(floor)).records,markers:r.engine.getState().markers});
}
(async()=>{
  const cases=[], db=new IDBFactory();let r=await start(db), output,idA,idB,legacy;
  try {
    const original=await paint(r,.22);
    legacy=copy(await r.service.exportData(['bank']));assert.equal(legacy.version,1);
    open(r); idA=await newPlan(r,'2F 办公室','防守');
    assert.deepEqual(await records(r),{ink:[],icons:[],markers:[]});
    r.click('plan-close');
    const first=await paint(r,.44);
    open(r); idB=await newPlan(r,'2F 办公室','进攻');
    assert.deepEqual(await records(r),{ink:[],icons:[],markers:[]});
    r.click('plan-close');
    const second=await paint(r,.66);
    assert.equal(second.ink.length,1);assert.equal(second.icons.length,1);assert.equal(second.markers.length,1);
    await choose(r,null); assert.deepEqual(await records(r),{ink:original.ink,icons:original.icons,markers:original.markers});
    await choose(r,idA); assert.deepEqual(await records(r),{ink:first.ink,icons:first.icons,markers:first.markers});
    await choose(r,idB); assert.deepEqual(await records(r),{ink:second.ink,icons:second.icons,markers:second.markers});
    cases.push('Default keeps preexisting strokes, icons and red markers; two plans at one site start empty and stay isolated.');

    open(r);planAction(r,'rename');form(r,'2F 办公室','进攻改名');
    assert.equal(r.engine.getTacticalPlanId(),idB);
    assert(r.doc.querySelector('[data-plan-id="'+idB+'"]').textContent.includes('进攻改名'));
    r.click('plan-close');
    output=copy(await r.service.exportData(['bank']));
    assert.equal(output.version,2);
    assert.deepEqual(output.maps.map(row=>row.planId||null),[null,idA,idB]);
    assert.equal(output.maps[2].planName,'进攻改名');
    assert.equal(output.maps[1].planSite,'2F 办公室');
    assert.equal(output.maps[0].drawings.floors.find(row=>row.floor===original.floor).document.strokes[0].id,original.ink[0].id);
    assert.equal(output.maps[1].annotations.floors.find(row=>row.floor===first.floor).document.records[0].id,first.icons[0].id);
    const saved=storage(r);
    await r.close();r=await start(db,saved);
    assert.equal(r.engine.getTacticalPlanId(),idB);
    assert.deepEqual(await records(r),{ink:second.ink,icons:second.icons,markers:second.markers});
    cases.push('Renaming retains the ID and exported data; opening the app with the same local database resumes the selected plan.');

    open(r);r.click('plan-new');
    const originalSet=r.win.Storage.prototype.setItem;
    r.win.Storage.prototype.setItem=function(key,value){
      if(key===KEY&&JSON.parse(value).tacticalPlans?.bank.items.length===3) throw Error('injected storage failure');
      return originalSet.call(this,key,value);
    };
    form(r,'B1 金库','保存失败');await redraw(r);
    assert.match(r.byId('plan-status').textContent,/injected storage failure/);
    assert.equal(r.engine.getTacticalPlanId(),idB);
    r.win.Storage.prototype.setItem=originalSet;r.click('plan-close');
    assert.equal(JSON.parse(r.win.localStorage.getItem(KEY)).tacticalPlans.bank.items.length,2);
    cases.push('A failing plan-index write leaves the current data and persistent selection unchanged.');
  } finally { await r.close(); }

  r=await start(new IDBFactory());
  try {
    const preview=await r.service.planImport(output,'merge');assert.equal(preview.summary.maps,1);assert.equal(preview.summary.plans,2);
    r.failNextClear();
    await assert.rejects(r.service.importData(output,'merge',preview.token),/原资料已还原/);
    assert.equal(r.journal(),null);
    assert.equal(JSON.parse(r.win.localStorage.getItem(KEY)).tacticalPlans,undefined);
    assert.deepEqual(await records(r),{ink:[],icons:[],markers:[]});
    cases.push('A commit failure rolls back default and named scopes plus plan metadata, leaving a new installation empty.');

    const after=await r.service.planImport(output,'merge');
    await r.service.importData(output,'merge',after.token);
    const currentFloor=r.engine.getState().leftFloor;
    await choose(r,idA);
    assert.equal((await records(r)).icons.length,1);
    const first=await records(r);
    await choose(r,idB);
    const second=await records(r);
    assert.notDeepEqual(first,second);
    await r.service.importData(legacy,'replace');
    await choose(r,idA);assert.deepEqual(await records(r),first);
    await choose(r,idB);assert.deepEqual(await records(r),second);
    const cloned=copy(output);cloned.maps.push(copy(cloned.maps[1]));
    assert.throws(()=>r.service.previewImport(cloned),/重复/);
    const roundtrip=copy(await r.service.exportData(['bank']));
    assert.deepEqual(roundtrip.maps.map(x=>x.planId||null),[null,idA,idB]);
    assert.equal(roundtrip.maps[1].drawings.floors.find(x=>x.floor===currentFloor).document.strokes.length,1);
    cases.push('Restoring a v2 backup into a fresh app recreates each distinct plan; a subsequent v1 overwrite affects only the default plan and duplicate IDs are rejected.');
    assert.equal(r.errors.length,0,r.errors.join(';'));
  } finally { await r.close(); }

  const actionsDb=new IDBFactory();
  r=await start(actionsDb);
  try {
    const defaultBank=await paint(r,.22);
    open(r);
    planMore(r);assert(r.byId('plan-delete').disabled);
    await assert.rejects(r.service.deletePlan('bank',null),/默认方案不能删除/);
    planAction(r,'copy'); assert.match(r.byId('plan-name').value,/默认方案.*副本/);
    form(r,'2F 办公室','默认副本'); await redraw(r);
    const sourceId=r.engine.getTacticalPlanId();
    assert(sourceId);r.click('plan-close');
    assert.deepEqual(await records(r),{ink:defaultBank.ink,icons:defaultBank.icons,markers:defaultBank.markers});
    cases.push('The default plan can be copied with contents and is protected against deletion in the UI and storage service.');

    const nextFloor=defaultBank.floor===1?2:1;
    r.engine.setFloors(nextFloor,defaultBank.floor);
    await redraw(r);
    await paint(r,.43);
    r.engine.setFloors(defaultBank.floor,nextFloor);
    await redraw(r);
    const source=await records(r);
    open(r);planAction(r,'copy');
    assert.equal(r.byId('plan-site').value,'2F 办公室');
    form(r,'2F 办公室','副本');await redraw(r);
    const replicaId=r.engine.getTacticalPlanId();
    assert(replicaId&&replicaId!==sourceId);r.click('plan-close');
    assert.deepEqual(await records(r),source);
    const initial=await r.service.exportData(['bank']);
    const originalRow=initial.maps.find(m=>m.planId===sourceId), replicaRow=initial.maps.find(m=>m.planId===replicaId);
    for(const type of ['drawings','annotations','markers'])assert.deepEqual(replicaRow[type],originalRow[type]);
    assert.equal(replicaRow.drawings.floors.find(row=>row.floor===nextFloor).document.strokes.length,1);
    const edited=await paint(r,.69);
    assert.equal(edited.ink.length,source.ink.length+1);assert.equal(edited.icons.length,source.icons.length+1);
    assert.equal(edited.markers.length,source.markers.length+1);
    await choose(r,sourceId);assert.deepEqual(await records(r),source);
    await choose(r,replicaId);
    const changed={ink:edited.ink,icons:edited.icons,markers:edited.markers};
    assert.deepEqual(await records(r),changed);
    cases.push('The copy includes each floor, icons, palette and red markers, and editing the copy keeps the source unchanged.');

    open(r);planAction(r,'delete');
    assert.match(r.byId('plan-delete-message').textContent,/副本/);
    assert.equal(r.doc.activeElement.id,'plan-delete-cancel');
    r.click('plan-delete-cancel');assert(r.byId('plan-delete-review').hidden);
    planAction(r,'delete');assert(r.win.mobileApp.handleBack());assert(r.byId('plan-delete-review').hidden);
    assert.equal(r.engine.getTacticalPlanId(),replicaId);assert.deepEqual(await records(r),changed);
    assert(!r.byId('plan-dialog').hidden);
    cases.push('Cancel and system Back both dismiss the confirmation while preserving the active copy and its contents.');

    const savedBackup=await r.service.exportData(['bank']);
    planAction(r,'delete');r.click('plan-delete-confirm');await redraw(r);
    assert.equal(r.engine.getTacticalPlanId(),null,r.byId('plan-status').textContent);
    planMore(r);assert(r.byId('plan-delete').disabled);assert(!r.doc.querySelector('[data-plan-id="'+replicaId+'"]'));
    assert.equal((await r.engine.getStoredTacticalFloors('bank',replicaId)).length,0);
    r.click('plan-close');
    assert(!(await r.service.exportData(['bank'])).maps.some(m=>m.planId===replicaId));
    const saved=storage(r);await r.close();r=await start(actionsDb,saved);
    assert.equal(r.engine.getTacticalPlanId(),null);
    open(r);assert(!r.doc.querySelector('[data-plan-id="'+replicaId+'"]'));r.click('plan-close');
    await choose(r,sourceId);assert.deepEqual(await records(r),source);
    const preview=await r.service.planImport(savedBackup,'replace');
    await r.service.importData(savedBackup,'replace',preview.token);
    await choose(r,replicaId);assert.deepEqual(await records(r),changed);
    await choose(r,null);assert.deepEqual(await records(r),{ink:defaultBank.ink,icons:defaultBank.icons,markers:defaultBank.markers});
    cases.push('Confirmed deletion clears only the named storage scope, falls back to the default after reboot, and a pre-deletion backup recovers the copy.');

    await choose(r,replicaId);
    open(r);planAction(r,'delete');r.failNextClear();r.click('plan-delete-confirm');await redraw(r);
    assert.match(r.byId('plan-status').textContent,/删除未完成，原资料已还原/);
    assert.equal(r.engine.getTacticalPlanId(),replicaId);assert.deepEqual(await records(r),changed);assert.equal(r.journal(),null);
    r.click('plan-delete-cancel');planAction(r,'copy');r.failNextClear();form(r,'2F 办公室','回退副本');await redraw(r);
    assert.match(r.byId('plan-status').textContent,/复制未完成，原资料已还原/);
    assert.equal(r.engine.getTacticalPlanId(),replicaId);assert.equal(r.journal(),null);
    assert(!(await r.service.exportData(['bank'])).maps.some(m=>m.planName==='回退副本'));
    cases.push('A storage commit fault during deletion or copy rolls back both tactical data and the plan list.');
    assert.equal(r.errors.length,0,r.errors.join(';'));
  } finally { await r.close(); }

  const sharedDb=new IDBFactory(), file={};
  r=await start(sharedDb,undefined,win=>fileBridge(win,file));
  try {
    const original=await paint(r,.3);
    open(r);
    const sourceId=await newPlan(r,'B1 金库','封锁路线');r.click('plan-close');
    const source=await paint(r,.55);
    open(r);planAction(r,'export');
    await until(()=>r.byId('plan-status').textContent.includes('方案已导出'));
    await redraw(r);
    assert.match(file.filename,/^R6-Plan-bank-\d{14}\.r6plan\.json$/);
    const shared=file.saved;
    assert.equal(shared.format,'r6calls-plan');
    assert.deepEqual(Object.keys(shared).sort(),['format','map','name','site','version']);
    assert.equal(shared.name,'封锁路线');
    for (const key of ['planId','planName','planSite','callouts']) assert(!(key in shared.map));
    for (const kind of ['drawings','annotations']) assert.equal(shared.map[kind].floors.length,shared.map.floors.length);
    assert.deepEqual(shared.map.markers,source.markers);
    assert.deepEqual(shared.map.drawings.floors.find(x=>x.floor===source.floor).document.strokes,source.ink);
    assert.deepEqual(shared.map.annotations.floors.find(x=>x.floor===source.floor).document.records,source.icons);
    assert.equal(r.win.localStorage.getItem('r6calls.mobile.backupHistory.v1'),null);
    cases.push('The standalone file contains only the selected plan’s editable content, with no local scheme ID or custom callout dictionary.');

    file.incoming=shared;r.click('plan-import');
    await until(()=>r.byId('plan-status').textContent.includes('已有同名'));
    await redraw(r);
    assert.match(r.byId('plan-file-summary').textContent,/银行.*1 笔.*1 个图标.*1 个红点/);
    form(r,'另一个点位','封锁路线');await redraw(r);
    assert.match(r.byId('plan-status').textContent,/请改名/);
    assert.equal(r.engine.getTacticalPlanId(),sourceId);
    assert.equal(JSON.parse(r.win.localStorage.getItem(KEY)).tacticalPlans.bank.items.length,1);
    assert(r.win.mobileApp.handleBack());assert(r.byId('plan-form').hidden);
    assert(r.byId('plan-dialog').hidden);
    open(r);r.click('plan-import');await until(()=>!r.byId('plan-form').hidden);
    await redraw(r);
    r.failNextClear();form(r,'B1 金库','导入副本');await redraw(r);
    assert.match(r.byId('plan-status').textContent,/导入未完成，原资料已还原/);
    assert.equal(r.engine.getTacticalPlanId(),sourceId);
    assert.equal(JSON.parse(r.win.localStorage.getItem(KEY)).tacticalPlans.bank.items.length,1);
    assert.equal(r.journal(),null);
    form(r,'B1 金库','导入副本');await redraw(r);
    const importedId=r.engine.getTacticalPlanId();
    assert(importedId&&importedId!==sourceId,r.byId('plan-status').textContent);
    const expected={ink:source.ink,icons:source.icons,markers:source.markers};
    assert.deepEqual(await records(r),expected);
    r.click('plan-close');
    const edited=await paint(r,.72);
    await choose(r,sourceId);assert.deepEqual(await records(r),expected);
    await choose(r,null);assert.deepEqual(await records(r),{ink:original.ink,icons:original.icons,markers:original.markers});
    await choose(r,importedId);
    const saved=storage(r);await r.close();r=await start(sharedDb,saved,win=>fileBridge(win,file));
    assert.equal(r.engine.getTacticalPlanId(),importedId);
    assert.deepEqual(await records(r),{ink:edited.ink,icons:edited.icons,markers:edited.markers});
    cases.push('Same-name imports require renaming even at another site; cancellation and commit failure preserve the original, and the new scope remains independent after restart.');

    const invalid=copy(shared);invalid.map.callouts={calls:[],spawns:[]};
    await assert.rejects(r.service.readSharedPlan(invalid),/单独导出/);
    await assert.rejects(r.service.readSharedPlan(await r.service.exportData(['bank'])),/单独导出/);
    assert.throws(()=>r.service.previewImport(shared),/备份文件/);
    invalid.map.id='uninstalled';
    delete invalid.map.callouts;
    await assert.rejects(r.service.readSharedPlan(invalid),/先下载/);
    const unknownIcon=copy(shared);
    unknownIcon.map.annotations.floors.find(x=>x.floor===source.floor).document.records[0].itemId='unknown-item';
    await assert.rejects(r.service.readSharedPlan(unknownIcon),/尚未安装/);
    const before=JSON.parse(r.win.localStorage.getItem(KEY)).tacticalPlans;
    assert.equal(before.bank.items.length,2);
    cases.push('Full backups, injected callouts, unavailable maps and unknown icons are rejected before a shared-plan write.');

    const history=copy(shared), historicalFloor=-10;
    history.map.floors.push(historicalFloor);
    for (const [kind,field] of [['drawings','strokes'],['annotations','records']])
      history.map[kind].floors.push({floor:historicalFloor,document:{version:2,[field]:copy(history.map[kind].floors.find(x=>x.floor===source.floor).document[field])}});
    const targetId='762bb34bb6104ea3a82bed9e92cff484';
    await r.service.importSharedPlan(history,{id:targetId,name:'旧楼层方案',site:'档案'},'villa');
    assert.equal(r.engine.getTacticalPlanId(),importedId);
    assert((await r.engine.getStoredTacticalFloors('bank',targetId)).includes(historicalFloor));
    const archive=await r.service.exportData(['bank']);
    assert(archive.maps.find(x=>x.planId===targetId).floors.includes(historicalFloor));
    await assert.rejects(r.service.importSharedPlan(shared,{id:targetId,name:'重复编号',site:'档案'},'bank'),/编号已存在/);
    cases.push('Importing for a map other than the current one leaves the active selection alone and preserves historical floor data under the new scope.');
    assert.equal(r.errors.length,0,r.errors.join(';'));
    open(r);planAction(r,'share');
    await until(()=>r.byId('plan-status').textContent.includes('已打开系统分享'));
    await redraw(r);
    assert.equal(file.shared.format,'r6calls-plan');
    assert.equal(file.shared.name,'导入副本');
    assert.deepEqual(file.shared.map.markers,edited.markers);
    assert.equal(r.win.localStorage.getItem('r6calls.mobile.backupHistory.v1'),null);
    r.click('plan-close');
    const beforeExternal=JSON.parse(r.win.localStorage.getItem(KEY)).tacticalPlans;
    r.click('global-settings-open');
    file.external=file.shared;
    r.win.mobileApp.receiveExternalPlan();
    assert(r.byId('plan-dialog').hidden);
    assert(file.external);
    r.click('global-settings-close');
    await until(()=>!r.byId('plan-form').hidden);
    await redraw(r);
    assert.match(r.byId('plan-status').textContent,/请改名/);
    assert.equal(file.external,null);
    assert(r.win.mobileApp.handleBack());assert(r.byId('plan-form').hidden);
    assert.deepEqual(JSON.parse(r.win.localStorage.getItem(KEY)).tacticalPlans,beforeExternal);
    file.external=file.shared;r.win.mobileApp.receiveExternalPlan();
    await until(()=>!r.byId('plan-form').hidden);await redraw(r);
    form(r,'B1 金库','系统收到的方案');await redraw(r);
    assert.match(r.byId('plan-status').textContent,/已导入为新方案/);
    assert.notEqual(r.engine.getTacticalPlanId(),importedId);
    assert.deepEqual(await records(r),{ink:edited.ink,icons:edited.icons,markers:edited.markers});
    const appRoot=fs.existsSync(path.join(__dirname,'../mobile-app/android'))?path.join(__dirname,'../mobile-app'):path.join(__dirname,'../..');
    const manifest=fs.readFileSync(path.join(appRoot,'android/AndroidManifest.xml'),'utf8');
    assert.match(manifest,/<activity android:name="\.MainActivity"[^>]*android:launchMode="singleTask"/);
    cases.push('System share exports the active scope, and external opens wait behind modals, preview, cancel safely, and save under a new ID only after confirmation.');

    r.click('plan-close');
    r.click('map-switch');
    await until(()=>!!r.doc.querySelector('.map-card[aria-label="庄园，打开地图"]'));
    r.doc.querySelector('.map-card[aria-label="庄园，打开地图"]').click();
    await until(()=>r.engine.getState().mapId==='villa'&&r.byId('map-message').hidden);
    open(r);const villaPlan=await newPlan(r,'2F','本机庄园方案');r.click('plan-close');
    const villa=await paint(r,.34);await r.settle();
    const liveBefore=r.byId('map-left').querySelector('.mobile-map-svg');
    const viewBefore=copy(r.engine.getSavedView()), savedBefore=r.win.localStorage.getItem(KEY);
    const importedMap=copy(history);
    const box=importedMap.map.coordinateSpace;
    importedMap.map.coordinateSpace=[box[0]+100,box[1]-25,box[2]*2,box[3]*2];
    importedMap.map.markers=importedMap.map.markers.map(m=>({...m,x:box[0]+100+(m.x-box[0])*2,y:box[1]-25+(m.y-box[1])*2}));
    const secondFloor=importedMap.map.floors.find(x=>x!==source.floor&&x!==historicalFloor);
    const secondInk={...copy(source.ink[0]),id:'preview-floor-ink',color:'#48d78b',points:[[.25,.3],[.5,.4]]};
    const secondIcon={...copy(source.icons[0]),id:'preview-floor-icon',x:.4,y:.55};
    importedMap.map.drawings.floors.find(x=>x.floor===secondFloor).document.strokes=[secondInk];
    importedMap.map.annotations.floors.find(x=>x.floor===secondFloor).document.records=[secondIcon];
    file.external=importedMap;r.win.mobileApp.receiveExternalPlan();
    const floorPicker=r.byId('plan-preview-floor'), figure=r.byId('plan-preview-figure'), camera=r.byId('plan-preview-camera');
    function pose() {
      return (camera.style.transform.match(/translate3d\(([^p]+)px,([^p]+)px,0\) scale\(([^)]+)\)/)||[]).slice(1).map(Number);
    }
    const touch=(type,id,x,y)=>r.fire(figure,type,id,[x,y]);
    const mainFloor=floor=>figure.querySelector('[id="plan-preview-Floor '+floor+'"]');
    function setFloor(floor) { floorPicker.value=String(floor); floorPicker.dispatchEvent(new r.win.Event('change',{bubbles:true})); }
    await until(()=>!r.byId('plan-map-preview').hidden);
    setFloor(source.floor);
    await until(()=>mainFloor(source.floor));
    assert(!mainFloor(secondFloor));
    assert(figure.querySelector('[data-stroke-id="'+source.ink[0].id+'"]'));
    assert(figure.querySelector('[data-annotation-id="'+source.icons[0].id+'"]'));
    const previewPoints=()=>[...figure.querySelectorAll('[data-export-layer="markers"] circle')].map(node=>[Number(node.getAttribute('cx')),Number(node.getAttribute('cy'))]);
    assert.deepEqual(previewPoints(),source.markers.map(m=>[m.x,m.y]));
    assert.equal(r.byId('plan-map').textContent,'银行');
    assert.match(r.byId('plan-file-summary').textContent,/相对坐标/);
    assert(r.byId('map-stage').inert);
    assert.deepEqual(pose(),[0,0,1]);
    touch('pointerdown',61,220,160);touch('pointermove',61,252,175);touch('pointerup',61,252,175);
    assert.deepEqual(pose(),[32,15,1]);
    touch('pointerdown',62,330,160);touch('pointerdown',63,430,160);
    touch('pointermove',62,300,155);touch('pointermove',63,470,175);
    const zoomed=pose();
    const [zoomX,zoomY,z]=zoomed;
    assert(z>1.6&&z<1.8);
    const rect=figure.getBoundingClientRect();
    const from=[380-rect.width/2,160-rect.height/2], to=[385-rect.width/2,165-rect.height/2];
    assert(Math.abs((to[0]-zoomX)/z-(from[0]-32))<1e-7);
    assert(Math.abs((to[1]-zoomY)/z-(from[1]-15))<1e-7);
    assert(!/rotate/.test(camera.style.transform));
    touch('pointerup',63,470,175);
    touch('pointermove',62,321,169);touch('pointerup',62,321,169);
    const retained=pose();
    assert(Math.abs(retained[0]-zoomX-21)<1e-7&&Math.abs(retained[1]-zoomY-14)<1e-7&&retained[2]===z);
    setFloor(secondFloor);
    assert.deepEqual(pose(),retained);
    assert(mainFloor(secondFloor)&&!mainFloor(source.floor));
    assert.equal(figure.querySelector('[data-stroke-id="preview-floor-ink"]').getAttribute('stroke'),secondInk.color);
    assert(figure.querySelector('[data-annotation-id="preview-floor-icon"]'));
    assert(!figure.querySelector('[data-stroke-id="'+source.ink[0].id+'"]'));
    assert.deepEqual(previewPoints(),source.markers.map(m=>[m.x,m.y]));
    cases.push('A preview inside the dialog pans with one finger, zooms around a moving two-finger midpoint without rotation, and continues with one finger or switches floors at the existing pose.');
    touch('pointerdown',64,220,160);touch('pointermove',64,257,189);
    r.click('plan-preview-fit');
    assert.deepEqual(pose(),[0,0,1]);
    touch('pointermove',64,279,201);touch('pointerup',64,279,201);
    assert.deepEqual(pose(),[0,0,1]);
    touch('pointerdown',65,150,145);touch('pointermove',65,210,181);touch('pointerup',65,210,181);
    assert.deepEqual(pose(),[60,36,1]);
    setFloor(historicalFloor);
    assert(!figure.querySelector('[id^="plan-preview-Floor "]'));
    assert.match(r.byId('plan-preview-status').textContent,/无可用底图/);
    assert(figure.querySelector('[data-annotation-id="'+source.icons[0].id+'"]'));
    assert.equal(r.engine.getTacticalPlanId(),villaPlan);
    assert.equal(r.byId('map-left').querySelector('.mobile-map-svg'),liveBefore);
    assert.deepEqual(copy(r.engine.getSavedView()),viewBefore);
    assert(r.win.mobileApp.saveState());assert.equal(r.win.localStorage.getItem(KEY),savedBefore);
    r.click('plan-cancel');
    assert(r.byId('plan-dialog').hidden);assert(!camera.childElementCount);
    assert.equal(camera.style.transform,'');
    assert(!r.byId('map-stage').inert);
    assert.deepEqual(await records(r),{ink:villa.ink,icons:villa.icons,markers:villa.markers});
    assert.deepEqual(copy(r.engine.getSavedView()),viewBefore);
    assert.equal(r.win.localStorage.getItem(KEY),savedBefore);
    cases.push('A different map previews independent floor SVGs, floor-specific ink and icons, common red-point coordinates and an overlay-only historical floor; Cancel restores the original view and data without a preference write.');

    let releaseSource;
    const loader=r.engine.preparePlanPreview;
    r.engine.preparePlanPreview=()=>new Promise(resolve=>{releaseSource=resolve;});
    file.external=shared;r.win.mobileApp.receiveExternalPlan();
    await until(()=>releaseSource);
    assert.deepEqual(pose(),[0,0,1]);
    cases.push('Fit interrupts an active drag and resets the preview only; Cancel discards the camera and the next preview starts fitted.');
    assert.match(r.byId('plan-preview-status').textContent,/正在读取底图/);
    assert(r.win.mobileApp.handleBack());
    releaseSource(await loader.call(r.engine,{id:'bank',minFloorNumber:0}));
    await r.settle();
    assert(r.byId('plan-dialog').hidden);assert(!camera.childElementCount);
    assert.equal(r.win.localStorage.getItem(KEY),savedBefore);
    assert.deepEqual(copy(r.engine.getSavedView()),viewBefore);
    cases.push('A delayed detached map source cannot repopulate a closed preview or change the selected map, plan or saved state.');
    assert.equal(r.errors.length,0,r.errors.join(';'));
    r.click('plan-open');assert(!r.byId('plan-dialog').hidden);
    assert.deepEqual([...r.byId('plan-actions').querySelectorAll('button')].map(n=>n.id),['plan-new','plan-import']);
    const row=planMore(r,null);
    assert.equal(r.byId('plan-row-actions').parentNode,row.parentNode);
    assert(r.win.mobileApp.handleBack());assert(!r.byId('plan-dialog').hidden);
    assert(r.byId('plan-row-actions').hidden);assert.equal(r.doc.activeElement,row);
    planAction(r,'export',null);await redraw(r);
    assert.equal(file.saved.name,'默认方案');assert.equal(r.engine.getTacticalPlanId(),villaPlan);
    const inactive=await newPlan(r,'1F','待管理');
    r.click('plan-close');await paint(r,.61);await choose(r,villaPlan);
    open(r);planAction(r,'rename',inactive);
    form(r,'1F','已经改名');await redraw(r);
    assert.equal(r.engine.getTacticalPlanId(),villaPlan);
    assert.match(r.doc.querySelector('[data-plan-id="'+inactive+'"]').textContent,/已经改名/);
    planAction(r,'delete',inactive);r.click('plan-delete-confirm');await redraw(r);
    assert.equal(r.engine.getTacticalPlanId(),villaPlan);
    assert(!r.doc.querySelector('[data-plan-id="'+inactive+'"]'));
    assert.deepEqual(await records(r),{ink:villa.ink,icons:villa.icons,markers:villa.markers});
    cases.push('A row menu takes one row as its action target, Back restores the opener, and exporting the default or renaming and deleting inactive plans preserves the active plan and its layers.');
    fs.writeFileSync(path.join(__dirname,'mobile-tactical-plans-regression.json'),JSON.stringify({pass:true,cases},null,2)+'\n');
  } finally { await r.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});

