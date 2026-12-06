'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {create} = require('../mobile-app/web/map-callouts.js');
const storage = new Map();
const host = {MobileMapData:{calls:{bank:{Bundled:'内置报点'}},spawns:{}},
  localStorage:{getItem:key=>storage.get(key) || null,setItem:(key,value)=>storage.set(key,value)}};
const cases = [];
let words = create(host);
words.offer({revision:'a'.repeat(64),lastModified:new Date('2026-10-01T00:00:00Z').toUTCString(),calls:{bank:{Old:'上次有效译名',Removed:'应移除',Seat:'旧席位'}},spawns:{bank:{Gate:'旧出生点'}}});
words.installPending();
words.setCustom('bank','calls','Bundled','我的补译');
const incoming = {revision:'b'.repeat(64),calls:{bank:{Next:'新报点',SEAT:'新席位'}},spawns:{bank:{}},ignoredLabels:5,
  missingTranslations:[['calls','bank',' OLD '],['calls','bank','Bundled'],['calls','bank','Seat'],['spawns','bank','Gate'],['calls','bank','Unlisted']]};
words.offer(incoming);
assert.match(words.getState().message,/跳过 5 条/);
assert.equal(words.resolve('bank','calls','Next'),'Next');
words.installPending();
assert.equal(words.resolve('bank','calls','Old'),'上次有效译名');
assert.equal(words.resolve('bank','spawns','Gate'),'旧出生点');
assert.equal(words.resolve('bank','calls','Next'),'新报点');
cases.push('Only the affected room and spawn translations are recovered when a mixed-quality update is applied.');
words = create(host);
assert.equal(words.resolve('bank','calls','Removed'),'Removed');
assert.equal(words.resolve('bank','calls','Seat'),'新席位');
assert.equal(words.resolve('bank','calls','Bundled'),'我的补译');
assert.equal(words.resolve('bank','calls','Unlisted'),'Unlisted');
assert.equal(words.resolve('bank','calls','Old'),'上次有效译名');
cases.push('A cold restart preserves the recovered label, upstream removals, valid replacements and custom overrides.');
words.offer({...incoming,revision:'c'.repeat(64),missingTranslations:[['calls','bank','x'.repeat(161)]]});
assert.equal(words.getState().update,false);
assert.match(words.getState().message,/无效/);
assert.equal(words.resolve('bank','calls','Next'),'新报点');
cases.push('Malformed fallback metadata cannot replace the installed vocabulary.');
host.MobileMapData.calls.bank.Old = '新内置报点';
host.MobileMapData.calloutLastModified = new Date('2026-11-01T00:00:00Z').toUTCString();
words = create(host);
words.offer({...incoming,revision:'e'.repeat(64),lastModified:new Date('2026-12-02T00:00:00Z').toUTCString()});
words.installPending();
assert.equal(words.resolve('bank','calls','Old'),'新内置报点');
cases.push('Damaged remote rows cannot revive an older downloaded translation over a newer bundled name.');
const mapStorage = new Map();
const date = (value) => new Date(value + 'T00:00:00Z').toUTCString();
const mapHost = {MobileMapData:{calls:{oregon:{Blue:'新版内置蓝楼'}},spawns:{},calloutLastModified:date('2026-11-01')},
  localStorage:{getItem:key=>mapStorage.get(key)||null,setItem:(key,value)=>mapStorage.set(key,value)}};
mapStorage.set('r6calls.mobile.mapCallouts.v1',JSON.stringify({
  revision:'1'.repeat(64),lastModified:date('2026-10-01'),
  calls:{oregon:{Blue:'旧下载蓝楼',Unique:'已下载偏厅','A &amp;amp; B':'兼容名称'},villa:{Removed:'应移除'},clubhouse:{Retired:'应清空'}},
  spawns:{oregon:{Gate:'旧出生点'}}
}));
let maps = create(mapHost);
const mixed = {revision:'2'.repeat(64),lastModified:date('2026-12-02'),
  calls:{bank:{Next:'银行新报点'},clubhouse:{}},spawns:{oregon:{Gate:'新出生点'}},
  missingMaps:[['calls','oregon']],ignoredMaps:2};
