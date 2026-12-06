'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runtime } = require('./mobile-drawing-full-dom-regression.cjs');
const ATTACK = 'equipment-attack-relay-plate';
const DEFENSE = 'equipment-defense-relay-plate';
const ENGLISH = 'Relay Plate';
const CUSTOM = '接力信标板';
const SOURCE = '中继板';
const cases = [];
const clone = value => JSON.parse(JSON.stringify(value));

function incoming(base) {
  const catalog = clone(base);
  const example = catalog.items.find(item => item.kind === 'equipment' && item.side === 'attack');
  for (const side of ['attack', 'defense']) {
    catalog.items.push({ ...example, id: side === 'attack' ? ATTACK : DEFENSE, side, name: ENGLISH, nameZh: ENGLISH });
  }
  return catalog;
}

function sourceUpdate(env, catalog) {
  env.win.MobileAnnotationCatalog = env.win.MobileCatalogUpdates.validate(clone(catalog));
  env.win.dispatchEvent(new env.win.CustomEvent('r6-annotation-catalog-change'));
}

function input(env, id, value) {
  const control = env.byId(id);
  control.value = value;
  control.dispatchEvent(new env.win.Event('input', { bubbles: true }));
}

function editor(env) {
  env.click('global-settings-open');
  assert.equal(env.byId('global-settings-dialog').hidden, false);
  const details = env.byId('icon-label-editor');
  assert.ok(details, 'Settings must offer an icon Chinese-name editor');
  if (!details.open) details.querySelector('summary').click();
}

function selectEntry(env, id, filter) {
  input(env, 'icon-label-filter', filter);
  const select = env.byId('icon-label-select');
  assert.ok([...select.options].some(option => option.value === id), 'Missing editor entry ' + id + ' for ' + filter);
  env.change('icon-label-select', id);
}

function library(env, category, side) {
  env.click('marker-button');
  env.doc.querySelector('#annotation-tabs [data-category="' + category + '"]').click();
  env.doc.querySelector('#annotation-sides [data-side="' + side + '"]').click();
}

function card(env, id, keyword) {
  input(env, 'annotation-search', keyword);
  return env.byId('annotation-items').querySelector('[data-item-id="' + id + '"]');
}

function label(env, id, keyword) {
  const button = card(env, id, keyword);
  assert.ok(button, 'Missing library entry ' + id + ' for ' + keyword);
  return button.querySelector('span').textContent;
}

async function placed(env, id) {
  const floor = await env.engine.getAnnotationFloorSnapshot(env.engine.getState().leftFloor);
  return clone(floor.records.find(record => id ? record.id === id : record.itemId === ATTACK));
}

