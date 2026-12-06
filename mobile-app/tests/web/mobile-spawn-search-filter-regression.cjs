'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const {fixture}=require('./mobile-v18-layout-integration-regression.cjs');

(async()=>{
  const r=await fixture(), {engine,win,byId}=r, cases=[];
  const query=byId('callout-query'), results=byId('callout-results');
  const key=(element,value,options={})=>{
    const event=new win.KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true,...options});
    element.dispatchEvent(event);
    return event;
  };
  function input(el,value,composing=false){
    el.value=value; el.dispatchEvent(new win.InputEvent('input',{bubbles:true,isComposing:composing}));
  }
  try {
    const bank=engine.getCalloutLocations().filter(row=>row.group==='spawns');
    assert.equal(bank.length,3);
    assert(bank.every(row=>row.shared && /[\u3400-\u9fff]/.test(row.translation)));
    assert.deepEqual(Array.from(bank,r=>r.name).sort(),['ALLEY','BOULEVARD','JEWELRY']);
    assert(key(r.doc.body,'/').defaultPrevented);
    assert.equal(r.doc.activeElement,query);
    input(query,'出生点');
    assert.equal(results.children.length,3);
    assert([...results.children].every(b=>b.textContent.includes('全图 · 出生点')));
    key(query,'ArrowDown'); assert.equal(r.doc.activeElement,results.children[0]);
    key(results.children[0],'ArrowDown'); assert.equal(r.doc.activeElement,results.children[1]);
    key(results.children[1],'ArrowUp'); key(results.children[0],'ArrowUp');
    assert.equal(r.doc.activeElement,query);
    assert(!key(query,'Enter',{isComposing:true}).defaultPrevented);
    assert(!byId('callout-search').hidden);
    assert(win.mobileApp.handleBack());
    cases.push('Bank has three named shared spawns, each listed once in Chinese. Slash opens the search and arrow keys move between the field and results without panning.');

    const src='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500">' +
      '<g id="bg-ip"><text id="whole-marker"><tspan>A</tspan><tspan id="shared-caption">Road Gate</tspan></text></g>'+
      '<g id="Floor 1"><g id="1-txt"><text>Storage</text></g><g id="1-ip"><text id="one-caption">Road Gate</text></g></g>'+
      '<g id="Floor 2"><g id="2-ip"><text id="two-caption">Road Gate</text></g></g>'+
      '<g id="Floor 2-strat"><g id="Floor 2"><g id="3-ip"><text>Strategy Only</text></g></g></g></svg>';
    win.MobileMapUpdates.loadMap=async()=>src;
    r.click('retry-map'); await r.settle();
    const words=win.MobileMapCallouts;
    words.setCustom('bank','spawns','Road Gate','道路大门');
    words.setCustom('bank','calls','Storage','储藏间');
    const rows=engine.getCalloutLocations(), globalSpawn=rows.find(row=>row.shared);
    assert(!rows.some(row=>/^(A|Strategy Only)$/.test(row.name)));
    assert.equal(rows.filter(row=>row.name==='Road Gate').length,3);
    win.SVGElement.prototype.getBoundingClientRect=function(){
      const id=this.id.replace(/^mobile-[01]-/,'');
      const coords={'shared-caption':[.23,.25],'one-caption':[.41,.40],'two-caption':[.72,.48]}[id];
      assert(coords,'Unexpected source text bounds: '+id);
      const [x,y]=r.screen(this.closest('#map-right')?1:0,...coords);
      return {left:x-18,top:y-8,width:36,height:16};
    };
    function centered(coords){ r.center().forEach((v,i)=>assert(Math.abs(v-coords[i])<1e-6)); }
    engine.setFloors(2,1);
    engine.setLayers({details:false});
    assert(engine.locateCallout(globalSpawn));
    centered([.23,.25]);
    assert.equal(engine.getState().leftFloor,2);
    const specific=rows.find(row=>!row.shared && row.group==='spawns' && row.floor===2);
    assert(engine.locateCallout(specific)); centered([.72,.48]);
    assert.equal(engine.getState().layers.details,false);
    cases.push('A shared spawn keeps the current floor and centers its caption independently of its letter marker. A same-named floor-specific spawn resolves to its own layer.');

    assert(key(r.doc.body,'f',{ctrlKey:true}).defaultPrevented);
    assert.equal(r.doc.activeElement,query);
    input(query,'道路大门');
    assert.equal(results.children.length,3);
    assert(key(query,'Enter').defaultPrevented);
    assert(byId('callout-search').hidden && byId('layers-panel').hidden);
    assert(byId('map-left').querySelector('.callout-location-highlight'));
    const inputKey=key(byId('callout-name'),'f',{ctrlKey:true});
    assert(!inputKey.defaultPrevented);
    cases.push('Ctrl+F opens map search and Enter locates the first match. IME confirmation and shortcuts in text inputs keep their native roles.');

    let scans=0;
    const getNames=engine.getMapCallouts.bind(engine);
    engine.getMapCallouts=()=>{scans++;return getNames();};
    byId('callout-editor').open=true; await r.settle();
    const field=byId('callout-filter'), select=byId('callout-select'), edit=byId('callout-name');
    const atOpen=scans;
    input(field,' ROAD   GATE ');
    assert.equal(select.options.length,1);
    assert.equal(edit.value,'道路大门');
    input(edit,'留给队友的大门');
    input(field,'储藏');
    assert.equal(select.options.length,2);
    assert(select.options[select.selectedIndex].textContent.startsWith('正在编辑'));
    assert.equal(edit.value,'留给队友的大门');
    assert.equal(scans,atOpen);
    r.click('callout-save');
    assert.equal(words.resolve('bank','spawns','Road Gate'),'留给队友的大门');
    assert.equal(select.options.length,1);
    assert.equal(edit.value,'储藏间');
    input(field,'no such room',true); assert.equal(select.options.length,1);
    field.dispatchEvent(new win.CompositionEvent('compositionend'));
    assert.equal(select.options.length,0); assert(edit.disabled); assert.match(byId('callout-status').textContent,/没有匹配/);
    input(field,''); assert.equal(select.options.length,2);
    cases.push('Chinese and English filters use cached rows; a dirty translation stays pinned until saved even when excluded by the filter. IME completion and empty results are handled.');
    assert.deepEqual(r.errors,[]);
    fs.writeFileSync(path.join(__dirname,'mobile-spawn-search-filter-regression.json'), JSON.stringify({pass:true,cases},null,2));
  } finally {await r.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