maps.offer(mixed);
assert.match(maps.getState().message,/跳过 2 份异常地图词表/);
maps.installPending();
maps = create(mapHost);
assert.equal(maps.resolve('oregon','calls','Unique'),'已下载偏厅');
assert.equal(maps.resolve('oregon','calls','Blue'),'新版内置蓝楼');
assert.equal(maps.resolve('oregon','calls','A &amp;amp; B'),'兼容名称');
assert.equal(JSON.parse(mapStorage.get('r6calls.mobile.mapCallouts.v1')).calls.oregon['A &amp;amp; B'],'兼容名称');
assert.equal(maps.resolve('oregon','spawns','Gate'),'新出生点');
assert.equal(maps.resolve('villa','calls','Removed'),'Removed');
assert.equal(maps.resolve('clubhouse','calls','Retired'),'Retired');
assert.equal(maps.resolve('bank','calls','Next'),'银行新报点');
cases.push('A malformed known map table keeps its usable downloaded room names without masking newer bundled translations, healthy spawns or explicit removals.');
const freshStorage = new Map();
const freshHost = {...mapHost,localStorage:{getItem:key=>freshStorage.get(key)||null,setItem:(key,value)=>freshStorage.set(key,value)}};
let fresh = create(freshHost);
fresh.offer(mixed);
fresh.installPending();
fresh = create(freshHost);
assert.equal(fresh.resolve('oregon','calls','Blue'),'新版内置蓝楼');
assert.equal(fresh.resolve('bank','calls','Next'),'银行新报点');
cases.push('The first partial download keeps bundled words for a damaged map and can still install healthy map words.');
const inconsistent = {...mixed,revision:'3'.repeat(64),missingMaps:[['calls','bank']]};
maps.offer(inconsistent);
assert.equal(maps.getState().update,false);
assert.match(maps.getState().message,/缺项信息无效/);
assert.equal(maps.resolve('bank','calls','Next'),'银行新报点');
cases.push('A missing-map marker cannot replace a valid incoming table.');
const largeCalls = {};
for (let i = 0; i < 10; i++) {
  const names = {};
  for (let j = 0; j < 2000; j++) names['Room ' + j] = '新房间';
  largeCalls['map' + i] = names;
}
maps.offer({revision:'4'.repeat(64),calls:largeCalls,spawns:{},
  missingMaps:[['calls','oregon']],ignoredMaps:1});
