'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');
const web = path.join(__dirname,'../mobile-app/web');
const updates = require(path.join(web,'map-updates.js'));
const site = JSON.parse(fs.readFileSync(path.join(__dirname,'mobile-update-remote-dataMap.json'),'utf8'));
const definitions = {floorDefinitions:site.floors,detailLayerIds:site.mapLayers.map(layer=>layer.id)};
const data = {};
vm.runInNewContext(fs.readFileSync(path.join(web,'map-data.js'),'utf8'),{window:data});
const clone = value => JSON.parse(JSON.stringify(value));
const baseline = clone(data.MobileMapData.maps);

function cached(map,floorIds,details={}) {
  return {...map,...details,viewBox:[0,0,120,80],floorIds,sha256:'a'.repeat(64),bytes:512,updatedAt:1};
}
async function start(installed,bundled=[],storage={},scenes=false) {
  const maps=clone(bundled);
  const server={installed:clone(installed),remote:[],check:null,reply:null};
  const host={MobileMapData:{maps},localStorage:{getItem:k=>storage[k]||null,setItem:(k,v)=>{storage[k]=v;}},fetch:async url=>{
    let response;
    if(url==='/api/maps/status') response={installed:server.installed,sceneIndexSupport:scenes};
    else if(url===(scenes?'/api/maps/check?scenes=1':'/api/maps/check')) response=server.check || {maps:server.remote};
    else if(url.startsWith('/api/maps/install?')) response={map:server.reply};
    else throw Error('Unexpected URL '+url);
    return {ok:true,json:async()=>({ok:true,...clone(response)})};
  }};
  const service=updates.create(host);
  await service.initialize();assert.equal(service.getState().supported,true);
  return {service,server,get:id=>maps.find(m=>m.id===id)};
}