async function run() {
  const opened = [];
  try {
    let env = await runtime();
    opened.push(env);
    await env.until(() => env.engine.getState().annotations.ready);
    const catalog = incoming(env.win.MobileAnnotationCatalog);
    sourceUpdate(env, catalog);
    env.engine.fit();
    library(env, 'equipment', 'attack');
    card(env, ATTACK, ENGLISH).click();
    env.stroke('left', [[336, 161]]);
    const original = await placed(env);
    assert.equal(original.itemId, ATTACK);
    env.click('annotation-done');

    editor(env);
    const needsName = env.byId('icon-label-untranslated');
    if (!needsName.checked) needsName.click();
    selectEntry(env, ATTACK, ENGLISH);
    assert.ok([...env.byId('icon-label-select').options].some(option => option.value === DEFENSE));
    input(env, 'icon-label-name', CUSTOM);
    env.click('icon-label-save');
    env.click('global-settings-close');

    library(env, 'equipment', 'attack');
    assert.equal(label(env, ATTACK, CUSTOM), CUSTOM);
    assert.equal(label(env, ATTACK, ENGLISH), CUSTOM);
    env.doc.querySelector('#annotation-sides [data-side="defense"]').click();
    assert.equal(label(env, DEFENSE, ENGLISH), ENGLISH);
    assert.equal(card(env, DEFENSE, CUSTOM), null);
    env.click('annotations-close');
    cases.push('Editing an untranslated equipment by stable ID adds a Chinese display/search name and preserves English lookup; an opposing item with the exact same English name is unchanged.');

    editor(env);
    if (env.byId('icon-label-untranslated').checked) env.byId('icon-label-untranslated').click();
    selectEntry(env, 'op-doc', 'Doc');
    input(env, 'icon-label-name', '医护干员');
    env.click('icon-label-save');
    env.click('global-settings-close');
    library(env, 'operator', 'defense');
    assert.equal(label(env, 'operator-doc', '医护干员'), '医护干员');
    assert.equal(label(env, 'operator-doc', 'Doc'), '医护干员');
    env.click('annotations-close');
    cases.push('The operator and its avatar share the same local name without changing the selectable avatar ID.');

    const updated = clone(catalog);
    updated.items.find(item => item.id === ATTACK).nameZh = SOURCE;
    sourceUpdate(env, updated);
    const saved = env.storage();
    env.engine.destroy();
    env.dom.window.close();
    opened.pop();
    // The normal startup status response is available offline from the installed catalog service.
    const fetched = [];
    env = await runtime(saved, {fetch: async url => {
      const target = String(url);
      fetched.push(target);
      const status = target.includes('/api/catalog/status');
      return { ok: true, json: async () => status ? { ok: true, revision: 'a'.repeat(64), catalog: clone(updated) } : {ok: true, installed: []} };
    }});
    opened.push(env);
    await env.until(() => env.engine.getState().annotations.ready && env.win.MobileAnnotationCatalog.items.some(item => item.id === ATTACK));
    assert.ok(fetched.some(url => url.includes('/api/catalog/status')));
    assert.ok(fetched.every(url => !url.includes('/check')));
    library(env, 'equipment', 'attack');
    for (const term of [CUSTOM, ENGLISH, SOURCE]) assert.equal(label(env, ATTACK, term), CUSTOM);
    env.click('annotations-close');
    assert.deepEqual(await placed(env, original.id), original);
    cases.push('A normal cold start reads the installed catalog locally; a later upstream Chinese name and the English name remain searchable alongside the saved personal name. The placed record is byte-for-byte equivalent after serialization.');

    editor(env);
    if (env.byId('icon-label-untranslated').checked) env.byId('icon-label-untranslated').click();
    selectEntry(env, ATTACK, CUSTOM);
    env.click('icon-label-reset');
    env.click('global-settings-close');
    library(env, 'equipment', 'attack');
    assert.equal(label(env, ATTACK, ENGLISH), SOURCE);
    assert.equal(label(env, ATTACK, SOURCE), SOURCE);
    assert.equal(card(env, ATTACK, CUSTOM), null);
    env.click('annotations-close');
    library(env, 'operator', 'defense');
    assert.equal(label(env, 'operator-doc', '医护干员'), '医护干员');
    assert.deepEqual(await placed(env, original.id), original);
    assert.deepEqual(env.errors, []);
    cases.push('Clearing only the selected override immediately restores the latest upstream name and removes the local search term while preserving other local names and map annotations.');
    const sceneEnv = await runtime(undefined, {indexedDB:new (require('fake-indexeddb').IDBFactory)()}); opened.push(sceneEnv);
    const sceneCatalog = clone(sceneEnv.win.MobileAnnotationCatalog);
    const sceneId = 'environment-defense-observation-door';
    const sample = sceneCatalog.items.find(item => item.kind === 'equipment' && item.side === 'defense');
    sceneCatalog.items.push({...sample,id:sceneId,name:'Observation Door',nameZh:'观察门'});
    sourceUpdate(sceneEnv,sceneCatalog);
    await sceneEnv.until(() => sceneEnv.engine.getState().annotations.ready);
    library(sceneEnv,'equipment','defense'); card(sceneEnv,sceneId,'观察门').click();
    sceneEnv.stroke('left',[[336,161]]);
    const floor = await sceneEnv.engine.getAnnotationFloorSnapshot(sceneEnv.engine.getState().leftFloor);
    const scene = floor.records.find(record => record.itemId === sceneId);
    assert.ok(scene && Number.isFinite(scene.x) && Number.isFinite(scene.y) && scene.x2 == null);
    cases.push('A downloaded scene marker is searchable in the correct side and places on the map with one tap.');
    await fromHistory(catalog, opened);
    const report = {pass: true, cases, scope: 'Production settings, backup/restore, update history, annotation library and offline startup in independent JSDOM profiles. Installed catalogs and receipts use controlled fixtures.'};
    fs.writeFileSync(path.join(__dirname, 'mobile-local-icon-labels-regression.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } finally { for (const env of opened) { env.engine.destroy(); env.dom.window.close(); } }
}
async function fromHistory(catalog, opened) {
  const operator = {id:'op-noor', name:'Noor', nameZh:'Noor', side:'defense'};
  const ability = {id:'ability-noor-horus-lance-launcher', name:'Horus Lance Launcher', nameZh:'Horus Lance Launcher', side:'defense', subAbility:false};
  const item = catalog.items.find(x=>x.id===ATTACK);
  const icon = item.icon;
  catalog.operators.push({...operator,icon});
  catalog.items.push({...operator,id:'operator-noor',kind:'operator',operatorId:operator.id,icon},{...ability,kind:'ability',operatorId:operator.id,icon});
  const changes = {operatorsAdded:[{...operator,abilities:[ability]}],equipmentAdded:[item],skillsChanged:[],equipmentRetired:[],operatorsRetired:[],otherImagesChanged:[],namesChanged:[],avatarsChanged:[]};
  const revision='b'.repeat(64), receipt={revision,installedAt:1734000000000,changes};
  const requested=[];
  const opts={fetch:async url=>{
    requested.push(String(url));
    assert.ok(String(url).includes('/status'));
    return {ok:true,json:async()=>String(url).includes('/catalog/')?{ok:true,catalog,revision,lastInstalledChange:receipt}:{ok:true,installed:[]}};
  }};
  async function launch(saved) {
    const page=await runtime(saved,opts); opened.push(page);
    await page.until(()=>page.win.MobileAnnotationCatalog.operators.some(x=>x.id===operator.id));
    page.click('global-settings-open');page.click('update-open');
    page.byId('update-icon-history').querySelector('summary').click();
    await page.until(()=>page.doc.querySelector('[data-label-id="op-noor"]'));
    return page;
  }
  let page=await launch();
  const entries=[[operator,'努尔','operator','operator-noor'],[ability,'荷鲁斯长枪发射器','ability',ability.id],[item,'中继信标板','equipment',item.id]];
  function clickEntry(id) { page.doc.querySelector('[data-label-id="'+id+'"]').click(); }
  clickEntry(operator.id);
  const draft=page.doc.querySelector('#update-history-label-form input');draft.value='未保存';
  assert.ok(page.win.mobileApp.handleBack());
  assert.equal(page.byId('updates-dialog').hidden,false);
  assert.equal(page.win.MobileIconLabels.localName(operator),'');
  for(const [entry,zh] of entries){
    clickEntry(entry.id);const form=page.byId('update-history-label-form');
    assert.equal(page.doc.activeElement,form.querySelector('input'));
    form.querySelector('input').value=zh;form.querySelector('[type=submit]').click();
    assert.equal(page.win.MobileIconLabels.localName(entry),zh);
    assert.match(page.byId('update-icon-history-changes').textContent,new RegExp(zh));
  }
  cases.push('Installed history edits Noor, her nested skill and new equipment by stable ID; Back cancels a draft and stays in history.');
  function checkLibrary(){
    page.click('updates-close');page.click('global-settings-close');
    for(const [entry,zh,kind,id] of entries){
      library(page,kind,entry.side);
      for(const term of [zh,entry.name]) assert.equal(label(page,id,term),zh);
      page.click('annotations-close');
    }
  }
  checkLibrary();const saved=page.storage();
  page=await launch(saved);
  for(const [,zh] of entries) assert.ok(page.byId('update-icon-history-changes').textContent.includes(zh));
  checkLibrary();
  assert.ok(requested.every(url=>url.includes('/status')));
  cases.push('The library and search find the three new labels and original English names, both immediately and after offline restart.');
  function backupService(device, journal) {
    let prefs = {version:1,currentMap:'bank',views:{}};
    return device.win.MobileTacticalBackup.create({host:device.win, engine:device.engine,
      getMaps:()=>device.win.MobileMapData.maps, getPreferences:()=>prefs, setPreferences:value=>{prefs=value;}, journal});
  }
  const exported = JSON.stringify(await backupService(page).exportData(['bank']));
  assert.equal(JSON.parse(exported).iconLabels[operator.id], entries[0][1]);
  assert.equal(JSON.parse(exported).iconLabels[ability.id], entries[1][1]);
  // Only the serialized backup crosses between these independent storage profiles.
  const destination = await runtime(undefined, opts); opened.push(destination);
  await destination.until(()=>destination.win.MobileAnnotationCatalog.operators.some(x=>x.id===operator.id));
  const names = destination.win.MobileIconLabels;
  const receiver = backupService(destination);
  assert.equal(names.localName(operator),'');
  const preview = await receiver.planImport(exported,'merge');
  assert.equal(preview.summary.iconLabels,3);
  assert.equal(names.localName(ability),'');
  await receiver.importData(exported,'merge',preview.token);
  function checkTransferred(device, operatorName) {
    for (const [entry, translation, kind, iconId] of entries) {
      const expected=entry.id===operator.id ? operatorName : translation;
      library(device,kind,entry.side);
      for (const term of [expected,entry.name]) assert.equal(label(device,iconId,term),expected);
      device.click('annotations-close');
    }
  }
  checkTransferred(destination,entries[0][1]);
  const cold=await runtime(destination.storage(),opts);opened.push(cold);
  await cold.until(()=>cold.win.MobileAnnotationCatalog.operators.some(x=>x.id===operator.id));
  checkTransferred(cold,entries[0][1]);
  cases.push('An exported tactical backup alone transfers Noor, Horus Lance Launcher and equipment names to a fresh profile. The library finds each Chinese and English name before and after offline restart.');
  names.save(operator,'本机努尔'); names.save(ability,null);
  const stale=await receiver.planImport(exported,'merge');
  names.save(operator,'本机诺尔');
  await assert.rejects(receiver.importData(exported,'merge',stale.token),e=>e.code==='BACKUP_PREVIEW_STALE');
  const current=await receiver.planImport(exported,'merge');
  await receiver.importData(exported,'merge',current.token);
  checkTransferred(destination,'本机诺尔');
  cases.push('Merge retains an existing local Noor name and restores the missing skill name. Editing a label after preview requires a fresh confirmation.');
  const legacy=JSON.parse(exported);delete legacy.iconLabels;
  await receiver.importData(legacy,'replace');
  assert.equal(names.localName(operator),'本机诺尔');
  const bad=Object.assign({},legacy,{iconLabels:{'op-noor':42}});
  await assert.rejects(receiver.planImport(bad,'merge'),/译名/);
  const other={id:'op-doc'};names.save(other,'原有干员名');
  await receiver.importData(exported,'replace');
  assert.equal(names.localName(other),'原有干员名');
  assert.equal(names.localName(operator),entries[0][1]);
  const shared=await receiver.exportPlan('bank',null);
  assert.ok(!JSON.stringify(shared).includes('iconLabels'));
  cases.push('Old backups leave global names intact, malformed names are rejected, explicit overwrite affects only incoming IDs, and single-plan sharing excludes the private dictionary.');
  let intent=null, interrupt=true;
  const fault=backupService(destination,{get:async()=>intent,put:async value=>{intent=clone(value);},
    clear:async()=>{if(interrupt){interrupt=false;throw Error('injected journal error');}intent=null;}});
  names.save(operator,'恢复前旧名'); names.save(ability,null);
  await assert.rejects(fault.importData(exported,'replace'),/已还原/);
  assert.equal(intent,null);
  assert.equal(names.localName(operator),'恢复前旧名');
  assert.equal(names.localName(ability),'');
  assert.equal(names.localName(other),'原有干员名');
  cases.push('A failure after committing names restores the original dictionary along with tactical data and removes imported labels that were absent before.');

}
run().catch(error => { console.error(error); process.exitCode = 1; });
