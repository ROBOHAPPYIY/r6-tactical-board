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
 // Use shipped opening-tag metadata: new hidden dialogs must not become visible
 // merely because this small VM double omitted them from a manual ID list.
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
  loadMap(meta,saved){this.meta=meta;this.state={mapId:meta.id,leftFloor:meta.floors[0].id===0?1:meta.floors[0].id,rightFloor:meta.floors[1]?.id||meta.floors[0].id,split:false,layers:{labels:true,objectives:true,details:true},x:0,y:0,scale:1,angle:0};this.notify();const ready=()=>{if(saved)this.restoreState(saved);return this.getState();};if(manual)return new Promise((resolve,reject)=>this.pending.push({resolve,reject})).then(ready);return Promise.resolve(ready());}
  restoreState(state){this.state={...this.state,...structuredClone(state)};this.notify();}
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
 assert.equal(env.nodes['map-name'].textContent,'银行');assert.equal(env.nodes['map-message'].hidden,true);assert.equal(env.nodes['floor-chips'].children.length,4);
 env.nodes['floor-chips'].children[2].fire('click');assert.equal(env.engine.state.leftFloor,2);
 env.nodes['compare-button'].fire('click');assert.equal(env.engine.state.split,true);assert.equal(env.nodes['right-pane'].hidden,false);assert.equal(env.nodes['compare-floors'].hidden,false);
 env.nodes['swap-floors'].fire('click');assert.equal(env.engine.state.rightFloor,2);
 env.nodes['rotate-right'].fire('click');assert.equal(env.nodes['angle-label'].textContent,'15°');env.nodes['fit-map'].fire('click');assert.equal(env.engine.state.angle,0);
 cases.push('initial map loads, floor buttons select, comparison panes synchronize state, swap/rotation/fit controls invoke engine');
 env.nodes['map-switch'].fire('click');assert.equal(env.nodes['map-grid'].children.length,3);
 env.nodes['map-search'].value='街区';env.nodes['map-search'].fire('input');assert.equal(env.nodes['map-grid'].children.length,1);env.nodes['map-grid'].children[0].fire('click');await tick();
 assert.equal(env.engine.state.mapId,'district');assert.equal(env.nodes['map-picker'].hidden,true);assert.equal(env.nodes['compare-button'].disabled,true);
 env.nodes['map-switch'].fire('click');env.nodes['map-search'].value='does not exist';env.nodes['map-search'].fire('input');assert.equal(env.nodes['empty-search'].hidden,false);
 assert.equal(env.window.mobileApp.handleBack(),true);assert.equal(env.nodes['map-picker'].hidden,true);
 cases.push('Chinese search selects map, closes picker, single-floor maps disable comparison, empty search and native Back remain usable');
 env.nodes['rotation-button'].fire('click');assert.equal(env.nodes['rotation-panel'].hidden,false);assert.equal(env.window.mobileApp.handleBack(),true);
 env.nodes['hide-controls'].fire('click');assert.equal(env.nodes.app.classList.contains('controls-hidden'),true);assert.equal(env.nodes['reveal-controls'].hidden,false);assert.equal(env.window.mobileApp.handleBack(),true);assert.equal(env.nodes.app.classList.contains('controls-hidden'),false);assert.equal(env.window.mobileApp.handleBack(),false);
 env.nodes['layer-labels'].checked=false;env.nodes['layer-labels'].fire('change');assert.equal(env.engine.state.layers.labels,false);
 env.window.mobileApp.saveState();assert.equal(JSON.parse(env.values.get('r6calls.mobile.v1')).currentMap,'district');
 cases.push('native Back dismisses panels and reveals hidden controls before exit, layer preferences and current map persist');
 const remembered={mapId:'bank',leftFloor:2,rightFloor:3,split:true,layers:{labels:false,objectives:true,details:false},x:40,y:-20,scale:2.5,angle:45};
 env=setup({version:1,currentMap:'bank',views:{bank:remembered}},true);
 env.runTimers(200); // An early default-state notification must not lose saved view.
 env.engine.pending[0].resolve(env.engine.getState());await tick();
 assert.equal(env.engine.state.scale,2.5);assert.equal(env.engine.state.leftFloor,2);assert.equal(env.engine.state.angle,45);assert.equal(env.engine.state.split,true);
 cases.push('saved view survives slow startup even if default engine state is emitted and autosaved before map load completes');
 env=setup(null,true);env.engine.pending[0].reject(new Error('broken map'));await tick();assert.equal(env.nodes['retry-map'].hidden,false);assert.match(env.nodes['message-detail'].textContent,/broken map/);env.nodes['retry-map'].fire('click');assert.equal(env.engine.pending.length,2);env.engine.pending[1].resolve(env.engine.getState());await tick();assert.equal(env.nodes['map-message'].hidden,true);
 cases.push('map-load failure shows a readable error and retry action that can recover');
 const result={pass:true,scope:'Node VM with simulated DOM and engine; no browser rendering claim',cases};fs.writeFileSync(path.join(__dirname,'mobile-ui-regression.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});
