'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./mobile-v18-layout-integration-regression.cjs');
(async()=>{
  const r=await fixture({storage:{'r6calls.mobile.v1':JSON.stringify({version:1,currentMap:'tower',views:{}})}});
  const {byId,win,engine,doc}=r, cases=[];
  const input=byId('callout-query'),results=byId('callout-results');
  const shown=()=>[...results.querySelectorAll('button')].filter(button=>button.querySelector('span'));
  const more=()=>[...results.querySelectorAll('button')].find(button=>!button.querySelector('span'));
  const status=()=>byId('callout-search-status').textContent;
  function open(){r.click('callout-search-open');}
  function type(value,composing=false){
    input.value=value;input.dispatchEvent(new win.InputEvent('input',{bubbles:true,isComposing:composing}));
  }
  function key(node,name){node.dispatchEvent(new win.KeyboardEvent('keydown',{key:name,bubbles:true,cancelable:true}));}
  try{
    assert.equal(engine.getState().mapId,'tower');
    open();type('侧');
    const original=shown(),previous=more();
    assert.equal(original.length,30);assert.equal(status(),'共 42 个位置，已显示 30 个');
    original[29].focus();key(original[29],'ArrowDown');assert.equal(doc.activeElement,previous);
    previous.click();
    assert.equal(shown().length,42);assert.equal(status(),'共 42 个位置');assert(!more());
    assert(original.every((node,i)=>shown()[i]===node));assert.equal(doc.activeElement,shown()[30]);
    key(doc.activeElement,'ArrowUp');assert.equal(doc.activeElement,original[29]);
    previous.click();assert.equal(shown().length,42);
    cases.push('The 42 real Tower positions append in place with total and displayed counts, preserved buttons and focus moving to the first new match.');

    const normalOrder=shown().map(node=>node.textContent);
    const nativeSort=win.Array.prototype.sort;
    try {
      // Exercise a WebView sort that reverses ties instead of preserving them.
      win.Array.prototype.sort=function(compare){
        if (!compare || this.length!==normalOrder.length) return nativeSort.call(this,compare);
        const positions=new Map(this.map((item,index)=>[item,index]));
        return nativeSort.call(this,(a,b)=>compare(a,b) || positions.get(b)-positions.get(a));
      };
      type('');type('侧');
      more().click();
      assert.deepEqual(shown().map(node=>node.textContent),normalOrder);
    } finally {win.Array.prototype.sort=nativeSort;}
    cases.push('The source occurrence index keeps exact, pane and floor ties deterministic, including across the page boundary.');

    const last=shown()[41];assert.match(last.textContent,/4F.*North Rappel/);
    const rect=()=>({x:80,y:80,width:38,height:12,left:80,top:80,right:118,bottom:92});
    win.SVGElement.prototype.getBoundingClientRect=rect;last.click();
    assert(byId('callout-search').hidden);assert.equal(engine.getState().leftFloor,4);
    assert(byId('map-left').querySelector('.callout-location-highlight'));
    assert.equal(doc.activeElement,byId('callout-search-open'));
    cases.push('The last item on page two uses the existing floor change, map highlight and return focus.');

    open();assert.equal(input.value,'');assert.equal(shown().length,0);
    type('侧');more().click();assert.equal(shown().length,42);
    input.focus();type('楼梯',true);assert.equal(shown().length,42);
    input.dispatchEvent(new win.CompositionEvent('compositionend',{bubbles:true}));
    await new Promise(resolve=>setTimeout(resolve,5));assert(shown().length>0 && shown().length<30);
    assert(shown().every(node=>node.textContent.includes('楼梯')));assert.equal(doc.activeElement,input);
    type('侧');assert.equal(shown().length,30);assert(more());
    const detached=more();type('zzznotfound');assert(!more());assert.equal(shown().length,0);
    detached.click();assert.equal(shown().length,0);
    type('侧');more().click();r.click('callout-search-open');r.click('callout-search-open');
    assert.equal(input.value,'');type('侧');assert.equal(shown().length,30);
    cases.push('Input method composition, query changes and close/reopen reset pagination without reusing detached controls.');

    input.dispatchEvent(new win.CompositionEvent('compositionstart',{bubbles:true}));
    type('楼梯',true);
    const stale=shown()[0];
    key(input,'Enter');
    assert(!byId('callout-search').hidden,'An IME key without an isComposing flag located an old result');
    input.dispatchEvent(new win.CompositionEvent('compositionend',{bubbles:true}));
    key(input,'ArrowDown');
    assert.notEqual(doc.activeElement,stale,'ArrowDown focused a result from before the IME commit');
    assert.match(doc.activeElement.textContent,/楼梯/);
    const committed=doc.activeElement;
    type('楼梯');
    await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(doc.activeElement,committed);
    cases.push('An unflagged key while the IME is active cannot use stale results. ArrowDown immediately after commit uses the new query.');

    input.focus();type('侧');more().click();
    const expanded=shown()[30];
    type('  侧  ');
    assert.equal(shown().length,42);
    assert.equal(doc.activeElement,expanded);
    cases.push('Equivalent input events preserve all expanded buttons and current focus.');
    type('');type('侧');

    input.focus();
    input.dispatchEvent(new win.CompositionEvent('compositionstart',{bubbles:true}));
    type('北',true);
    input.blur();
    input.focus();
    type('出生点');
    assert(shown().length && shown().every(node=>node.textContent.includes('出生点')));
    cases.push('Focus loss recovers a search when the input method omitted compositionend.');
    type('侧');

    const first=shown()[0];
    let chosen=false;
    first.addEventListener('click',()=>{chosen=true;},{once:true});
    input.focus();key(input,'Enter');
    assert(chosen);assert(byId('callout-search').hidden);
    assert(byId('map-left').querySelector('.callout-location-highlight'));
    cases.push('Enter in the query locates its first real position even while the more button is present.');

    open();
    type('East Stairs');
    assert.deepEqual(shown().map(node=>node.querySelector('small').textContent.slice(0,2)).sort(), ['1F','2F']);
    type('1F East Stairs');
    assert.equal(shown().length,1);
    assert.match(shown()[0].textContent,/1F.*East Stairs/);
    for (const query of ['4楼 North Rappel','4F: North Rappel']) {
      type(query);
      assert.equal(shown().length,2);
      assert(shown().every(node=>node.textContent.includes('4F')));
    }
    type('4F 出生点');
    assert.equal(shown().length,2);
    assert(shown().every(node=>node.textContent.includes('4F · 出生点')));
    cases.push('Floor prefixes find only the intended Tower floor and are compatible with the spawn filter.');

    if(!byId('callout-search').hidden)r.win.mobileApp.handleBack();
    r.click('map-switch');
    const card=[...byId('map-grid').querySelectorAll('.map-card')].find(b=>b.querySelector('img').src.endsWith('/fortress.webp'));
    card.click();await r.settle();assert.equal(engine.getState().mapId,'fortress');
    doc.dispatchEvent(new win.KeyboardEvent('keydown',{key:'/',bubbles:true,cancelable:true}));
    assert.equal(doc.activeElement,input);type('a');
    for(const size of [30,60,90]){
      const buttons=shown();assert.equal(buttons.length,size);
      assert.equal(status(),'共 120 个位置，已显示 '+size+' 个');
      more().click();assert(buttons.every((node,i)=>node===shown()[i]));assert.equal(doc.activeElement,shown()[size]);
    }
    assert.equal(shown().length,120);assert(!more());assert.equal(status(),'共 120 个位置');
    cases.push('The existing slash shortcut opens Fortress search, and a 120-position query stops after four pages of 30.');
  } finally {await r.close();}
  fs.writeFileSync(path.join(__dirname,'mobile-callout-pagination-regression.json'),JSON.stringify({pass:true,cases},null,2)+'\n');
})().catch(err=>{console.error(err);process.exitCode=1;});
