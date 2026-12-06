'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {create}=require('../mobile-app/web/map-callouts.js');
const packKey='r6calls.mobile.mapCallouts.v1';
const bundleDate=new Date('2026-11-30T23:54:51Z').toUTCString();
const oldDate=new Date('2026-11-10T00:01:00Z').toUTCString();
const recentDate=new Date('2026-12-02T00:01:00Z').toUTCString();
const cases=[];
function setup(lastModified, installed=true) {
  const pack={revision:'a'.repeat(64),lastModified,calls:{bank:{'Main Stairs':'下载楼梯','Annex':'额外房间'}},spawns:{}};
  const storage=new Map(installed?[[packKey,JSON.stringify(pack)]]:[]);
  const events=new EventTarget();
  const controls={busy:false};
  const host={
    MobileMapData:{calloutLastModified:bundleDate,calloutRevision:'c'.repeat(64),calls:{bank:{'Main Stairs':'内置楼梯'}},spawns:{}},
    MobileMapExport:{isBusy:()=>controls.busy},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    CustomEvent,
    addEventListener:events.addEventListener.bind(events),
    dispatchEvent:events.dispatchEvent.bind(events)
  };
  return {pack,storage,controls,host,names:create(host)};
}

const old=setup(oldDate);
assert.equal(old.names.resolve('bank','calls','Main Stairs'),'内置楼梯');
assert.equal(old.names.resolve('bank','calls','Annex'),'额外房间');
old.names.setCustom('bank','calls','Main Stairs','自订楼梯');
assert.equal(old.names.resolve('bank','calls','Main Stairs'),'自订楼梯');
cases.push('An older download keeps its additional rooms, yields overlapping names to a newer bundle and never overrides local names.');

for(const date of [bundleDate,recentDate,undefined,'not a source date']){
  const current=setup(date);
  assert.equal(current.names.resolve('bank','calls','Main Stairs'),'下载楼梯');
}
cases.push('Equal, newer or unknown provenance keeps validated downloaded names available.');

const legacy=setup();
legacy.controls.busy=true;
legacy.names.offer({...legacy.pack,lastModified:oldDate});
assert.equal(legacy.names.getState().update,false);
assert.equal(legacy.names.resolve('bank','calls','Main Stairs'),'下载楼梯');
assert.equal(JSON.parse(legacy.storage.get(packKey)).lastModified,oldDate);
legacy.controls.busy=false;
legacy.host.dispatchEvent(new Event('r6-map-export-idle'));
assert.equal(legacy.names.resolve('bank','calls','Main Stairs'),'内置楼梯');
assert.equal(create(legacy.host).resolve('bank','calls','Main Stairs'),'内置楼梯');
cases.push('Rechecking identical text stamps a legacy download without installing another pack, and preserves active export names until it ends.');

const fresh=setup(undefined,false);
fresh.names.offer({...fresh.pack,lastModified:recentDate});
assert.equal(fresh.names.getState().update,true);
fresh.names.installPending();
assert.equal(fresh.names.resolve('bank','calls','Main Stairs'),'下载楼梯');
assert.equal(JSON.parse(fresh.storage.get(packKey)).lastModified,recentDate);
cases.push('Installing a new verified revision persists its source date separately from the vocabulary hash.');

const queued=setup(undefined,false);
queued.controls.busy=true;
queued.names.offer({...queued.pack,lastModified:recentDate});
queued.names.installPending();
queued.names.offer({...queued.pack,revision:'f'.repeat(64),lastModified:recentDate});
queued.controls.busy=false;
queued.host.dispatchEvent(new Event('r6-map-export-idle'));
assert.equal(queued.names.getState().availableRevision,'f'.repeat(64));
assert.equal(queued.names.getState().message,'发现地图报点词表更新');
cases.push('Finishing a deferred activation leaves the available update and its notice visible.');

const staleResponse=setup(recentDate);
staleResponse.names.offer({...staleResponse.pack,revision:'f'.repeat(64),lastModified:oldDate});
assert.equal(staleResponse.names.getState().update,false);
staleResponse.names.installPending();
assert.equal(JSON.parse(staleResponse.storage.get(packKey)).revision,staleResponse.pack.revision);
assert.equal(staleResponse.names.resolve('bank','calls','Main Stairs'),'下载楼梯');
const bundled=setup(oldDate);
bundled.names.offer({...bundled.pack,revision:bundled.host.MobileMapData.calloutRevision,lastModified:bundleDate});
assert.equal(bundled.names.getState().update,false);
assert.equal(bundled.names.resolve('bank','calls','Annex'),'额外房间');
const pending=setup(undefined,false);
pending.names.offer({...pending.pack,lastModified:recentDate});
pending.names.offer({...pending.pack,revision:'f'.repeat(64),lastModified:oldDate});
assert.equal(pending.names.getState().availableRevision,pending.pack.revision);
cases.push('Known older network results cannot replace installed or pending newer packs, and an already bundled update preserves download-only labels.');

for (const kind of ['term', 'map', 'group']) {
  const mixed=setup(oldDate);
  const freshDate=new Date('2026-12-04T00:01:00Z').toUTCString();
  const partial=stamp=>{
    const pack={revision:(stamp===recentDate?'7':'8').repeat(64),lastModified:stamp,calls:{},spawns:{bank:{Gate:'在线出生点'}}};
    if(kind==='term'){
      pack.calls.bank={};
      pack.missingTranslations=[['calls','bank','ANNEX']];
    }else if(kind==='map'){
      pack.missingMaps=[['calls','bank']];
    }else{
      pack.missingGroups=['calls'];
    }
    return pack;
  };
  mixed.names.offer(partial(recentDate));
  mixed.names.installPending();
  const second=create(mixed.host);
  second.offer(partial(freshDate));
  second.installPending();
  assert.equal(create(mixed.host).resolve('bank','calls','Annex'),'额外房间');
  mixed.host.MobileMapData.calls.bank.Annex='新内置偏厅';
  mixed.host.MobileMapData.spawns.bank={Gate:'内置出生点'};
  const afterUpgrade=create(mixed.host);
  assert.equal(afterUpgrade.resolve('bank','calls','Annex'),'新内置偏厅',
    kind+' carryover masqueraded as a newer source translation');
  assert.equal(afterUpgrade.resolve('bank','spawns','Gate'),'在线出生点');
  afterUpgrade.offer({revision:'9'.repeat(64),lastModified:freshDate,
    calls:{bank:{Annex:'源站正式偏厅'}},spawns:{bank:{Gate:'在线出生点'}}});
  afterUpgrade.installPending();
  assert.equal(create(mixed.host).resolve('bank','calls','Annex'),'源站正式偏厅');
}
cases.push('Recovered terms, maps and groups preserve their dates through repeated partial updates and an offline APK upgrade; fresh upstream text takes precedence again.');

fs.writeFileSync(path.join(__dirname,'mobile-callout-source-date-regression.json'),JSON.stringify({pass:true,cases},null,2));
