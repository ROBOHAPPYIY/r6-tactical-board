const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=process.argv[2]||path.join(__dirname,'../mobile-app/web');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8'),app=(fs.readFileSync(path.join(root, 'updates-ui.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'app.js'), 'utf8'));
const fixtures=[{id:'bank',name:'Bank',nameZh:'银行',floors:[{id:0,label:'地下'},{id:1,label:'1F'},{id:2,label:'2F'},{id:3,label:'屋顶'}]},{id:'house',name:'House',nameZh:'木屋',floors:[{id:1,label:'1F'},{id:2,label:'2F'}]},{id:'district',name:'District',nameZh:'街区',floors:[{id:1,label:'全图'}]}];
function setup(saved,manual=false){
 const timers=new Map(),values=new Map(saved?[["r6calls.mobile.v1",JSON.stringify(saved)]]:[]);let timer=0,instance;
 class Node{
  constructor(id){this.id=id||'';this.children=[];this.listeners={};this.attributes={};this.hidden=false;this.disabled=false;this.value='';this.checked=true;this._text='';const c=new Set();this.classList={add:x=>c.add(x),remove:x=>c.delete(x),contains:x=>c.has(x),toggle(x,on){on===undefined?on=!c.has(x):0;on?c.add(x):c.delete(x);}};}
  set textContent(value){this._text=String(value);this.children=[];}get textContent(){return this._text;}
  appendChild(child){this.children.push(child);child.parentElement=this;return child;}
  setAttribute(key,value){this.attributes[key]=String(value);}getAttribute(key){return this.attributes[key];}
  addEventListener(type,fn){(this.listeners[type]||=[]).push(fn);}blur(){}
  fire(type,extra={}){if(type==='click'&&this.disabled)return;for(const fn of this.listeners[type]||[])fn({target:this,preventDefault(){},...extra});}
 }
 // Match the shipped initial modal state, including newly introduced dialogs.
 const nodes={};
 for(const [,tag,attributes]of html.matchAll(/<([a-z][\w:-]*)\b([^<>]*)>/gi)){
  const id=/\bid="([^"]+)"/.exec(attributes);if(!id)continue;
  const node=new Node(id[1]),classes=/\bclass="([^"]*)"/.exec(attributes);node.tagName=tag.toUpperCase();
  node.hidden=/(?:^|\s)hidden(?:\s|=|$)/i.test(attributes);
  if(classes){node.setAttribute('class',classes[1]);classes[1].split(/\s+/).filter(Boolean).forEach(name=>node.classList.add(name));}
  nodes[id[1]]=node;
 }
 function querySelectorAll(selector){
  const selectors = selector.split(',').map(part => part.trim());
  for (const part of selectors) assert.match(part, /^[.#][\w-]+$/, 'VM document selector must be a simple class or ID');
  return Object.values(nodes).filter(node => selectors.some(part => part[0] === '#' ? node.id === part.slice(1) : node.classList.contains(part.slice(1))));
 }
 class Engine{
  constructor(options){this.options=options;instance=this;this.pending=[];this.state={mapId:null};}
  getState(){return structuredClone(this.state);}notify(){this.options.onChange(this.getState());}
  loadMap(meta,saved){this.meta=meta;this.state={mapId:meta.id,leftFloor:meta.floors[0].id===0?1:meta.floors[0].id,rightFloor:meta.floors[1]?.id||meta.floors[0].id,split:false,layers:{labels:true,objectives:true,details:true},x:0,y:0,scale:1,angle:0,markerMode:false,markers:[]};this.notify();const ready=()=>{if(saved)this.restoreState(saved);return this.getState();};if(manual)return new Promise((resolve,reject)=>this.pending.push({resolve,reject})).then(ready);return Promise.resolve(ready());}
  restoreState(state){this.state={...this.state,...structuredClone(state),markerMode:false};this.notify();}
  setMarkerMode(value){this.state.markerMode=!!value;this.notify();}
  clearMarkers(){this.state.markers=[];this.notify();}
  setFloors(left,right){this.state.leftFloor=Number(left);this.state.rightFloor=Number(right);this.notify();}
  setSplit(value){this.state.split=this.meta.floors.length>1&&!!value;this.notify();}
  setLayers(value){this.state.layers=value;this.notify();}
  setAngle(value){this.state.angle=(value%360+360)%360;this.notify();}
  zoom(value){this.state.scale*=value;this.notify();}fit(){this.state.scale=1;this.state.angle=0;this.notify();}
 }
 const document={getElementById:id=>nodes[id],querySelectorAll,createElement:()=>new Node(),addEventListener(){},hidden:false};
 const window={MobileMapData:{maps:fixtures},MobileMapEngine:Engine,addEventListener(){}};
 vm.runInNewContext(app,{window,document,localStorage:{getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)},location:{reload(){}},setTimeout(fn,ms){timers.set(++timer,{fn,ms});return timer;},clearTimeout(id){timers.delete(id);},console});
 return {window,nodes,values,get engine(){return instance;},runTimers(ms){for(const[id,item]of [...timers])if(item.ms===ms){timers.delete(id);item.fn();}}};
}

