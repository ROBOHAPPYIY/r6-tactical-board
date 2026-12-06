'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const output = fs.existsSync(path.join(__dirname,'../mobile-app/web')) ? __dirname : path.resolve(__dirname,'../../../work');
const plain = value => JSON.parse(JSON.stringify(value));
async function run() {
  const r = await fixture(), e=r.engine, n=r.byId, cases=[];
  const catalog=r.win.MobileAnnotationCatalog;
  const button = selector => { const b=r.doc.querySelector(selector);assert.ok(b,selector);b.click();return b; };
  const category = value => button('#annotation-tabs [data-category="'+value+'"]');
  const side = value => button('#annotation-sides [data-side="'+value+'"]');
  const query = value => { n('annotation-search').value=value;n('annotation-search').dispatchEvent(new r.win.Event('input',{bubbles:true})); };
  const pick = id => button('#annotation-items [data-item-id="'+id+'"]');
  const visibleIds = () => [...n('annotation-items').querySelectorAll('[data-item-id]')].map(b=>b.dataset.itemId);
  const continuous = value => { n('annotation-continuous').checked=value;n('annotation-continuous').dispatchEvent(new r.win.Event('change',{bubbles:true})); };
  const snapshot = async () => plain(await e.getAnnotationFloorSnapshot(e.getState().leftFloor));
  let placements=0;
  const tap = () => {const p=r.center(),slot=placements++;r.stroke(0,[[p[0]+(slot%3-1)*.14,p[1]+(Math.floor(slot/3)%2? .13 : -.13)]]);};
  try {
    r.click('marker-button');category('operator');side('attack');query('evil eye');
    assert.deepEqual(visibleIds(),['ability-maestro-evil-eye']);assert.equal(n('annotation-empty').hidden,true);
    assert.match(n('annotations-title').textContent,/其他分类或阵营/);
    assert.match(n('annotation-search').getAttribute('aria-label'),/进攻方.*干员.*无匹配.*全部图标/);
    assert.equal(n('annotation-search-scope').getAttribute('aria-pressed'),'false');
    assert.equal(n('annotation-sides').hidden,false);
    cases.push('a local miss immediately lists the eligible opposite-side gadget and describes the scope without changing the selected category or side');

    r.click('annotation-search-scope');
    assert(visibleIds().includes('ability-maestro-evil-eye'));
    const evil=n('annotation-items').querySelector('[data-item-id="ability-maestro-evil-eye"]');
    assert.match(evil.textContent,/守.*技能.*Maestro|守.*技能.*邪眼|守.*技能/);
    assert.match(evil.getAttribute('aria-label'),/守.*技能/);
    assert.equal(n('annotation-search').value,'evil eye');assert.equal(n('annotation-sides').hidden,true);
    assert.equal(n('annotation-search-scope').getAttribute('aria-pressed'),'true');
    r.click('annotation-search-scope');assert.deepEqual(visibleIds(),['ability-maestro-evil-eye']);assert.equal(n('annotation-search').value,'evil eye');
    cases.push('all-icons results include an opposite-side dedicated ability with visible and accessible type/side metadata, and returning to the original scope keeps the keyword');

    category('ability');side('defense');assert.equal(n('annotation-search').value,'evil eye');
    assert.deepEqual(visibleIds(),['ability-maestro-evil-eye']);
    assert.doesNotMatch(n('annotations-title').textContent,/其他分类/);
    query('Maestro');assert(visibleIds().includes('op-maestro'));pick('op-maestro');assert(visibleIds().includes('ability-maestro-evil-eye'));
    assert.equal(n('annotation-back').hidden,false);r.click('annotation-back');
    query('Brava');r.click('annotation-search-scope');
    assert(visibleIds().some(id=>catalog.items.find(item=>item.id===id)?.kind==='operator'));
    assert(visibleIds().some(id=>catalog.items.find(item=>item.id===id)?.kind==='ability'));
    query('');assert.equal(n('annotation-search-scope').hidden,true);assert.equal(n('annotation-sides').hidden,false);
    cases.push('manual category/side changes retain search text, the dedicated-ability submenu still opens normally, and a global operator-name search can find both the operator and their abilities');

    category('equipment');side('attack');
    n('annotation-owner').value='op-ash';n('annotation-owner').dispatchEvent(new r.win.Event('change',{bubbles:true}));
    const defender=catalog.items.find(item=>item.kind==='equipment'&&item.side==='defense');assert.ok(defender);
    query(defender.id);continuous(true);pick(defender.id);tap();tap();
    let records=(await snapshot()).records;
    assert.equal(records.length,2);assert(records.every(record=>record.itemId===defender.id&&record.owner===null));
    assert.equal(n('annotations-panel').hidden,false);assert.equal(e.getState().annotations.mode,'place');
    const firstRatio=records[0].sizeRatio;e.zoom(1.3);assert.equal((await snapshot()).records[0].sizeRatio,firstRatio);
    cases.push('opposite-side fallback equipment does not inherit an attack owner, keeps continuous placement open, and retains independent stored map-scaled sizes');

    query('drone');pick('equipment-attack-drone');tap();
    records=(await snapshot()).records;assert.equal(records.length,3);assert.equal(records.at(-1).itemId,'equipment-attack-drone');
    const recent=JSON.parse(r.win.localStorage.getItem('r6calls.mobile.annotationLibrary.v1')).recent;
    assert(recent.includes(defender.id)&&recent.includes('equipment-attack-drone'));assert(recent.length<=12);
    query('');category('recent');assert(visibleIds().includes(defender.id));assert(visibleIds().includes('equipment-attack-drone'));
    cases.push('switching global results between continuous placements preserves earlier records and the existing recent-twelve catalog preferences');

    continuous(false);query('');category('equipment');side('attack');pick('equipment-attack-drone');tap();
    const before=(await snapshot()).records.at(-1);r.click('annotation-properties');
    n('annotation-note').value='retain note';n('annotation-note').dispatchEvent(new r.win.Event('input',{bubbles:true}));
    n('annotation-property-form').dispatchEvent(new r.win.Event('submit',{bubbles:true,cancelable:true}));
    r.click('annotation-replace');query('structure');r.click('annotation-search-scope');
    assert.equal(visibleIds().length,0);assert.match(n('annotation-empty').textContent,/全部点位图标/);
    query(defender.id);pick(defender.id);
    const after=(await snapshot()).records.find(record=>record.id===before.id);
    assert.equal(after.itemId,defender.id);assert.equal(after.note,'retain note');
    for(const key of ['id','x','y','sizeRatio'])assert.equal(after[key],before[key]);
    assert.equal(n('annotations-panel').hidden,true);
    cases.push('global replacement excludes structures for point icons and preserves stable instance, position, size and committed attributes when replacing with an opposite-side item');

    r.click('annotation-choose');query('');category('equipment');side('defense');pick('structure-reinforce');
    const p=r.center();r.stroke(0,[[p[0]-.01,p[1]]]);r.stroke(0,[[p[0]+.01,p[1]]]);
    const structure=(await snapshot()).records.at(-1);assert.equal(structure.itemId,'structure-reinforce');
    r.click('annotation-replace');query('drone');r.click('annotation-search-scope');assert.equal(visibleIds().length,0);
    query('structure');assert(visibleIds().length>0);assert(visibleIds().every(id=>!!catalog.items.find(item=>item.id===id).structure));
    r.click('annotations-close');
    cases.push('global replacement of an existing two-endpoint structure remains restricted to other structures even if the query names a point item');

    r.click('annotation-choose');query('');category('ability');side('attack');pick('op-brava');pick('capture-device');
    query('evil eye');assert.match(n('annotations-title').textContent,/手动接管.*跨分类/);
    assert(visibleIds().includes('ability-maestro-evil-eye'));assert(visibleIds().every(id=>{
      const item=catalog.items.find(item=>item.id===id);return item.side==='defense'&&['ability','equipment'].includes(item.kind)&&!item.structure;
    }));
    query('structure');assert.equal(visibleIds().length,0);query('drone');assert.equal(visibleIds().length,0);
    query('evil eye');pick('ability-maestro-evil-eye');tap();
    const hacked=(await snapshot()).records.at(-1);assert.equal(hacked.owner,'op-maestro');assert.equal(hacked.source,'Brava');assert.equal(hacked.controllerSide,'attack');
    cases.push('all-search inside the Brava manual preset expands only across defensive devices, rejects structures/attack drones and retains Maestro ownership with Brava control attributes');

    r.click('annotation-choose');query('');category('operator');side('attack');
    const original=catalog.items.find(item=>item.kind==='operator'&&item.side==='attack');
    const extra={...original,id:'operator-ux-new-arrival',name:'UX New Arrival',nameZh:'新加入干员图标'};
    r.win.MobileAnnotationCatalog={...catalog,items:catalog.items.concat([extra])};
    r.win.dispatchEvent(new r.win.CustomEvent('r6-annotation-catalog-change',{detail:{revision:'ux-test'}}));
    query('新加入');r.click('annotation-search-scope');assert(visibleIds().includes(extra.id));
    query('does-not-exist');assert.equal(n('annotation-empty').hidden,false);assert.match(n('annotation-empty').textContent,/全部图标.*does-not-exist/);
    cases.push('a compatible runtime catalog refresh participates in global Chinese search and a genuinely empty global result states its scope without a redundant all-search action');

    await r.orient(true);query('drone');assert(visibleIds().includes('equipment-attack-drone'));assert.equal(n('annotation-search').value,'drone');
    assert.equal(n('annotation-search-scope').getAttribute('aria-pressed'),'true');
    r.click('annotation-search-scope');assert.equal(n('annotation-search').value,'drone');
    assert.deepEqual(r.errors,[]);
    cases.push('orientation changes preserve the explicit catalog search scope/keyword and the same original controls remain usable with no page error');
    query('');category('ability');side('defense');pick('op-doc');continuous(true);
    const oldSkill='ability-doc-stim-pistol', newSkill='ability-doc-e-heal-monitor';
    pick(oldSkill);const at=r.center();r.stroke(0,[[at[0]+.05,at[1]+.04]]);
    const saved=(await snapshot()).records.find(record=>record.itemId===oldSkill);
    assert.ok(saved);
    const old=catalog.items.find(x=>x.id===oldSkill);
    const currentCatalog=r.win.MobileAnnotationCatalog;
    const revised={...currentCatalog,items:currentCatalog.items.map(x=>x.id===oldSkill?{...x,retired:true}:x)
      .concat([{...old,id:newSkill,name:'E-HEAL Monitor',nameZh:'E-HEAL Monitor'}])};
    const validator=require(path.join(__dirname,'../mobile-app/web/catalog-updates.js')).create(r.win);
    r.win.MobileAnnotationCatalog=validator.validate(revised);
    r.win.dispatchEvent(new r.win.CustomEvent('r6-annotation-catalog-change'));
    assert.deepEqual(visibleIds(),[newSkill]);assert.equal(e.getState().annotations.mode,'edit');
    assert.equal(e.chooseAnnotation(oldSkill),false);
    category('recent');assert(!visibleIds().includes(oldSkill));
    query('Stim Pistol');r.click('annotation-search-scope');assert(!visibleIds().includes(oldSkill));
    query('E-HEAL Monitor');assert(visibleIds().includes(newSkill));
    const floor=await snapshot();
    assert.deepEqual(floor.records.find(x=>x.id===saved.id),saved);
    const layer=r.win.MobileMapAnnotations.renderExport({...floor,records:[saved]},r.doc,floor.coordinateSpace,{host:r.win,referenceWidth:1280});
    assert.equal(layer.querySelector('image').getAttribute('href'),old.icon);
    cases.push('Doc rework removes the retired skill from the picker, recent and global search and exits continuous placement; the saved point and its exported icon survive intact');
    query('');category('operator');side('attack');
    for(const [term,id] of [['ADS','ability-jager-active-defense'],['a.d.s.','ability-jager-active-defense'],['主动防御系统','ability-jager-active-defense'],['铁墙','structure-reinforce'],['加固墙','structure-reinforce'],['木板','structure-barricade'],['封窗板','structure-barricade']]){
      query(term);assert.deepEqual(visibleIds(),[id],term);
      assert.match(n('annotations-title').textContent,/其他分类或阵营/);
    }
    query('Ash');assert(visibleIds().includes('operator-ash'));
    assert(!visibleIds().some(id=>id.startsWith('ability-')));
    assert.doesNotMatch(n('annotations-title').textContent,/其他分类/);
    cases.push('ADS in either case or dotted form, Chinese equipment aliases and structure nicknames resolve from the opposite side. A matching local query restores the original filter immediately.');

    query('ADS');const active=r.win.MobileAnnotationCatalog, adsId='ability-jager-active-defense';
    const ads=active.items.find(item=>item.id===adsId);
    assert.match(n('annotation-items').textContent,/主动防御系统/);
    r.win.MobileAnnotationCatalog=validator.validate({...active,items:active.items.map(item=>item.id===adsId?{...item,nameZh:'资源提供的新中文名'}:item)});
    r.win.dispatchEvent(new r.win.CustomEvent('r6-annotation-catalog-change'));
    assert.match(n('annotation-items').textContent,/资源提供的新中文名/);assert.doesNotMatch(n('annotation-items').textContent,/主动防御系统/);
    const next={...active,items:active.items.map(item=>item.id===adsId?{...item,retired:true}:item)
      .concat([{...ads,id:'ability-jager-new-device',name:'Example New Device',nameZh:'新型测试装置'}])};
    r.win.MobileAnnotationCatalog=validator.validate(next);
    r.win.dispatchEvent(new r.win.CustomEvent('r6-annotation-catalog-change'));
    assert.deepEqual(visibleIds(),[]);assert.match(n('annotation-empty').textContent,/全部图标.*ADS/);
    query('新型测试');assert.deepEqual(visibleIds(),['ability-jager-new-device']);
    assert.deepEqual(r.errors,[]);
    cases.push('refresh while typing removes a retired aliased item immediately; its replacement is found across categories by its own downloaded name');
    const report={pass:true,cases,scope:'Shipped production page/controller/engine and actual Bank SVG in JSDOM. Pointer geometry, orientation, IndexedDB and injected compatible catalog refresh are doubles. No device touch, visual layout, real website update or phone acceptance.'};
    fs.writeFileSync(path.join(output,'mobile-ux-icon-search-regression.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  } finally { await r.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
