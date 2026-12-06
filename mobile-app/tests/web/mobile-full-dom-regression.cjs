const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const root=process.argv[2]||path.join(path.dirname(__dirname),'mobile-app'),web=path.join(root,'web');
const html=fs.readFileSync(path.join(web,'index.html'),'utf8');
const dom=new JSDOM(html,{url:'https://appassets.androidplatform.net/assets/index.html',runScripts:'outside-only',pretendToBeVisual:true});
const win=dom.window,doc=win.document,blocked=new Set(),cases=[];
async function until(predicate){const deadline=Date.now()+12000;while(Date.now()<deadline){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,5));}throw new Error('Expected frontend state not reached: '+doc.getElementById('message-detail').textContent);}
function click(id){doc.getElementById(id).click();}
function svg(side='left'){return doc.getElementById('map-'+side).querySelector('svg');}
win.HTMLElement.prototype.getBoundingClientRect=function(){
 const split=!doc.getElementById('right-pane').hidden,width=split?400:800,height=doc.getElementById('app').classList.contains('controls-hidden')?360:264;
 if(this.id==='map-left')return {left:0,top:48,width,height};
 if(this.id==='map-right')return {left:400,top:48,width:split?400:0,height:split?height:0};
 return {left:0,top:0,width:800,height:360};
};
const append=doc.head.appendChild.bind(doc.head);
doc.head.appendChild=function(element){
 append(element);
 if(element.tagName==='SCRIPT')setImmediate(()=>{
  const relative=new URL(element.src).pathname.replace(/^\/assets\//,'');
  const id=path.basename(relative,'.js');
  if(blocked.has(id)){element.onerror?.();return;}
  try{win.eval(fs.readFileSync(path.join(web,relative),'utf8'));element.onload?.();}catch(error){element.onerror?.();}
 });
 return element;
};
function choose(id){click('map-switch');const card=Array.from(doc.querySelectorAll('.map-card')).find(el=>el.querySelector('.map-card-copy>span').textContent===win.MobileMapData.maps.find(map=>map.id===id).name);assert.ok(card,id);card.click();}
(async()=>{
 try {
  for(const file of ['bootstrap.js','map-data.js','gestures.js','map-engine.js','updates-ui.js','app.js'])win.eval(fs.readFileSync(path.join(web,file),'utf8'));
  await until(()=>doc.getElementById('map-message').hidden);
  assert.ok(svg());assert.equal(svg().querySelectorAll('g[id^="mobile-0-Floor "]').length,1);
  assert.ok(svg().querySelector('[id="mobile-0-Floor 1"]'));
  assert.equal(doc.getElementById('map-left').style.height,'100%');
  cases.push('full mobile HTML and scripts initialize with an actual Bank SVG and one selected floor in a nonzero-height canvas');
  click('compare-button');assert.ok(svg('right'));
  const leftIds=new Set(Array.from(svg().querySelectorAll('[id]')).map(el=>el.id));
  assert.ok(Array.from(svg('right').querySelectorAll('[id]')).every(el=>!leftIds.has(el.id)));
  click('rotate-right');assert.ok(svg().style.transform.includes('rotate(15deg)'));assert.equal(svg().style.transform,svg('right').style.transform);
  click('zoom-in');assert.equal(svg().style.transform,svg('right').style.transform);
  click('swap-floors');assert.ok(doc.getElementById('left-badge').textContent.includes('2F'));
  cases.push('comparison panes isolate SVG definitions, select different floors, and share zoom and rotation');
  doc.getElementById('layer-labels').checked=false;doc.getElementById('layer-labels').dispatchEvent(new win.Event('change'));
  assert.ok(Array.from(svg().querySelectorAll('[id$="-txt"]')).every(el=>el.style.display==='none'));
  click('hide-controls');assert.ok(doc.getElementById('app').classList.contains('controls-hidden'));assert.equal(win.mobileApp.handleBack(),true);assert.ok(!doc.getElementById('app').classList.contains('controls-hidden'));
  cases.push('real DOM layer toggles rebuild visible layers and Android back restores hidden controls');
  choose('district');await until(()=>doc.getElementById('map-message').hidden&&doc.getElementById('map-name').textContent===win.MobileMapData.maps.find(map=>map.id==='district').nameZh);
  assert.ok(svg());assert.equal(doc.getElementById('compare-button').disabled,true);assert.equal(doc.getElementById('left-badge').textContent,'全图');
  cases.push('District uses its flat background as a full map and disables unavailable floor comparison');
  blocked.add('house');choose('house');await until(()=>!doc.getElementById('retry-map').hidden);
  blocked.delete('house');click('retry-map');await until(()=>doc.getElementById('map-message').hidden);assert.ok(svg());
  cases.push('an unreadable map exposes a retry action and loads successfully after the read failure is removed');
  click('map-switch');assert.equal(doc.querySelectorAll('.map-card').length,29);assert.equal(win.mobileApp.handleBack(),true);assert.equal(doc.getElementById('map-picker').hidden,true);
  win.mobileApp.saveState();assert.ok(JSON.parse(win.localStorage.getItem('r6calls.mobile.v1')).views.house);
  cases.push('all 29 maps appear in the picker, Android back closes it, and map state persists');
  const result={pass:true,scope:'JSDOM executes full shipped frontend and real map SVGs with stubbed layout rectangles; no browser rendering or Android device claim',cases};
  fs.writeFileSync(path.join(__dirname,'mobile-full-dom-regression.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
 } finally {win.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