(async()=>{
  const cases=[],floorCountByMap={},parserWindow=new JSDOM('').window;
  const installed=baseline.map(map=>{
    const assets={};
    vm.runInNewContext(fs.readFileSync(path.join(web,'img/maps',map.id+'.js'),'utf8'),{window:assets});
    const doc=new parserWindow.DOMParser().parseFromString(assets.__R6_OFFLINE__.maps[map.id],'image/svg+xml');
    const ids=Array.from(doc.querySelectorAll('g[id]'),el=>/^Floor (-?\d+)$/.exec(el.id)).filter(Boolean).map(match=>Number(match[1]));
    floorCountByMap[map.id]=ids.length;
    return cached(map,ids);
  });
  parserWindow.close();
  for(const extra of [{},definitions]){
    const r=await start(installed.map(m=>({...m,...extra})),baseline);
    for(const bundled of baseline)assert.deepEqual(r.get(bundled.id).floors,bundled.floors,bundled.id);
  }
  assert.equal(baseline.length,29);assert.equal(baseline.reduce((sum,m)=>sum+m.floors.length,0),114);
  cases.push('All 29 bundled SVGs retain the same 114 displayed floor entries for legacy caches and caches containing upstream floor/layer metadata.');

  const plainMap={id:'future',name:'Future',revision:1,minFloorNumber:1,maxFloorNumber:1};
  async function labels(min,max,ids,extra={}) {
    const r=await start([cached({...plainMap,minFloorNumber:min,maxFloorNumber:max},ids,extra)]);
    return r.get(plainMap.id).floors.map(f=>f.label);
  }
  assert.deepEqual(await labels(1,1,[],definitions),['全图']);
  assert.deepEqual(await labels(1,1,[1],definitions),['1F']);
  assert.deepEqual(await labels(10,10,[10],definitions),['屋顶']);
  assert.deepEqual(await labels(1,1,[1],{floorDefinitions:[{number:1,name:'Roof'}]}),['屋顶']);
  const roofOnly=await start([cached(plainMap,[1])],[{...plainMap,floors:[{id:1,label:'屋顶'}]}]);
  assert.deepEqual(roofOnly.get(plainMap.id).floors,[{id:1,label:'屋顶'}]);
  assert.deepEqual(await labels(-2,-2,[-2],definitions),['B3']);
  assert.deepEqual(await labels(-2,3,[-2,0,2],definitions),['B3','B1','2F']);
  cases.push('Whole-map SVGs, genuine single floors, explicit single roofs, deep basements and sparse floor groups retain the actual numeric SVG keys.');

  const bank=baseline.find(m=>m.id==='bank');
  const extended=cached({...bank,revision:bank.revision+1,maxFloorNumber:4},[0,1,2,3,4],definitions);
  const revised=await start([extended],baseline);
  assert.deepEqual(revised.get('bank').floors.map(f=>f.label),['B1','1F','2F','3F','屋顶']);
  const uncommon={floorDefinitions:[{number:-2,name:'维修夹层'},{number:10,name:'观景台'}]};
  assert.deepEqual(await labels(-2,2,[-2,1,2],uncommon),['维修夹层','1F','观景台']);
  cases.push('A reworked Bank turns its prior roof into 3F, while new global floor names and the special entry 10 are taken from the source.');

  const r=await start([cached(plainMap,[1])]);
  const newer={floorDefinitions:[{number:1,name:'平台'}],detailLayerIds:['fh','wire-2']};
  r.server.remote=[{...plainMap,...newer}];await r.service.check();
  const current=r.get(plainMap.id);
  assert.deepEqual(current.floors,[{id:1,label:'平台'}]);assert.deepEqual(current.detailLayerIds,newer.detailLayerIds);
  assert.deepEqual(r.service.getState().metadataChangedIds,['future']);assert.equal(r.service.getState().metadataRevision,1);
  r.server.remote=[{...plainMap,...newer,detailLayerIds:newer.detailLayerIds.slice().reverse()}];await r.service.check();
  assert.equal(r.service.getState().metadataRevision,1);assert.strictEqual(r.get('future'),current);
  cases.push('An unchanged installed revision receives newly checked definitions in place without an SVG download; reordering an equivalent list does not trigger another refresh.');

  r.server.remote=[{...plainMap,floorDefinitions:[{number:1,name:'一层'},{number:1,name:'歧义'}],detailLayerIds:['valid-layer']}];await r.service.check();
  assert.deepEqual(current.floors,[{id:1,label:'平台'}]);assert.deepEqual(current.detailLayerIds,['valid-layer']);
  r.server.remote=[{...plainMap,floorDefinitions:[{number:1,name:'二号平台'}],detailLayerIds:['invalid id']}];await r.service.check();
  assert.deepEqual(current.floors,[{id:1,label:'二号平台'}]);assert.deepEqual(current.detailLayerIds,['valid-layer']);
  const generation=r.service.getState().metadataRevision;
  r.server.remote=[{...plainMap,floorDefinitions:[],detailLayerIds:[]}];await r.service.check();
  assert.equal(r.service.getState().metadataRevision,generation);
  r.server.remote=[{...plainMap,...newer},{...plainMap,...newer}];await r.service.check();
  assert.match(r.service.getState().message,/重复编号/);assert.equal(r.service.getState().metadataRevision,generation);
  cases.push('Duplicate, malformed, empty or incomplete responses preserve the last valid definition of each kind; failed map catalog checks commit nothing.');

  r.server.remote=[{...plainMap,revision:2,...newer}];await r.service.check();
  assert.deepEqual(current.floors,[{id:1,label:'二号平台'}]);assert.deepEqual(current.detailLayerIds,['valid-layer']);
  r.server.reply=cached({...plainMap,revision:2},[1]);await r.service.installPending(['future']);
  assert.equal(current.revision,2);assert.deepEqual(current.detailLayerIds,newer.detailLayerIds);assert.deepEqual(current.floors,[{id:1,label:'平台'}]);
  const restarted=await start([cached({...plainMap,revision:2},[1],newer)]);
  assert.deepEqual(restarted.get('future'),current);
  cases.push('New-revision definitions take effect only upon installation, and an independent startup reading the persisted native record reconstructs identical map metadata.');

  const partial=await start([cached(plainMap,[1],{nameZh:'远景',...newer})]);
  partial.service.offerNames({'Future':'远景','Practice Annex':'训练区'});
  const saved=clone(partial.get('future'));
  partial.server.check={
    maps:[{...plainMap,id:'practiceannex',name:'Practice Annex'}],
    ignoredMapRows:3,ignoredMapReasons:{invalidFields:1,duplicateIds:2},checkedAt:123
  };
  await partial.service.check();
  let state=partial.service.getState();
  assert.match(state.message,/发现 1 张.*跳过 3 条.*字段异常 1 条.*编号重复 2 条/);
  assert.equal(state.updates[0].nameZh,'训练区');
  assert.equal(saved.nameZh,'远景');
  assert.deepEqual(partial.get('future'),saved);
  partial.server.check={ok:false,error:'在线地图目录没有有效地图，已有资料已保留'};
  await partial.service.check();
  state=partial.service.getState();
  assert.match(state.message,/已有资料已保留/);
  assert.equal(state.lastChecked,123);
  assert.deepEqual(state.updates.map(item=>item.id),['practiceannex']);
  assert.deepEqual(partial.get('future'),saved);
  cases.push('Partial catalog offers explain skipped rows and leave offline Chinese names and map definitions intact; failed checks preserve the prior known offer and timestamp.');

  partial.server.check={maps:[plainMap],ignoredMapRows:1,ignoredMapReasons:{invalidFields:1,duplicateIds:0}};
  await partial.service.check();
  assert.match(partial.service.getState().message,/可读取的地图已是最新版本.*跳过 1 条/);
  cases.push('A partial catalog with zero offered downloads shows the scope of the check and still reports skipped rows.');

  partial.server.check={maps:[{...plainMap,...newer}],ignoredDefinitionRows:{floors:1,layers:2}};
  await partial.service.check();
  assert.match(partial.service.getState().message,/已跳过异常定义（楼层 1 条，图层 2 条）/);
  assert.deepEqual(partial.get('future').detailLayerIds,newer.detailLayerIds);
  cases.push('Accepted definitions take effect and malformed source rows are reported by definition table.');

  const savedStamps={}, first=await start([], [plainMap],savedStamps,true);
  const firstStamp='2026-12-01_0053_23M', nextStamp='2026-12-01_0054_23M';
  first.server.remote=[{...plainMap,sceneStamp:firstStamp}];
  await first.service.check(); assert.equal(first.service.getState().updates.length,0);
  const reopened=await start([], [plainMap],savedStamps,true);
  reopened.server.remote=[{...plainMap,sceneStamp:nextStamp}];
  await reopened.service.check(); assert.equal(reopened.service.getState().updates[0].sceneStamp,nextStamp);
  reopened.server.reply=cached({...plainMap,sceneStamp:nextStamp},[1]);
  await reopened.service.installPending(); await reopened.service.check();
  assert.deepEqual(reopened.service.getState().updates,[]);
  cases.push('A cold reopen finds a changed same-revision map file, installs it once, and preserves normal revision-only behavior when the optional index is absent.');

  const localMap={...plainMap,floors:[{id:1,label:'1F'}]},localState={};
  const builtin=await start([], [localMap],localState);
  builtin.server.remote=[{...plainMap,detailLayerIds:['future-detail'],floorDefinitions:[{number:1,name:'平台'}]}];
  await builtin.service.check();
  assert.deepEqual(builtin.get('future').detailLayerIds,['future-detail']);
  assert.equal((await start([], [localMap],localState)).get('future').floors[0].label,'平台');
  cases.push('Same-revision definitions apply on a packaged map and reopen offline without requiring a new SVG.');

  fs.writeFileSync(path.join(__dirname,'mobile-map-definition-regression.json'),JSON.stringify({pass:true,cases,floorCountByMap,
    scope:'Actual 29 bundled SVG trees and shipped web update adapter. Native HTTP and disk records are fixtures.'},null,2)+'\n');
  console.log(cases.length+' map metadata cases passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
