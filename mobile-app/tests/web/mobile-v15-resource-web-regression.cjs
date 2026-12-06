const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const { create: createCatalog } = require('../mobile-app/web/catalog-updates.js');
const { create: createResources } = require('../mobile-app/web/resource-updates.js');
const { create: createMaps } = require('../mobile-app/web/map-updates.js');
const { runtime } = require('./mobile-drawing-full-dom-regression.cjs');
const cases = [], clone = x => JSON.parse(JSON.stringify(x));
const revision = '1'.repeat(64), nextRevision = '2'.repeat(64);
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const base = { version: 1, operators: [{ id: 'op-test', name: 'Test', side: 'attack', icon: png }], items: [{ id: 'operator-test', name: 'Test', side: 'attack', kind: 'operator', operatorId: 'op-test', icon: png }, { id:'equipment-test', name:'Test gear', side:'attack', kind:'equipment', icon:png }] };
function additions(catalog = base) {
  const value = clone(catalog);
  value.operators.push({ id:'op-future', name:'Future Operator', side:'defense', icon:png });
  value.items.push({ id:'operator-future', name:'Future Operator', side:'defense', kind:'operator', operatorId:'op-future', icon:png }, { id:'ability-future', name:'Future Skill', side:'defense', kind:'ability', operatorId:'op-future', subAbility:true, icon:png }, { id:'equipment-future', name:'Future Gear', side:'attack', kind:'equipment', icon:png });
  return value;
}
function environment(options = {}) {
  const calls = [], events = new Map(), settings = new Map(), emitted = [];
  const host = { MobileAnnotationCatalog:clone(base), atob:value=>Buffer.from(value,'base64').toString('binary'), setTimeout,clearTimeout,AbortController,
    localStorage:{getItem:k=>settings.get(k)||null,setItem:(k,v)=>settings.set(k,v)},
    MobileMapData: {maps:[{id:'bank',name:'Bank',nameZh:'银行',revision:1,minFloorNumber:0,maxFloorNumber:3}]},
    addEventListener(name, fn) { if(!events.has(name))events.set(name,[]);events.get(name).push(fn); },
    CustomEvent: function(name, options) { this.type=name;this.detail=options&&options.detail; },
    dispatchEvent(event) { emitted.push(event);(events.get(event.type)||[]).forEach(fn=>fn(event)); },
    fetch:async url=>{calls.push(url);let data=options.respond?await options.respond(url):url==='/api/catalog/status'?{ok:true,catalog:null,revision:null}:url==='/api/maps/status'?{ok:true,installed:[]}:url==='/api/maps/check'?{ok:true,maps:[{id:'bank',name:'Bank',revision:2,minFloorNumber:0,maxFloorNumber:3}]}:url==='/api/catalog/check'?{ok:true,revision,update:true,summary:{operatorsAdded:1,operatorsUpdated:0,itemsAdded:3,itemsUpdated:0},checkedAt:100}:url.startsWith('/api/catalog/install')?{ok:true,revision,catalog:additions()}:null;return {ok:true,json:async()=>data};}
  };
  return {host,calls,emitted,settings,service:createCatalog(host)};
}
async function run() {
  {
    const env=environment();await env.service.initialize();
    assert.deepEqual(env.calls,['/api/catalog/status']);assert.equal(env.host.MobileAnnotationCatalog.items.length,2);assert.equal(env.service.getState().supported,true);
    cases.push('initialization only reads the local device catalogue and keeps the bundled icons without checking or downloading online');
    await env.service.check();assert.equal(env.host.MobileAnnotationCatalog.items.length,2);assert.equal(env.service.getState().update,true);assert.equal(env.service.getState().summary.itemsAdded,3);assert.equal(env.calls.some(x=>x.includes('/install')),false);
    cases.push('check reports added operators/items and the expected revision without applying or downloading a catalogue');
    await env.service.installPending();assert.equal(env.host.MobileAnnotationCatalog.items.length,5);assert.equal(env.service.getState().revision,revision);assert.equal(env.service.getState().update,false);assert.equal(env.emitted.filter(x=>x.type==='r6-annotation-catalog-change').length,1);
    assert.equal(env.host.MobileAnnotationCatalog.items[0].id,'operator-test');
    cases.push('manual install publishes a complete validated catalogue, preserves old IDs and sends one refresh event');
  }
  for(const [label,mutate] of [
    ['unknown catalogue version',x=>x.version=2],
    ['duplicate operator ID',x=>x.operators.push(clone(x.operators[0]))],
    ['duplicate item ID',x=>x.items.push(clone(x.items[0]))],
    ['unknown item interaction type',x=>x.items[2].kind='robot-control'],
    ['missing owner relationship',x=>x.items[3].operatorId='op-missing'],
    ['operator side mismatch',x=>x.operators[1].side='attack'],
    ['external icon URL',x=>x.operators[1].icon='https://example.invalid/icon.png'],
    ['new SVG document',x=>x.operators[1].icon='data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>').toString('base64')],
    ['invalid PNG bytes',x=>x.operators[1].icon='data:image/png;base64,AAAA'],
    ['oversized PNG dimensions',x=>{const b=Buffer.from(png.slice(22),'base64');b.writeUInt32BE(2049,16);x.operators[1].icon='data:image/png;base64,'+b.toString('base64');}],
    ['removed old saved item',x=>x.items.splice(0,1)],
    ['changed old interaction kind',x=>{x.items[1].kind='ability';x.items[1].operatorId='op-test';}],
    ['overlong identifier',x=>x.operators[1].id='a'.repeat(101)],
    ['invalid subskill flag',x=>x.items[3].subAbility='yes']
  ]) {
    const env=environment(), value=additions();mutate(value);assert.throws(()=>env.service.validate(value));assert.equal(env.host.MobileAnnotationCatalog.items.length,2);cases.push('schema rejects '+label+' while preserving the currently usable catalogue');
  }
  {
    const env=environment({respond:async url=>url==='/api/catalog/status'?{ok:true,catalog:additions(),revision}:null});await env.service.initialize();assert.equal(env.host.MobileAnnotationCatalog.items.length,5);assert.equal(env.service.getState().revision,revision);assert.equal(env.calls.length,1);cases.push('a restart loads the locally installed complete catalogue before menu creation with no network check');
  }
  {
    const env=environment({respond:async()=>({ok:true,catalog:{version:9},revision})});await env.service.initialize();assert.equal(env.service.getState().ready,true);assert.equal(env.service.getState().supported,false);assert.deepEqual(env.host.MobileAnnotationCatalog,base);cases.push('an invalid local catalogue fails safely to the bundled icons and leaves retry available');
  }
  {
    const env=environment();let busy=true;env.host.MobileMapExport={isBusy:()=>busy};await env.service.check();await env.service.installPending();assert.equal(env.service.getState().deferred,true);assert.equal(env.host.MobileAnnotationCatalog.items.length,2);busy=false;env.host.dispatchEvent({type:'r6-map-export-idle'});assert.equal(env.host.MobileAnnotationCatalog.items.length,5);assert.equal(env.service.getState().deferred,false);cases.push('catalogue publication waits until export is idle so one image cannot mix old and new icon generations');
  }
  {
    const env=environment();let form=true;env.service.canApply=()=>!form;await env.service.check();await env.service.installPending();assert.equal(env.service.getState().deferred,true);assert.equal(env.host.MobileAnnotationCatalog.items.length,2);form=false;env.host.dispatchEvent({type:'r6-annotation-panel-idle'});assert.equal(env.host.MobileAnnotationCatalog.items.length,5);cases.push('property drafts defer publication until panel close without committing or destroying the draft');
  }
  {
    const env=environment({respond:async url=>url.endsWith('/status')?{ok:true,catalog:null,revision:null}:url.endsWith('/check')?{ok:true,revision,update:true,summary:{operatorsAdded:1,operatorsUpdated:0,itemsAdded:3,itemsUpdated:0}}:{ok:true,revision:nextRevision,catalog:additions()}});await env.service.check();await env.service.installPending();assert.equal(env.host.MobileAnnotationCatalog.items.length,2);assert.equal(env.service.getState().update,true);assert.match(env.service.getState().message,/版本不一致/);cases.push('an install response for an unchecked revision is rejected and the old catalogue remains usable');
  }
  {
    const env=environment(), service=createResources(env.host,createMaps(env.host),env.service);await service.initialize();service.setAutoCheck(true);assert.equal(JSON.parse(env.settings.get('r6calls.mobile.updates.v1')).autoCheck,true);assert.equal(env.calls.some(x=>x.endsWith('/check')),false);await service.check();assert.equal(service.getState().updates.length,2);assert.equal(service.getState().mapUpdates.length,1);assert.equal(service.getState().catalog.update,true);cases.push('one existing auto-check preference controls the unified flow and map/icon updates retain distinct list entries');
  }
  {
    const env=environment({respond:async url=>url==='/api/catalog/status'?{ok:true,catalog:null,revision:null}:url==='/api/catalog/check'?{ok:true,revision,update:true,summary:{operatorsAdded:1,operatorsUpdated:0,itemsAdded:3,itemsUpdated:0}}:url.startsWith('/api/catalog/install')?{ok:true,revision,catalog:additions()}:url==='/api/maps/status'?{ok:true,installed:[]}:url==='/api/maps/check'?{ok:true,maps:[{id:'bank',name:'Bank',revision:2,minFloorNumber:0,maxFloorNumber:3}]}:{ok:false,error:'simulated map download failure'}});
    const service=createResources(env.host,createMaps(env.host),env.service);await service.check();await service.installPending();assert.equal(env.host.MobileAnnotationCatalog.items.length,5);assert.equal(service.getState().mapUpdates.length,1);assert.equal(service.getState().catalog.update,false);assert.match(service.getState().message,/未成功/);cases.push('a failed map download does not block installing the validated icon catalogue and leaves the map retryable');
  }
  {
    const env=environment();await env.service.initialize();const first=env.service.check(),second=env.service.check();assert.equal(first,second);await first;assert.equal(env.calls.filter(x=>x==='/api/catalog/check').length,1);cases.push('concurrent update checks share one request and cannot race catalogue publication');
  }
  const env=await runtime();
  try {
    const {win,engine,byId,click,until}=env, initialCatalog=clone(win.MobileAnnotationCatalog), upgraded=additions(initialCatalog), originalCount=initialCatalog.items.length;
    assert.equal(byId('updates-title').textContent,'资料更新');
    win.fetch=async url=>({ok:true,json:async()=>url==='/api/catalog/status'?{ok:true,catalog:null,revision:null}:url==='/api/catalog/check'?{ok:true,revision,update:true,summary:{operatorsAdded:1,operatorsUpdated:0,itemsAdded:3,itemsUpdated:0},checkedAt:100}:url.startsWith('/api/catalog/install')?{ok:true,revision,catalog:upgraded}:url==='/api/maps/check'?{ok:true,maps:win.MobileMapData.maps.map(m=>({id:m.id,name:m.name,revision:m.revision,minFloorNumber:m.minFloorNumber,maxFloorNumber:m.maxFloorNumber}))}:{ok:true,installed:[]}});
    engine.setDrawingMode('pen');env.stroke('left',[[310,160],[350,175]]);engine.setDrawingMode('off');const stroke=byId('map-left').querySelector('.map-drawing-stroke').getAttribute('d');
    engine.setAnnotationMode(true);engine.chooseAnnotation('equipment-attack-breach-charge');env.stroke('left',[[310,180]]);const record=clone(engine.getState().annotations.selectedRecord), count=engine.getState().annotations.count;
    engine.setAnnotationMode(false);
    click('map-switch');click('update-open');click('update-check');await until(()=>!win.MobileResourceUpdates.getState().busy&&win.MobileResourceUpdates.getState().catalog.update);
    assert.match(byId('update-list').textContent,/新增干员 1/);assert.match(byId('update-list').textContent,/新增图标 3/);assert.equal(win.MobileAnnotationCatalog.items.length,originalCount);
    cases.push('shipped app presents unified resource statistics and check alone leaves the current icon library unchanged');
    click('update-install');await until(()=>!win.MobileResourceUpdates.getState().busy&&win.MobileAnnotationCatalog.items.length===originalCount+3);
    assert.equal(engine.getState().annotations.count,count);assert.equal(byId('map-left').querySelector('.map-drawing-stroke').getAttribute('d'),stroke);assert.equal(engine.getState().drawing.canUndo,true);
    assert.equal((await engine.getAnnotationFloorSnapshot(engine.getState().leftFloor)).records.find(x=>x.id===record.id).itemId,record.itemId);
    cases.push('live catalogue application preserves existing real-map ink, its undo history, saved icon records and coordinates');
    click('updates-close');click('close-picker');click('marker-button');
    const abilityTab=env.doc.querySelector('[data-category="ability"]');abilityTab.click();env.doc.querySelector('[data-side="defense"]').click();
    let card=env.doc.querySelector('.annotation-card[data-item-id="op-future"]');assert.ok(card);card.click();card=env.doc.querySelector('.annotation-card[data-item-id="ability-future"]');assert.ok(card);card.click();env.stroke('left',[[380,200]]);assert.equal(engine.getState().annotations.selectedRecord.itemId,'ability-future');assert.equal(engine.getState().annotations.selectedRecord.owner,'op-future');
    cases.push('new operator and subskill appear under the correct side and skill submenu without restarting and reuse normal placement/ownership');
    click('annotation-choose');env.doc.querySelector('[data-category="equipment"]').click();env.doc.querySelector('[data-side="attack"]').click();card=env.doc.querySelector('.annotation-card[data-item-id="equipment-future"]');assert.ok(card);assert.equal(card.querySelector('span').textContent,'Future Gear');
    assert.equal(env.errors.length,0);cases.push('new common gear appears in its side menu and untranslated names fall back to the source English without script errors');
  } finally {env.engine.destroy();env.dom.window.close();}
  const report={pass:true,cases,scope:'Node adapters, schema boundaries and shipped-app JSDOM with real SVG/fake IndexedDB. Native API is simulated; no browser or Android device access.'};
  fs.writeFileSync(path.join(__dirname,'mobile-v15-resource-web-regression.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}
run().catch(error=>{console.error(error);process.exitCode=1;});
