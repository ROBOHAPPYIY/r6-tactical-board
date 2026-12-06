'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const web = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? path.join(__dirname, '../mobile-app/web') : path.resolve(__dirname, '../../web');
const plain = value => JSON.parse(JSON.stringify(value)), near = (a,b,label='') => assert.ok(Math.abs(a-b)<1e-6,`${label}: ${a} != ${b}`);
async function run() {
  const r = await fixture(), e = r.engine, cases=[];
  try {
    // JSDOM has no layout engine. These rectangles explicitly model the dock's
    // reserved-space contract; CSSOM assertions below separately check its CSS.
    const originalRect = r.win.HTMLElement.prototype.getBoundingClientRect;
    const rect = (left,top,width,height)=>({left,top,width,height});
    const dock = ()=>r.app.dataset.annotationPanelMode==='library' && r.app.classList.contains('annotations-panel-open') && !r.app.classList.contains('portrait-ui');
    const dockHeight = ()=>r.app.dataset.annotationLibraryCollapsed==='true'?46:r.app.dataset.annotationLibraryExpanded==='true'?170:112;
    const stageRect=()=>{
      if(!dock()) return originalRect.call(r.byId('map-stage'));
      return rect(0,0,r.win.innerWidth,Math.max(1,r.win.innerHeight-66-dockHeight()));
    };
    r.win.HTMLElement.prototype.getBoundingClientRect=function(){
      if(!dock()) return originalRect.call(this);
      if(this.id==='map-stage')return stageRect();
      if(this.id==='annotations-panel')return rect(0,r.win.innerHeight-66-dockHeight(),r.win.innerWidth,dockHeight());
      if(/^(map-left|map-right|left-pane|right-pane)$/.test(this.id)){
        const s=stageRect(), second=/right/.test(this.id),split=!r.byId('right-pane').hidden;
        if(second&&!split)return rect(0,0,0,0);
        return rect(s.left+(second?s.width/2:0),s.top,split?s.width/2:s.width,s.height);
      }
      return originalRect.call(this);
    };
    for(const file of ['mobile.css','portrait.css','global-settings.css','product-clarity.css','annotation-dock.css']) if(fs.existsSync(path.join(web,file))){const style=r.doc.createElement('style');style.textContent=fs.readFileSync(path.join(web,file),'utf8');r.doc.head.appendChild(style);}
    const getStyle=node=>r.win.getComputedStyle(node), top=r.doc.querySelector('.top-actions');
    function declaredTouch(selector){let value='';for(const sheet of r.doc.styleSheets)for(const rule of sheet.cssRules)if(rule.selectorText===selector&&rule.style.getPropertyValue('touch-action'))value=rule.style.getPropertyValue('touch-action');return value;}
    const columns=getStyle(top).gridTemplateColumns;
    assert.equal(getStyle(top).display,'flex');assert.equal(top.getAttribute('aria-label'),'战术工具'); assert.match(getStyle(r.byId('topbar')).gridTemplateColumns,/minmax\(0,1fr\)/);
    r.byId('map-name').textContent='一张非常非常长的地图标题与自定义备注ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    r.byId('annotation-icon-count').textContent='180';r.byId('annotation-red-count').textContent='200';
    assert.equal(getStyle(top).gridTemplateColumns,columns); assert.equal(getStyle(r.byId('map-name')).whiteSpace,'normal');
    assert.equal(getStyle(r.byId('global-settings-open')).width,'44px');
    cases.push('grouped landscape control targets remain unchanged with an overlong map title and large split counts; title wrapping and a fixed settings target are present in production CSSOM');

    r.click('compare-button'); await e.flushDrawings();await e.flushAnnotations();await r.settle();e.fit();
    const c=e.getState();Object.assign(c,{scale:1.8,angle:21,x:-23,y:15});e.restoreState(c);
    const anchor=r.center(),pixels=r.effective();
    r.click('marker-button');await r.settle();
    assert.equal(r.app.dataset.annotationPanelMode,'library'); assert.equal(e.getState().split,true);
    assert.equal(r.byId('map-left').getBoundingClientRect().width,422);assert.equal(getStyle(r.byId('map-stage')).right,'0px');
    const panel=r.byId('annotations-panel').getBoundingClientRect(),stage=stageRect();assert.equal(stage.top+stage.height,panel.top);assert.equal(dockHeight(),112);assert.equal(stage.height,212);assert.equal(getStyle(r.byId('annotation-tabs')).display,'none');
    r.center().forEach((v,i)=>near(v,anchor[i]));near(r.effective(),pixels);
    cases.push('opening a landscape library preserves both 422px panes and reserves its own bottom space without map overlap, automatic single-pane switching, camera drift or pixel-scale change');

    const continuous=r.byId('annotation-continuous');continuous.checked=true;continuous.dispatchEvent(new r.win.Event('change',{bubbles:true}));
    r.click('annotation-library-filters');assert.equal(dockHeight(),170);assert.equal(r.byId('annotation-library-filters').getAttribute('aria-expanded'),'true');r.doc.querySelector('#annotation-tabs [data-category="equipment"]').click();
    const drone=r.byId('annotation-items').querySelector('[data-item-id="equipment-attack-drone"]');assert(drone);r.byId('annotation-items').scrollLeft=150;drone.click();assert.equal(r.byId('annotation-items').scrollLeft,150);
    assert.equal(r.byId('annotations-panel').hidden,false);assert.equal(e.getState().annotations.itemId,'equipment-attack-drone');
    const count=e.getState().annotations.count, p=r.center();r.stroke(0,[[p[0],p[1]]]);assert.equal(e.getState().annotations.count,count+1);assert.equal(r.byId('annotations-panel').hidden,false);
    r.click('annotation-library-filters');assert.equal(dockHeight(),112);assert.equal(r.byId('annotation-library-filters').getAttribute('aria-expanded'),'false');cases.push('classification/search expands only on demand; continuous selection retains its horizontal scroll and the next map tap places the chosen item, then closing filters restores the low dock');

    const beforeFold=plain(await e.getAnnotationFloorSnapshot(e.getState().leftFloor)),foldAnchor=r.center(),foldPixels=r.effective();
    r.click('annotation-library-collapse');assert.equal(r.app.dataset.annotationLibraryCollapsed,'true');assert.equal(dockHeight(),46);
    assert.equal(r.byId('annotation-library-collapse').getAttribute('aria-expanded'),'false');assert.equal(getStyle(r.byId('annotation-library')).display,'none');
    r.center().forEach((v,i)=>near(v,foldAnchor[i]));near(r.effective(),foldPixels);assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(e.getState().leftFloor)),beforeFold);
    assert.equal(e.getState().split,true);assert.equal(e.getState().annotations.mode,'place');
    const rightCount=(await e.getAnnotationFloorSnapshot(e.getState().rightFloor)).records.length;const next=r.center();r.stroke(1,[[next[0]+.01,next[1]+.01]]);assert.equal((await e.getAnnotationFloorSnapshot(e.getState().rightFloor)).records.length,rightCount+1);
    cases.push('manual folding leaves a 46px quick strip with 44px controls, preserves selected tool, formal annotations, map center and scale, and accepts the next opposite-pane placement immediately');

    r.click('annotation-library-collapse');assert.equal(r.app.dataset.annotationLibraryCollapsed,'false');assert.equal(r.byId('annotation-library-collapse').getAttribute('aria-expanded'),'true');
    assert.equal(getStyle(r.byId('annotation-items')).gridAutoFlow,'column');assert.equal(getStyle(r.byId('annotation-items')).overflowX,'auto');assert.equal(declaredTouch('#app:not(.portrait-ui)[data-annotation-panel-mode="library"] .annotations-panel'),'auto');assert.equal(declaredTouch('#app:not(.portrait-ui)[data-annotation-panel-mode="library"] .annotation-items'),'pan-x');
    r.click('annotation-settings-toggle');assert.equal(r.byId('annotation-settings').hidden,false);assert.equal(getStyle(r.byId('annotation-tabs')).display,'none');assert.equal(stageRect().width,844);
    r.click('annotation-settings-toggle');assert.equal(r.byId('annotation-settings').hidden,true);assert.equal(getStyle(r.byId('annotation-tabs')).display,'none');assert.equal(dockHeight(),112);
    cases.push('expanding restores the one-row horizontally scrollable icon grid; placement options temporarily expand the dock and closing them restores 112px without taking map width');

    // Select a placed record through its supported engine selection path.
    e.setAnnotationMode(false);r.click('annotations-close');const records=(await e.getAnnotationFloorSnapshot(e.getState().leftFloor)).records;
    const selected=records.at(-1);assert(selected);e.fit();const screen=r.screen(0,selected.x,selected.y);r.fire(r.byId('map-left'),'pointerdown',44001,screen);await new Promise(resolve=>setTimeout(resolve,600));r.fire(r.byId('map-stage'),'pointerup',44001,screen);await r.settle();
    assert(e.getState().annotations.selectedRecord);r.click('annotation-properties');await r.settle();assert.equal(r.app.dataset.annotationPanelMode,'properties');assert.equal(r.byId('annotation-property-form').hidden,false);assert.equal(r.byId('annotation-library-collapse').hidden,true);
    const note=r.byId('annotation-note');note.value='dock draft';note.dispatchEvent(new r.win.Event('input',{bubbles:true}));
    r.click('annotation-properties-cancel');assert.equal(e.getState().annotations.propertyPreview,false);
    assert.equal((await e.getAnnotationFloorSnapshot(e.getState().leftFloor)).records.find(record=>record.id===selected.id).note||'','');
    cases.push('long-press still selects without opening a form; explicit properties use the tall form rather than the compact library, and cancelling a live draft leaves formal data untouched');

    r.click('marker-button');r.click('annotation-library-collapse');await r.orient(true);assert.equal(r.app.dataset.layout,'portrait');
    assert.equal(getStyle(r.byId('marker-count')).position,'static');assert.equal(getStyle(r.byId('marker-count')).order,'-1');assert.equal(getStyle(r.byId('marker-button').querySelector('.marker-icon')).display,'none');
    assert.equal(getStyle(r.byId('annotation-library-collapse')).display,'none');assert.notEqual(getStyle(r.byId('annotation-library')).display,'none');
    assert.equal(getStyle(r.byId('map-stage')).right,'0px');assert.equal(r.byId('annotations-panel').hidden,false);
    r.click('annotations-close');await r.settle();assert.equal(r.app.style.getPropertyValue('--portrait-sheet-actual-height'),'');
    await r.orient(false);r.click('marker-button');assert.equal(r.app.dataset.annotationLibraryCollapsed,'false');r.click('annotations-close');await r.settle();
    assert.equal(r.errors.length,0);assert.equal(r.active(),null);
    cases.push('portrait keeps its existing full-width bottom sheet and ignores landscape folding; returning to landscape and explicitly reopening expands the library and leaves no outstanding public layout transaction');

    e.setAnnotationMode(false);e.setMarkerMode(false);const oldX=e.getState().x;const end=r.center();r.stroke(0,[[end[0]-.01,end[1]],[end[0]+.01,end[1]]]);assert.notEqual(e.getState().x,oldX);
    cases.push('after closing, folding, changing orientation and cancelling properties, ordinary map dragging remains responsive');
    const report={pass:true,cases,scope:'Shipped DOM and scripts, real engine/cores/offline map with fake IndexedDB; dock pane geometry is explicitly simulated and CSSOM checked separately. No browser layout, phone touch, font rendering or animation smoothness claim.'};
    fs.writeFileSync(path.join(__dirname,'mobile-library-dock-regression.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
  }finally{await r.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});


