'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const cases = [];
const storageKey = 'r6calls.mobile.mapCalloutNames.v1';
const copy = value => JSON.parse(JSON.stringify(value));
function service(runtime, sharedJournal) {
  const host = runtime.win;
  let preferences = {version:1,currentMap:'bank',views:{}};
  return host.MobileTacticalBackup.create({
    host, engine:runtime.engine, getMaps:()=>host.MobileMapData.maps,
    getPreferences:()=>preferences, setPreferences:value=>{ preferences=value; }, journal:sharedJournal
  });
}
async function main() {
  const donor = await fixture();
  let document;
  try {
    const labels = donor.win.MobileMapCallouts;
    labels.setCustom('bank','calls','Main Stairs','发送方楼梯');
    labels.setCustom('bank','calls','Office','发送方办公室');
    labels.setCustom('chalet','calls','Kitchen','木屋厨房');
    document = copy(await service(donor).exportData(['bank']));
    assert.equal(document.version,1);
    assert.deepEqual(document.maps[0].callouts,{calls:[['main stairs','发送方楼梯'],['office','发送方办公室']],spawns:[]});
    assert(!JSON.stringify(document).includes('木屋厨房'));
    cases.push('An exported version 1 file includes only custom callouts of selected maps.');
  } finally { await donor.close(); }
  const receiving = await fixture();
  let savedState, intent = null, failureCount = 0;
  const journal = {
    async get() { return copy(intent); },
    async put(value) { intent = copy(value); },
    async clear() { if (failureCount > 0) { failureCount--; throw Error('test journal clear fault'); } intent = null; }
  };
  try {
    const w = receiving.win, labels = w.MobileMapCallouts, backup = service(receiving,journal);
    labels.setCustom('bank','calls','Main Stairs','接收方楼梯');
    labels.setCustom('chalet','calls','Kitchen','保留的厨房');
    const plan = await backup.planImport(document,'merge');
    assert.equal(plan.summary.callouts,2);
    assert.deepEqual(copy(plan.maps[0].callouts),{before:1,incoming:2,after:2,conflicts:1,added:1});
    labels.setCustom('bank','calls','Main Stairs','新接收方楼梯');
    await assert.rejects(backup.importData(document,'merge',plan.token),error=>error.code==='BACKUP_PREVIEW_STALE');
    await backup.importData(document,'merge');
    assert.equal(labels.resolve('bank','calls','Main Stairs'),'新接收方楼梯');
    assert.equal(labels.resolve('bank','calls','Office'),'发送方办公室');
    assert.equal(labels.resolve('chalet','calls','Kitchen'),'保留的厨房');
    cases.push('Merge preserves local names on conflicts and rejects a preview made before the local names changed.');
    const legacy = copy(document);
    delete legacy.maps[0].callouts;
    await backup.importData(legacy,'replace');
    assert.equal(labels.resolve('bank','calls','Main Stairs'),'新接收方楼梯');
    const empty = copy(document); empty.maps[0].callouts.calls = [];
    await backup.importData(empty,'replace');
    assert.equal(labels.hasCustom('bank','calls','Main Stairs'),false);
    assert.equal(labels.resolve('chalet','calls','Kitchen'),'保留的厨房');
    cases.push('An old file without callouts preserves local names while an explicit empty replacement clears only the selected map.');
    const invalid = copy(document);
    invalid.maps[0].callouts.calls.push(['  MAIN  STAIRS  ','重复楼梯']);
    assert.throws(()=>backup.previewImport(invalid),/译名重复/);
    const unrecognized = copy(document);
    unrecognized.maps[0].callouts.unknown = [];
    assert.throws(()=>backup.previewImport(unrecognized),/译名分组无效/);
    const beforeDamage=w.localStorage.getItem(storageKey);
    w.localStorage.setItem(storageKey,'{broken');
    await assert.rejects(backup.exportData(['bank']),/本机译名记录损坏/);
    await assert.rejects(backup.importData(document,'replace'),/本机译名记录损坏/);
    assert.equal(w.localStorage.getItem(storageKey),'{broken');
    assert.equal(intent,null);
    w.localStorage.setItem(storageKey,beforeDamage);
    cases.push('Duplicate names, unknown groups and damaged local storage are rejected before modifying tactical data.');
    labels.setCustom('bank','calls','Main Stairs','回退楼梯');
    failureCount=2;
    await assert.rejects(backup.importData(document,'replace'),/保护记录已保留/);
    assert(intent);
    assert.deepEqual(intent.before.maps[0].callouts.calls,[['main stairs','回退楼梯']]);
    assert.equal(labels.resolve('bank','calls','Main Stairs'),'回退楼梯');
    savedState=Object.fromEntries(Object.keys(w.localStorage).map(k=>[k,w.localStorage.getItem(k)]));
    savedState[storageKey]=JSON.stringify([[JSON.stringify(['bank','calls','main stairs']),'发送方楼梯'],[JSON.stringify(['chalet','calls','kitchen']),'保留的厨房']]);
  } finally { await receiving.close(); }
  const restarted=await fixture({storage:savedState});
  try {
    const labels=restarted.win.MobileMapCallouts, backup=service(restarted,journal);
    assert.equal(labels.resolve('bank','calls','Main Stairs'),'发送方楼梯');
    assert.equal(await backup.recover(),true);
    assert.equal(intent,null);
    assert.equal(labels.resolve('bank','calls','Main Stairs'),'回退楼梯');
    assert.equal(labels.resolve('chalet','calls','Kitchen'),'保留的厨房');
    assert([...restarted.byId('map-left').querySelectorAll('tspan')].some(n=>n.textContent.trim()==='回退楼梯'));
    cases.push('An interrupted recovery rolls back callouts from the durable journal and refreshes the open map after restart.');
    labels.setCustom('bank','calls','Main Stairs','第二次回退楼梯');
    failureCount=2;
    await assert.rejects(backup.importData(document,'replace'),/保护记录已保留/);
    const bad = JSON.stringify([[JSON.stringify(['chalet','calls','kitchen']),'保留的厨房'],['damaged-row']]);
    restarted.win.localStorage.setItem(storageKey,bad);
    assert.equal(await backup.recover(),true);
    assert.equal(intent,null);
    assert.equal(labels.resolve('bank','calls','Main Stairs'),'第二次回退楼梯');
    assert.equal(labels.resolve('chalet','calls','Kitchen'),'保留的厨房');
    assert.equal(restarted.win.localStorage.getItem('r6calls.mobile.mapCalloutNames.damaged.v1'),bad);
    cases.push('Journal recovery repairs damaged callouts before the app unlocks, retains the damaged bytes and preserves readable names on unrelated maps.');
  } finally { await restarted.close(); }
  await nonChineseLocalNames();
  fs.writeFileSync(path.join(__dirname,'mobile-callout-backup-regression.json'),JSON.stringify({pass:true,cases},null,2));
}
async function nonChineseLocalNames() {
  const row=(map,group,key,value)=>[JSON.stringify([map,group,key]),value];
  const invalid=[row('bank','calls','vault','Vault'),row('bank','spawns','yard','Yard')];
  const originals=[...invalid,row('bank','calls','annex','队伍偏厅'),row('villa','calls','lift','庄园电梯')];
  const initial=JSON.stringify(originals),shadow='r6calls.mobile.mapCalloutNames.damaged.v1';
  const r=await fixture({storage:{[storageKey]:initial}});
  let saved;
  try {
    const w=r.win,labels=w.MobileMapCallouts,backup=service(r);
    assert.equal(labels.hasCustom('bank','calls','Vault'),false);
    assert.equal(labels.hasCustom('bank','spawns','Yard'),false);
    assert.equal(labels.resolve('bank','calls','Vault'),'金库');
    await assert.rejects(backup.exportData(['bank']),/地图设置中保存译名/);
    assert.equal(w.localStorage.getItem(storageKey),initial);
    assert.equal(w.localStorage.getItem(shadow),null);
    const other=copy(await backup.exportData(['villa']));
    other.maps[0].callouts.calls.push(['gallery','庄园走廊']);
    const plan=await backup.planImport(other,'replace');
    await backup.importData(other,'replace',plan.token);
    const mixed=w.localStorage.getItem(storageKey),rows=JSON.parse(mixed);
    for(const entry of invalid)assert(rows.some(r=>r[0]===entry[0] && r[1]===entry[1]));
    assert.equal(labels.hasCustom('bank','calls','Vault'),false);
    assert.equal(labels.resolve('villa','calls','Gallery'),'庄园走廊');
    assert.equal(w.localStorage.getItem(shadow),null);
    cases.push('Unusable personal room and spawn names yield to automatic labels and gate backup of the affected map. Backing up and restoring another map retains the original bad rows.');

    const proto=w.Storage.prototype,set=proto.setItem;
    for(const failedWrite of [shadow,storageKey]){
      try{
        proto.setItem=function(k,v){if(k===failedWrite)throw Error('storage quota');set.call(this,k,v);};
        assert.throws(()=>labels.setCustom('bank','calls','Signal','队伍信号室'),/译名保存失败/);
        assert.equal(w.localStorage.getItem(storageKey),mixed);
        assert.equal(labels.hasCustom('bank','calls','Signal'),false);
      }finally{proto.setItem=set;}
    }
    assert.equal(labels.setCustom('bank','calls','Signal','队伍信号室'),true);
    assert.equal(w.localStorage.getItem(shadow),mixed);
    saved=w.localStorage.getItem(storageKey);
  }finally{await r.close();}
  const reopened=await fixture({storage:{[storageKey]:saved}});
  try{
    const backup=service(reopened),exported=copy(await backup.exportData(['bank','villa']));
    assert.deepEqual(exported.maps[0].callouts,{calls:[['annex','队伍偏厅'],['signal','队伍信号室']],spawns:[]});
    assert.deepEqual(exported.maps[1].callouts.calls,[['gallery','庄园走廊'],['lift','庄园电梯']]);
    const plan=await backup.planImport(exported,'merge');
    await backup.importData(exported,'merge',plan.token);
    assert.equal(reopened.win.MobileMapCallouts.resolve('bank','calls','Signal'),'队伍信号室');
    cases.push('Repair preserves the damaged bytes first, handles failure of either storage write, and creates a usable multi-map backup with the surviving names after restart.');
  }finally{await reopened.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
