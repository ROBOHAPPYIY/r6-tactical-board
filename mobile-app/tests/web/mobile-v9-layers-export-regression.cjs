const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const sharp=require('sharp');
const {runtime}=require('./mobile-annotation-core-regression.cjs');
const drawings=require('../mobile-app/web/map-drawings.js');
const cases=[];
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
async function main(){
 const store=drawings.createMemoryStore({'annmap|floor|1':{version:2,strokes:[{id:'over-icons',color:'#00aaff',width:.04,points:[[.2,.5],[.8,.5]]}]}});
 const r=await runtime({drawingStore:store});
 try{
  const e=r.engine;e.chooseAnnotation('equipment-attack-drone');r.tap(0,.5,.5);e.setAnnotationSizePixels(120);
  const firstId=e.getState().annotations.selectedRecord.id;
  e.chooseAnnotation('equipment-attack-drone');r.tap(0,.8,.8);e.setAnnotationSizePixels(35);
  e.setSplit(true);e.setFloors(1,1);await e.flushAnnotations();
  for(const pane of [r.left,r.right]){
   assert.ok(+pane.querySelector('.map-drawing-layer').style.zIndex > +pane.querySelector('.map-annotation-layer').style.zIndex);
   assert.equal(pane.querySelector('.map-drawing-layer').style.pointerEvents,'none');
   assert.equal(pane.querySelectorAll('.map-annotation').length,2);
  }
  cases.push('both panes put map-aligned ink above tactical icons while ink remains transparent to pointer targeting');
  r.win.eval(fs.readFileSync(path.join(__dirname,'../mobile-app/web/map-export.js'),'utf8'));
  const api=r.win.MobileMapExport,frame=await api.composeFloor(e,1,{longEdge:4096});
  const doc=new r.win.DOMParser().parseFromString(frame.svg,'image/svg+xml');
  const ordered=[...doc.documentElement.children].map(node=>node.getAttribute('data-export-layer')).filter(Boolean);
  assert.deepEqual(ordered,['annotations','markers','drawings']);
  const png=await sharp(Buffer.from(frame.svg),{unlimited:true}).png().toBuffer();
  const {data,info}=await sharp(png).raw().toBuffer({resolveWithObject:true});
  const offset=(Math.floor(info.height/2)*info.width+Math.floor(info.width/2))*info.channels;
  assert.deepEqual([...data.subarray(offset,offset+3)],[0,170,255]);
  cases.push('whole-floor PNG places drawings last and its real center pixel shows cyan ink covering the icon body');
  const first=doc.querySelector(`[data-annotation-id="${firstId}"] rect`),width=+first.getAttribute('width');
  const snapshot=await e.getAnnotationFloorSnapshot(1),record=snapshot.records.find(item=>item.id===firstId);
  near(width,record.sizeRatio*1000);assert.notEqual(record.sizeRatio,snapshot.records.find(item=>item.id!==firstId).sizeRatio);
  e.zoom(2);e.setAngle(71);const again=await api.composeFloor(e,1,{longEdge:4096});assert.equal(again.svg,frame.svg);
  const hi=await api.composeFloor(e,1,{longEdge:6144});near(hi.width/frame.width,1.5);
  cases.push('each exported icon uses its own saved map-relative size at 4K and 6K, independent of view zoom and rotation');
  e.setDrawingMode('pen');e.clearDrawing();await e.flushDrawings();
  const cleared=await api.composeFloor(e,1,{longEdge:4096});assert.equal(cleared.strokes,0);assert.equal(cleared.annotations,2);
  const raw=await sharp(Buffer.from(cleared.svg),{unlimited:true}).raw().toBuffer();assert.notDeepEqual([...raw.subarray(offset,offset+3)],[0,170,255]);
  cases.push('clearing saved ink removes the upper layer in exported pixels without removing either underlying icon');
  const result={pass:true,cases,scope:'Shipped map engine, SVG layers and whole-floor composer in JSDOM with in-memory ink; real sharp/librsvg PNG pixel check. No browser layout, WebView or Android device test.'};
  fs.writeFileSync(path.join(__dirname,'mobile-v9-layers-export-regression.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
 }finally{await r.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