assert.equal(maps.getState().update,false);
assert.equal(maps.resolve('oregon','calls','Unique'),'已下载偏厅');
assert.match(maps.getState().message,/缺项信息无效/);
cases.push('If retaining a downloaded map table would exceed the dictionary limit, the accepted offline dictionary remains available.');
const lastInstalled = mapStorage.get('r6calls.mobile.mapCallouts.v1');
maps.offer({revision:'5'.repeat(64),calls:{},spawns:{},missingMaps:[['calls','oregon']],ignoredMaps:1});
assert.equal(maps.getState().update,false);
maps.installPending();
assert.equal(mapStorage.get('r6calls.mobile.mapCallouts.v1'),lastInstalled);
assert.equal(maps.resolve('oregon','calls','Unique'),'已下载偏厅');
assert.equal(maps.resolve('bank','calls','Next'),'银行新报点');
cases.push('A candidate with no usable map words cannot replace the previously accepted offline dictionary.');
for (const unavailable of ['calls','spawns']) {
  const healthy = unavailable === 'calls' ? 'spawns' : 'calls';
  const data = new Map();
  const groupHost = {MobileMapData:{calls:{bank:{Qxbui:'内置房间'}},spawns:{bank:{Qxbui:'内置出生点'}}},
    localStorage:{getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value)}};
  let groupWords = create(groupHost);
  groupWords.offer({revision:'a'.repeat(64),calls:{bank:{Qzdur:'下载房间'}},spawns:{bank:{Qzdur:'下载出生点'}}});
  groupWords.installPending();
  const previousName=groupWords.resolve('bank',unavailable,'Qzdur');
  const builtinName=groupWords.resolve('bank',unavailable,'Qxbui');
  const incomingGroup = {revision:'b'.repeat(64),[unavailable]:{},[healthy]:{bank:{Entry:'新词条'}},missingGroups:[unavailable]};
  groupWords.offer(incomingGroup);
  assert.equal(groupWords.getState().update,true);
  assert.match(groupWords.getState().message,/词表异常，保留现有译名/);
  groupWords.installPending();
  groupWords=create(groupHost);
  assert.equal(groupWords.resolve('bank',unavailable,'Qzdur'),previousName);
  assert.equal(groupWords.resolve('bank',unavailable,'Qxbui'),builtinName);
  assert.equal(groupWords.resolve('bank',healthy,'Entry'),'新词条');
  groupWords.offer({...incomingGroup,revision:'c'.repeat(64),missingGroups:[healthy]});
  assert.equal(groupWords.getState().update,false);
  const explicitEmpty={...incomingGroup,revision:'d'.repeat(64)};
  delete explicitEmpty.missingGroups;
  groupWords.offer(explicitEmpty);
  groupWords.installPending();
  assert.equal(create(groupHost).resolve('bank',unavailable,'Qzdur'),'Qzdur');
}
cases.push('A missing vocabulary group keeps downloaded and bundled names after restart while a healthy group updates, and an intentionally empty group still clears downloaded names.');
for (const group of ['calls','spawns']) {
  const other = group === 'calls' ? 'spawns' : 'calls';
  const key = 'r6calls.mobile.mapCallouts.v1';
  const data = new Map();
  const host = {MobileMapData:{},localStorage:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)}};
  let service = create(host);
  const downloaded = {revision:'a'.repeat(64),lastModified:date('2026-10-01'),
    [group]:{bank:{Annex:'信号偏厅',Lift:'勤务电梯'},oregon:{Private:'独有房间'}},[other]:{}};
  service.offer(downloaded);
  service.installPending();
  const before = data.get(key);
  const partial = {revision:'b'.repeat(64),lastModified:date('2026-12-02'),
    [group]:{bank:{Lift:'LIFT',Unknown:'未知甲',UNKNOWN:'未知乙'}},[other]:{villa:{Mezzanine:'庄园夹层'}},
    missingTranslations:[[group,'bank','Broken']]};
  service.offer(partial);
  assert.equal(service.getState().update,true);
  service.offer({...partial,[other]:{}});
  assert.match(service.getState().message,/缺少有效译名/);
  assert.equal(service.getState().update,false);
  service.installPending();
  assert.equal(data.get(key),before);
  assert.equal(service.resolve('oregon',group,'Private'),'独有房间');

  service.offer({...partial,missingTranslations:[[group,'bank','']]});
  assert.match(service.getState().message,/缺项信息无效/);
  service.offer(partial);
  assert.match(service.getState().message,/跳过 1 份异常地图词表/);
  service.installPending();
  service = create(host);
  assert.equal(service.resolve('bank',group,'Annex'),'信号偏厅');
  assert.equal(service.resolve('bank',group,'Lift'),'勤务电梯');
  assert.equal(service.resolve('bank',group,'Unknown'),'Unknown');
  assert.equal(service.resolve('villa',other,'Mezzanine'),'庄园夹层');
  assert.equal(service.resolve('oregon',group,'Private'),'Private');

  host.MobileMapData[group] = {bank:{Annex:'较新内置偏厅'}};
  host.MobileMapData.calloutLastModified = date('2026-11-01');
  service = create(host);
  assert.equal(service.resolve('bank',group,'Annex'),'较新内置偏厅');
  service.offer({...partial,revision:'c'.repeat(64),[group]:{bank:{Annex:'源站新偏厅'}}});
  service.installPending();
  assert.equal(service.resolve('bank',group,'Annex'),'源站新偏厅');
  assert.equal(service.resolve('bank',group,'Lift'),'Lift');
  service.offer({...partial,revision:'d'.repeat(64),[group]:{bank:{}},missingTranslations:[]});
  service.installPending();
  assert.deepEqual(JSON.parse(data.get(key))[group].bank,{});
  cases.push(group+' keeps a fully unusable map and its original dates while healthy tables update, rejects a fully unusable pack, and accepts authoritative replacements and explicit empty tables.');
}
fs.writeFileSync(path.join(__dirname,'mobile-callout-import-tolerance.json'),JSON.stringify({pass:true,cases},null,2));
