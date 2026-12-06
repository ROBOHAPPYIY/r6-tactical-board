const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {runtime}=require('./mobile-annotation-core-regression.cjs');
const cases=[];const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const source='<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 200 1000 500"><rect x="100" y="200" width="1000" height="500"/><g id="Floor 1"><image id="1-pic" x="600" y="300" width="200" height="100"/></g><g id="Floor 2"><image id="2-pic" x="400" y="250" width="100" height="100"/></g><g id="Floor 3"><image id="3-pic" x="100" y="200" width="900" height="450"/></g></svg>';
async function main(){
 const r=await runtime();
 try{
  const e=r.engine,w=r.win;w.eval(fs.readFileSync(path.join(__dirname,'../mobile-app/web/map-focus.js'),'utf8'));
  const meta={id:'annmap',indoorFocus:{center:[.15,.2]},floors:[{id:1},{id:2},{id:3,label:'屋顶'}]};
  w.MobileMapUpdates={loadMap:async()=>source};
  await e.loadMap(meta);let s=e.getState();near(s.centerPoint[0],600);near(s.centerPoint[1],325);assert.equal(s.centerSource,'floor-geometry');near(s.x,0);near(s.y,100);
  cases.push('updated source with unchanged viewBox ignores old preset and centers the union of all explicitly playable floor pictures');
  w.MobileMapUpdates={loadMap:async()=>'<broken/>',rejectCached:()=>true};w.__R6_OFFLINE__.maps.annmap=source;
  await e.loadMap(meta);s=e.getState();near(s.centerPoint[0],250);near(s.centerPoint[1],300);assert.equal(s.centerSource,'metadata');
  cases.push('a rejected cached update returns to the exact calibrated built-in center without re-detecting padded image rectangles');
  delete w.MobileMapUpdates;const resolve=w.MobileMapFocus.resolve;let unlock;
  w.MobileMapFocus.resolve=(root,box,meta)=>meta.id==='slow-map'?new Promise(r=>unlock=r):resolve(root,box,meta);
  w.__R6_OFFLINE__.maps['slow-map']=source;w.__R6_OFFLINE__.maps['new-map']=source;
  const slow=e.loadMap({id:'slow-map',indoorFocus:{center:[.1,.1]}});await new Promise(r=>setTimeout(r,0));assert.equal(typeof unlock,'function');
  await e.loadMap({id:'new-map',indoorFocus:{center:[.7,.6]}});const before=JSON.stringify(e.getState());unlock({x:.1,y:.1,source:'late'});assert.equal(await slow,null);assert.equal(JSON.stringify(e.getState()),before);
  cases.push('late asynchronous image-center resolution cannot replace a newer map or its center');
  let finish;w.MobileMapFocus.resolve=()=>new Promise(r=>finish=r);w.__R6_OFFLINE__.maps['destroy-map']=source;
  const pending=e.loadMap({id:'destroy-map'});await new Promise(r=>setTimeout(r,0));e.destroy();finish({x:.2,y:.3,source:'late'});assert.equal(await pending,null);assert.equal(r.left.children.length,0);assert.equal(r.right.children.length,0);
  cases.push('destroying while image-center resolution is pending does not resurrect the map or render obsolete overlays');
 }finally{await r.close();}
 const out={pass:true,cases,scope:'Node/JSDOM production focus resolver and engine; update fallback and asynchronous map loading races; no phone or browser.'};fs.writeFileSync(path.join(__dirname,'mobile-v14-focus-load-regression.json'),JSON.stringify(out,null,2)+'\n');console.log(JSON.stringify(out,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