const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 const cases=[];let env=setup();await tick();
 assert.equal(env.nodes['marker-button'].getAttribute('aria-pressed'),'false');
 assert.equal(env.nodes['marker-tools'].hidden,true);assert.equal(env.nodes['marker-clear'].disabled,true);
 env.nodes['marker-button'].fire('click');assert.equal(env.engine.state.markerMode,true);
 assert.equal(env.nodes['marker-tools'].hidden,false);assert.equal(env.nodes['marker-hint'].hidden,false);
 assert.match(env.nodes['marker-button'].getAttribute('aria-label'),/关闭红点标记/);
 cases.push('editing starts off, the top button enables marker mode and shows clear controls plus a shared-coordinate hint');
 const floorChip=env.nodes['floor-chips'].children[0];
 env.engine.state.markers=[{id:'p1',x:30,y:40},{id:'p2',x:200,y:300}];env.engine.notify();
 assert.equal(env.nodes['marker-count'].textContent,'2');assert.equal(env.nodes['marker-clear'].disabled,false);
 assert.equal(env.nodes['floor-chips'].children[0],floorChip);
 env.window.mobileApp.saveState();let saved=JSON.parse(env.values.get('r6calls.mobile.v1'));
 assert.equal(saved.views.bank.markers.length,2);assert.equal('markerMode' in saved.views.bank,false);
 env.nodes['compare-button'].fire('click');assert.equal(env.engine.state.split,true);assert.equal(env.engine.state.markerMode,true);
 env.nodes['marker-clear'].fire('click');assert.equal(env.engine.state.markers.length,0);
 assert.equal(env.engine.state.markerMode,true);assert.equal(env.nodes['marker-count'].textContent,'0');assert.equal(env.nodes['marker-clear'].disabled,true);
 cases.push('marker counts update without rebuilding floor chips; saved views keep points but exclude edit mode; clear works in comparison mode');
 env.engine.state.markers=[{id:'keep',x:20,y:50}];env.engine.notify();
 env.nodes['rotation-button'].fire('click');assert.equal(env.window.mobileApp.handleBack(),true);
 assert.equal(env.engine.state.markerMode,true);assert.equal(env.nodes['rotation-panel'].hidden,true);
 assert.equal(env.window.mobileApp.handleBack(),true);assert.equal(env.engine.state.markerMode,false);
 assert.equal(env.engine.state.markers.length,1);assert.equal(env.nodes['marker-tools'].hidden,true);
 env.nodes['marker-button'].fire('click');env.nodes['hide-controls'].fire('click');
 assert.equal(env.engine.state.markerMode,false);assert.equal(env.engine.state.markers.length,1);assert.equal(env.nodes['marker-hint'].hidden,true);
 assert.equal(env.window.mobileApp.handleBack(),true);assert.equal(env.nodes.app.classList.contains('controls-hidden'),false);
 cases.push('Back closes the active panel before ending marker editing; hiding controls ends editing and preserves markers');
 env.nodes['marker-button'].fire('click');env.nodes['map-switch'].fire('click');
 assert.equal(env.engine.state.markerMode,false);
 env.nodes['map-search'].value='house';env.nodes['map-search'].fire('input');env.nodes['map-grid'].children[0].fire('click');await tick();
 assert.equal(env.engine.state.mapId,'house');assert.equal(env.engine.state.markers.length,0);
 env.nodes['map-switch'].fire('click');env.nodes['map-search'].value='bank';env.nodes['map-search'].fire('input');env.nodes['map-grid'].children[0].fire('click');await tick();
 assert.equal(env.engine.state.markers.length,1);assert.equal(env.engine.state.markerMode,false);
 env.window.mobileApp.saveState();saved=JSON.parse(env.values.get('r6calls.mobile.v1'));
 env=setup(saved,true);assert.equal(env.nodes['marker-button'].disabled,true);
 env.nodes['marker-button'].fire('click');assert.equal(env.engine.state.markerMode,false);
 env.runTimers(200);env.engine.pending[0].resolve(env.engine.getState());await tick();
 assert.equal(env.engine.state.markers.length,1);assert.equal(env.engine.state.markerMode,false);
 assert.equal(env.nodes['marker-button'].disabled,false);assert.equal(env.nodes['marker-count'].textContent,'1');
 cases.push('changing maps isolates point lists, returning restores them, and slow restart preserves points while edit controls stay disabled during loading');
 const result={pass:true,scope:'Node VM with mocked map engine and DOM; no real browser or Android rendering claim',cases};
 fs.writeFileSync(path.join(__dirname,'mobile-marker-ui-regression.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});
