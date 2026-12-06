const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {runtime}=require('./mobile-drawing-full-dom-regression.cjs');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`),wait=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){const env=await runtime(),rows=[],errors=[];try{
 for(const meta of env.win.MobileMapData.maps.slice()){
  try{
   await env.choose(meta.id);await env.engine.flushAnnotations();await env.engine.flushDrawings();
   const e=env.engine,initial=e.getState(),b=initial.coordinateSpace,p=Array.from(initial.centerPoint);assert.ok(p.every(Number.isFinite));near((p[0]-b[0])/b[2],meta.indoorFocus.center[0]);near((p[1]-b[1])/b[3],meta.indoorFocus.center[1]);
   const focusOffset=()=>{const s=e.getState(),a=s.angle*Math.PI/180,k=e._fit*s.scale,dx=p[0]-b[0]-b[2]/2,dy=p[1]-b[1]-b[3]/2;return[s.x+k*(dx*Math.cos(a)-dy*Math.sin(a)),s.y+k*(dx*Math.sin(a)+dy*Math.cos(a))];};
   e.zoom(2.3);e.setAngle(73);e.recenter();near(focusOffset()[0],0);near(focusOffset()[1],0);
   for(const floor of initial.availableFloors){e.setFloors(floor,initial.availableFloors[0]);assert.deepEqual(Array.from(e.getState().centerPoint),p);near(focusOffset()[0],0);near(focusOffset()[1],0);}
   e.setSplit(true);await wait(25);near(focusOffset()[0],0);near(focusOffset()[1],0);const before=focusOffset();e.setAngle(217);near(focusOffset()[0],before[0]);near(focusOffset()[1],before[1]);
   if(e.getState().split)assert.equal(env.byId('map-left').querySelector('.mobile-map-svg').style.transform,env.byId('map-right').querySelector('.mobile-map-svg').style.transform);
   e.swapFloors();assert.deepEqual(Array.from(e.getState().centerPoint),p);e.setSplit(false);await wait(25);near(focusOffset()[0],0);near(focusOffset()[1],0);
   e.fit();near(e.getState().x,0);near(e.getState().y,0);near(e.getState().scale,1);near(e.getState().angle,0);e.recenter();near(focusOffset()[0],0);near(focusOffset()[1],0);
   const floorSvg=e.configureFloorSvg(initial.availableFloors[0]);assert.deepEqual(floorSvg.getAttribute('viewBox').split(/\s+/).map(Number),Array.from(b));
   rows.push({map:meta.id,name:meta.nameZh,pass:true,floors:Array.from(initial.availableFloors),centerPoint:p,centerSource:e.getState().centerSource});console.log('PASS '+meta.id+' '+initial.availableFloors.length+' floors');
  }catch(error){errors.push({map:meta.id,error:error.stack});console.error('FAIL '+meta.id+': '+error.message);}
  if(global.gc)global.gc();
 }
 assert.deepEqual(env.errors,[]);const report={pass:errors.length===0,cases:rows.map(row=>'shared indoor center across every floor, reset, split, swap, rotation and full export frame: '+row.map),mapCount:rows.length,floorCount:rows.reduce((s,row)=>s+row.floors.length,0),rows,unresolvedBlockingFindings:errors,scope:'29 bundled real SVG maps through shipped page/app/engine in JSDOM. Every available floor uses unchanged world center; CSS geometry is simulated. No browser, Android device or FPS validation.'};fs.writeFileSync(path.join(__dirname,'mobile-v14-center-map-sweep.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({pass:report.pass,mapCount:report.mapCount,floorCount:report.floorCount}));if(errors.length)process.exitCode=1;
 }finally{env.engine.destroy();env.win.close();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
