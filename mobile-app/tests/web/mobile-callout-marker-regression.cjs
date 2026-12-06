'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {fixture}=require('./mobile-v18-layout-integration-regression.cjs');

const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500">'
  +'<g id="Floor 1"><g id="1-txt"><text id="site"><tspan x="20" y="20">Site</tspan><tspan x="20" y="35">A</tspan></text><text>Future Hallway</text>'
  +'<text><tspan x="20" y="50">Unknown Deck</tspan><tspan x="20" y="65">Balcony</tspan></text></g>'
  +'<g id="1-ip"><text id="spawn"><tspan x="90" y="20">B</tspan><tspan x="90" y="35">Main Gate</tspan></text></g></g>'
  +'<g id="Floor 2"><g id="2-txt"><text>  FUTURE   HALLWAY </text><text>Unknown Deck Balcony</text></g></g></svg>';

(async()=>{
  const r=await fixture();
  try {
    const w=r.win,names=w.MobileMapCallouts,id='futuremarker';
    w.MobileMapUpdates.loadMap=async()=>svg;
    await r.engine.loadMap({id,name:'Future Marker Test',minFloorNumber:1,revision:1});
    const translated=r.engine.getMapCallouts().labels;
    assert.equal(translated.filter(row=>row.group==='calls' && names.normalizedName(row.name)==='future hallway').length,1);
    assert(translated.some(row=>row.group==='calls'&&row.name==='Site A'));
    assert(!translated.some(row=>row.name==='Site'));
    assert(translated.some(row=>row.group==='spawns'&&row.name==='Main Gate'));
    assert(!translated.some(row=>row.name==='B'));
    names.setCustom(id,'calls','Site A','甲点');
    names.setCustom(id,'calls','Future Hallway','未来走廊');
    names.setCustom(id,'spawns','Main Gate','正门');
    const first=r.engine.configureFloorSvg(1),second=r.engine.configureFloorSvg(2);
    const spawns=[...first.querySelectorAll('[id$="-spawn"] tspan')].map(x=>x.textContent);
    assert.deepEqual(spawns,['B','正门']);
    assert.equal(first.querySelector('[id$="-site"]').textContent,'甲点');
    assert([...first.querySelectorAll('text')].some(x=>x.textContent.trim()==='未来走廊'));
    assert([...second.querySelectorAll('text')].some(x=>x.textContent.trim()==='未来走廊'));
    const mixed=r.engine.getMapCallouts().labels.find(x=>x.name==='Unknown Deck Balcony');
    assert(mixed.partial);assert.equal(mixed.translation,'Unknown Deck阳台');
    assert([...second.querySelectorAll('text')].some(x=>x.textContent.trim()===mixed.translation));
    r.byId('callout-editor').open=true;await r.settle();
    const selector=r.byId('callout-select'), options=[...selector.options];
    const mixedIndex=options.findIndex(x=>x.textContent.startsWith('Unknown Deck Balcony'));
    assert(mixedIndex>=0 && mixedIndex<options.findIndex(x=>x.textContent.startsWith('Site A')));
    selector.selectedIndex=mixedIndex;selector.dispatchEvent(new w.Event('change'));
    assert.match(r.byId('callout-status').textContent,/部分文字仍为原文/);
    const duplicateIndex=[...selector.options].findIndex(x=>x.textContent.includes('未来走廊'));
    assert(duplicateIndex>=0);
    selector.selectedIndex=duplicateIndex;selector.dispatchEvent(new w.Event('change'));
    const input=r.byId('callout-name');input.value='自己的未来走廊';input.dispatchEvent(new w.Event('input'));
    r.click('callout-save');
    assert.match(selector.selectedOptions[0].textContent,/自己的未来走廊/);
    fs.writeFileSync(path.join(__dirname,'mobile-callout-marker-regression.json'),JSON.stringify({pass:true,cases:[
      'Room suffix letters stay part of a complete editable room name, while spawn markers retain their own letter and coordinates.',
      'Names differing only in spacing or case share one UI row and one custom translation across floors.',
      'Partially translated multiline names retain their display text and are prioritized for completion in the editor.',
      'A one-line layout on another floor reuses the same callout translation as the multiline layout.'
    ]},null,2));
  } finally { await r.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
