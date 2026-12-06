'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{JSDOM}=require('jsdom');
const web=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?path.join(__dirname,'../mobile-app/web'):path.resolve(__dirname,'../../web');
const api=require(path.join(web,'reading-options.js')),cases=[];
function fixture(options={}){
 const dom=new JSDOM('<!doctype html><main id="map-stage" style="width:390px;height:600px" data-map="bank"><svg><path d="M0 0L1 1"/></svg></main><div id="help-dialog"><select id="help-text-scale"><option value="100">标准</option><option value="125">大字</option><option value="150">更大</option></select><span id="help-reading-status"></span></div>',{url:'https://appassets.androidplatform.net/assets/index.html'});
 const win=dom.window,doc=win.document,n=id=>doc.getElementById(id),flags={readError:!!options.readError,writeError:!!options.writeError},storage=win.localStorage;
 storage.setItem('r6calls.mobile.v1','untouched map view and markers');
 if(options.saved!==undefined)storage.setItem(api.STORAGE_KEY,typeof options.saved==='string'?options.saved:JSON.stringify(options.saved));
 const read=win.Storage.prototype.getItem,write=win.Storage.prototype.setItem;
 win.Storage.prototype.getItem=function(key){if(key===api.STORAGE_KEY&&flags.readError)throw Error('read denied');return read.call(this,key);};
 win.Storage.prototype.setItem=function(key,value){if(key===api.STORAGE_KEY&&flags.writeError)throw Error('quota');return write.call(this,key,value);};
 const ui=api.create({document:doc}),change=value=>{n('help-text-scale').value=String(value);n('help-text-scale').dispatchEvent(new win.Event('change',{bubbles:true}));};
 return{win,doc,n,flags,storage,ui,change,recreate(){ui.destroy();return api.create({document:doc});},close(){ui.destroy();win.close();}};
}
function run(){
 let r=fixture();try{
  assert.equal(r.n('help-text-scale').value,'100');assert.equal(r.n('help-dialog').style.getPropertyValue('--help-text-size'),'14px');assert.equal(r.storage.getItem(api.STORAGE_KEY),null);assert(!r.n('help-dialog').classList.contains('help-large-text'));
  const before=r.n('map-stage').outerHTML;r.change(125);assert.deepEqual(JSON.parse(r.storage.getItem(api.STORAGE_KEY)),{version:1,scale:125});assert.equal(r.n('help-dialog').style.getPropertyValue('--help-text-size'),'17.5px');assert(r.n('help-dialog').classList.contains('help-large-text'));r.change(150);assert.equal(r.n('help-dialog').style.getPropertyValue('--help-text-size'),'21px');assert.equal(r.n('map-stage').outerHTML,before);assert.equal(r.storage.getItem('r6calls.mobile.v1'),'untouched map view and markers');
  cases.push('help defaults without a write, and user-selected 125/150 percent changes only help text presentation while preserving map SVG, geometry and tactical preferences');
  const next=r.recreate();assert.equal(r.n('help-text-scale').value,'150');assert.equal(r.n('help-dialog').style.getPropertyValue('--help-text-size'),'21px');next.destroy();
  cases.push('a new reading-options controller restores the exact last saved scale without requiring any map or record migration');
 }finally{r.close();}
 for(const saved of ['{bad',[],{version:2,scale:125},{version:1,scale:80},{version:1,scale:'150'},{scale:125}]){r=fixture({saved});try{assert.equal(r.n('help-text-scale').value,'100');assert.equal(r.n('help-dialog').style.getPropertyValue('--help-text-size'),'14px');}finally{r.close();}}
 cases.push('malformed, unsupported-version and invalid saved scale values safely use standard text rather than applying arbitrary style values');
 r=fixture({readError:true});try{assert.match(r.n('help-reading-status').textContent,/读取.*标准/);assert.equal(r.n('help-text-scale').value,'100');r.flags.readError=false;r.change(125);assert.equal(r.n('help-reading-status').textContent,'');assert.equal(r.n('help-text-scale').value,'125');}finally{r.close();}
 cases.push('denied preference reads report a standard-text fallback, and a later valid saved change clears the error without blocking help');
 r=fixture({saved:{version:1,scale:125},writeError:true});try{r.change(150);assert.equal(r.n('help-text-scale').value,'125');assert.equal(r.n('help-dialog').style.getPropertyValue('--help-text-size'),'17.5px');assert.equal(JSON.parse(r.storage.getItem(api.STORAGE_KEY)).scale,125);assert.match(r.n('help-reading-status').textContent,/未能保存/);r.flags.writeError=false;r.change(150);assert.equal(JSON.parse(r.storage.getItem(api.STORAGE_KEY)).scale,150);assert.equal(r.n('help-reading-status').textContent,'');}finally{r.close();}
 cases.push('failed writes retain the prior saved scale and visibly roll the selector back; retry after storage recovery persists the new value');
 r=fixture();try{const extra=r.doc.createElement('option');extra.value='75';r.n('help-text-scale').appendChild(extra);r.change(75);assert.equal(r.n('help-text-scale').value,'100');assert.equal(r.storage.getItem(api.STORAGE_KEY),null);assert.match(r.n('help-reading-status').textContent,/请选择/);r.change(125);r.ui.destroy();r.change(150);assert.equal(JSON.parse(r.storage.getItem(api.STORAGE_KEY)).scale,125);assert.equal(r.n('help-dialog').style.getPropertyValue('--help-text-size'),'17.5px');}finally{r.close();}
 cases.push('unrecognized control values are rejected, and destroy removes the change listener so retained DOM events cannot continue saving preferences');
 const absent=new JSDOM('<main id="map-stage"></main>');assert.doesNotThrow(()=>api.create({document:absent.window.document}).destroy());absent.window.close();
 cases.push('older lightweight pages without reading controls retain their existing behavior through a harmless destroyable fallback');
 const source=fs.readFileSync(path.join(web,'reading-options.js'),'utf8'),css=fs.readFileSync(path.join(web,'product-clarity.css'),'utf8');assert(!/engine\._|Native|indexedDB|transform\(/.test(source));const d=new JSDOM('<style></style>');d.window.document.querySelector('style').textContent=css;const rules=[...d.window.document.styleSheets[0].cssRules].filter(rule=>rule.selectorText&&rule.selectorText.includes('#help'));assert(rules.length>=8);assert(rules.some(rule=>rule.selectorText.includes('help-large-text')&&rule.style.getPropertyValue('grid-template-columns').includes('minmax')));assert(rules.some(rule=>rule.selectorText.includes('help-text-scale')&&rule.style.getPropertyValue('min-height')==='44px'));assert(rules.some(rule=>rule.style.getPropertyValue('font-size').includes('var(--help-text-size')));assert(rules.every(rule=>!rule.style.getPropertyValue('transform')));d.window.close();
 cases.push('CSS declarations scope enlarged readable text and single-column help to the help dialog, keep a 44px selector and never transform map content');
 const report={pass:true,cases,scope:'Production reading-options with JSDOM storage-failure/recreation doubles and parsed CSS declarations. No real Android OS font scaling, rendered contrast, browser overflow or touch acceptance.'};const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-help-reading-regression.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({pass:true,cases:cases.length}));
}
try{run();}catch(error){console.error(error);process.exitCode=1;}
