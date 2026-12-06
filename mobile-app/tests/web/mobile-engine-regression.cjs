const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const web=process.argv[2]||path.join(__dirname,'../mobile-app/web');
const api=require(path.join(web,'map-engine.js')),dataHost={};vm.runInNewContext(fs.readFileSync(path.join(web,'map-data.js'),'utf8'),{window:dataHost});
const data=dataHost.MobileMapData,cases=[];
function source(id){const host={__R6_OFFLINE__:{maps:{}}};vm.runInNewContext(fs.readFileSync(path.join(web,'img/maps',id+'.js'),'utf8'),{window:host});return host.__R6_OFFLINE__.maps[id];}
function floorIds(svg){return [...svg.querySelectorAll('[id]')].filter(element=>/^mobile-\d+-Floor -?\d+$/.test(element.id)).map(element=>+element.id.match(/Floor (-?\d+)/)[1]);}
function createRuntime(){
 const dom=new JSDOM('<!doctype html><main id="stage"><section id="lp"><div id="left"></div></section><section id="rp" hidden><div id="right"></div></section></main>',{url:'https://appassets.androidplatform.net/assets/index.html',runScripts:'outside-only',pretendToBeVisual:true});
 const win=dom.window,left=win.document.getElementById('left'),right=win.document.getElementById('right');
 left.getBoundingClientRect=()=>({left:0,top:0,width:win.document.getElementById('rp').hidden?800:400,height:360});
 right.getBoundingClientRect=()=>({left:400,top:0,width:win.document.getElementById('rp').hidden?0:400,height:360});
 const counts={},blocked=new Set(),delays={};let loadErrors=0;const originalAppend=win.document.head.appendChild.bind(win.document.head);
 win.document.head.appendChild=function(element){const returned=originalAppend(element);if(element.tagName==='SCRIPT'){
   const id=new URL(element.src).pathname.match(/\/([^/]+)\.js$/)[1];counts[id]=(counts[id]||0)+1;
   win.setTimeout(()=>{if(blocked.has(id)){loadErrors++;element.onerror?.(new win.Event('error'));return;}win.eval(fs.readFileSync(path.join(web,'img/maps',id+'.js'),'utf8'));element.onload?.(new win.Event('load'));},delays[id]||0);
 }return returned;};
 win.eval(fs.readFileSync(path.join(web,'map-data.js'),'utf8'));win.eval(fs.readFileSync(path.join(web,'gestures.js'),'utf8'));win.eval(fs.readFileSync(path.join(web,'map-engine.js'),'utf8'));
 const loading=[];const engine=new win.MobileMapEngine({left,right,onChange(state){win.document.getElementById('rp').hidden=!state.split;},onLoading(busy,message){loading.push({busy,message});}});
 return {dom,win,left,right,engine,counts,blocked,delays,loading,get loadErrors(){return loadErrors;}};
}
(async()=>{
 let floors=0;
 for(const map of data.maps){const info=api.helpers.inspect(source(map.id));assert.equal(info.viewBox.length,4);assert.ok(info.viewBox[2]>0&&info.viewBox[3]>0);if(map.id==='district')assert.ok(info.flat);else assert.deepEqual(info.floors,Array.from(map.floors,item=>+item.id));floors+=info.floors.length;}
 assert.equal(data.maps.length,29);assert.equal(floors,113);
 cases.push('all 29 actual map assets have valid viewBoxes; 113 floor groups match mobile metadata and District is flat');
 const runtime=createRuntime(),{engine,left,right,win}=runtime;
 try {
  const bank=data.maps.find(map=>map.id==='bank');await engine.loadMap(bank);
  assert.equal(left.style.position,'absolute');assert.equal(left.style.height,'100%');assert.equal(right.style.height,'100%');
  assert.deepEqual(floorIds(left),[1]);assert.equal(right.children.length,0);
  assert.equal(left.querySelector('svg').getAttribute('viewBox'),api.helpers.inspect(source('bank')).viewBox.join(' '));
  assert.ok(left.querySelector('[id="mobile-0-Background"]'));
  assert.ok(left.querySelector('[id="mobile-0-1-txt"]').textContent.includes('厨房'));
  assert.equal(left.querySelector('[id="mobile-0-1-sec"]').style.display,'none');
  cases.push('real Bank SVG shows only the selected floor plus shared background, uses Chinese labels and fills its sized canvas');
  engine.setSplit(true);engine.setFloors(0,2);engine.restoreState({mapId:'bank',leftFloor:0,rightFloor:2,split:true,x:120,y:-65,scale:2,angle:90,layers:{labels:false,objectives:false,details:false}});
  assert.deepEqual(floorIds(left),[0]);assert.deepEqual(floorIds(right),[2]);
  const a=left.querySelector('svg'),b=right.querySelector('svg');assert.equal(a.style.transform,b.style.transform);assert.match(a.style.transform,/translate\(120px,-65px\) rotate\(90deg\)/);
  assert.equal(left.querySelector('[id="mobile-0-0-txt"]').style.display,'none');assert.equal(right.querySelector('[id="mobile-1-2-bmb"]').style.display,'none');
  const leftIds=new Set([...a.querySelectorAll('[id]')].map(element=>element.id)),rightIds=new Set([...b.querySelectorAll('[id]')].map(element=>element.id));assert.ok([...leftIds].every(id=>!rightIds.has(id)));
  for(const svg of [a,b])for(const element of [svg,...svg.querySelectorAll('*')])for(const attribute of element.attributes)for(const match of attribute.value.matchAll(/url\(#([^\s)]+)\)/g))assert.ok(match[1].startsWith(svg===a?'mobile-0-':'mobile-1-'));
  cases.push('two real Bank floors have independent prefixed resources and identical pan/zoom/rotation transforms; layer switches affect both');
  const saved=engine.getState();saved.layers.labels=true;assert.equal(engine.getState().layers.labels,false);assert.equal(engine.restoreState({mapId:'oregon',x:999}),false);assert.equal(engine.getState().x,120);
  engine.setAngle(-45);assert.equal(engine.getState().angle,315);engine.zoom(100);assert.equal(engine.getState().scale,20);engine.zoom(.0001);assert.equal(engine.getState().scale,.4);engine.fit();
  assert.equal(engine.getState().angle,0);assert.equal(engine.getState().scale,1);assert.equal(engine.getState().x,0);assert.equal(engine.getState().split,true);
  assert.equal(api.helpers.fitScale([0,0,1000,500],[{width:400,height:360},{width:400,height:360}]),.4);
  cases.push('saved view state is copied and map-scoped; fit resets angle/zoom/pan while preserving chosen comparison floors');
  const casino=data.maps.find(map=>map.id==='casino');await engine.loadMap(casino);engine.setFloors(-1,5);engine.setSplit(true);assert.deepEqual(floorIds(left),[-1]);assert.deepEqual(floorIds(right),[5]);
  const district=data.maps.find(map=>map.id==='district');await engine.loadMap(district);engine.setSplit(true);assert.equal(engine.getState().split,false);assert.ok(left.querySelector('[id="mobile-0-Background"]'));assert.equal(right.children.length,0);
  assert.deepEqual(Object.keys(win.__R6_OFFLINE__.maps),[]);
  cases.push('Casino supports B2 through roof; District retains the complete flat background and disables split; no old map strings accumulate');
  runtime.delays.bank=20;runtime.blocked.add('bank');const outdated=engine.loadMap(bank),latest=engine.loadMap(district);const results=await Promise.all([outdated,latest]);assert.equal(results[0],null);assert.equal(engine.getState().mapId,'district');
  runtime.blocked.delete('bank');const before=runtime.counts.bank;await Promise.all([engine.loadMap(bank),engine.loadMap(bank)]);assert.equal(runtime.counts.bank-before,1);assert.equal(engine.getState().mapId,'bank');
  cases.push('rapid map changes ignore outdated load failures; duplicate same-map requests share one script and can retry after failure');
  const fixture=new win.DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" onload="evil()"><defs><path id="shape" d="M0 0h10v10z"/></defs><script>evil()</script><foreignObject><p>x</p></foreignObject><g id="Floor 1"><use href="#shape"/></g><g id="Floor 2"/><g id="Background"/></svg>','image/svg+xml').documentElement;
  const safe=win.MobileMapEngineTools.configureSvg(fixture,{floor:1,prefix:'safe-',viewBox:[0,0,100,50],layerIds:[],layers:{labels:true,objectives:true,details:true}});assert.equal(safe.getAttribute('onload'),null);assert.equal(safe.querySelector('script,foreignObject'),null);assert.equal(safe.querySelector('use').getAttribute('href'),'#safe-shape');
  const external=new win.DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/map.png"/></svg>','image/svg+xml').documentElement;
  assert.throws(()=>win.MobileMapEngineTools.configureSvg(external,{floor:1,prefix:'x-',viewBox:[0,0,100,50],layerIds:[],layers:{labels:true,objectives:true,details:true}}),/未打包/);
  cases.push('SVG cloning removes active content, preserves internal references and rejects external map images');
  engine.destroy();assert.equal(left.children.length,0);assert.equal(right.children.length,0);
 } finally {runtime.dom.window.close();}
 const result={pass:true,scope:'Node and JSDOM parse actual SVG assets and execute map renderer; no browser layout/rendering or Android device claim',maps:29,floorGroups:113,cases};fs.writeFileSync(path.join(__dirname,'mobile-engine-regression.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});
