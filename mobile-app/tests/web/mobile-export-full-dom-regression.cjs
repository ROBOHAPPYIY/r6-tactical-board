const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const sharp=require('sharp');
const {runtime}=require('./mobile-drawing-full-dom-regression.cjs');
const cases=[];
async function run(){
 const env=await runtime();
 try{
  const engine=env.engine,api=env.win.MobileMapExport;assert.ok(api);
  engine.setSplit(true);engine.setFloors(1,1);await engine.flushDrawings();await engine.flushAnnotations();
  engine.setDrawingMode('pen');engine.setDrawingColor('#00aaff');env.stroke('left',[[130,140],[180,150]]);
  engine.setDrawingColor('#ffaa00');env.stroke('right',[[560,170],[610,180]]);await engine.flushDrawings();
  engine.setDrawingMode('off');engine.chooseAnnotation('equipment-attack-drone',{owner:'op-brava',controllerSide:'defense',source:'Mozzie'});env.stroke('left',[[240,220]]);await engine.flushAnnotations();
  engine.chooseAnnotation('structure-reinforce',{owner:'op-mute'});env.stroke('left',[[170,230]]);env.stroke('left',[[270,230]]);await engine.flushAnnotations();
  engine.setMarkerMode(true);env.stroke('left',[[280,140]]);engine.setMarkerMode(false);
  const original=engine.getState(),frame=await api.composeFloor(engine,1,{longEdge:4096});
  assert.equal(frame.width,4096);assert.equal(frame.height,2304);assert.equal(frame.strokes,1);assert.equal(frame.annotations,2);assert.equal(frame.markers,1);
  const parsed=new env.win.DOMParser().parseFromString(frame.svg,'image/svg+xml');assert.equal(parsed.querySelector('parsererror'),null);
  assert.equal(parsed.querySelector('[data-export-layer="drawings"] path').getAttribute('stroke'),'#00aaff');
  assert.equal(parsed.querySelector('[data-export-layer="annotations"]').querySelectorAll('.map-annotation').length,2);
  assert.match(parsed.querySelector('[data-export-layer="annotations"]').textContent,/守/);
  assert.equal(parsed.querySelector('.map-annotation-handle'),null);assert.equal(parsed.querySelector('button'),null);
  cases.push('real full Bank floor export contains the left-priority drawing, synchronized tactical icons, reinforcement and red marker, with no UI or edit handles');

  engine.zoom(2.8);engine.setAngle(79);const changed=engine.getState();
  const again=await api.composeFloor(engine,1,{longEdge:4096});assert.equal(again.svg,frame.svg);assert.equal(engine.getState().angle,79);assert.equal(engine.getState().scale,changed.scale);assert.equal(engine.getState().leftFloor,original.leftFloor);
  const unseen=await api.composeFloor(engine,0,{longEdge:6144});assert.equal(unseen.width,6144);assert.equal(unseen.height,3456);assert.equal(unseen.strokes,0);assert.equal(unseen.annotations,0);assert.equal(unseen.markers,1);
  assert.equal(engine.getState().leftFloor,1);assert.equal(engine.getState().rightFloor,1);assert.equal(engine.getState().drawing.mode,'off');
  cases.push('export recomposes the whole north-up floor independently of pan, zoom or rotation and reads an undisplayed floor without switching either pane');

  let decoded=0;const convertImage=async href=>{decoded++;return 'data:image/png;base64,'+(await sharp(Buffer.from(href.split(',')[1],'base64')).png().toBuffer()).toString('base64');};
  const portable=await api.prepareRasterImages(frame,{convertImage});assert.ok(portable.rasterImages>0);assert.ok(decoded<portable.rasterImages,'repeated layer conversion is cached');assert.equal(/data:image\/webp/.test(portable.svg),false);
  const output=await sharp(Buffer.from(portable.svg),{unlimited:true}).png().toBuffer();const metadata=await sharp(output).metadata();assert.equal(metadata.width,4096);assert.equal(metadata.height,2304);
  const pixels=await sharp(output).raw().toBuffer({resolveWithObject:true});let cyan=0,red=0,owner=0;
  let backgroundPixels=0;
  for(let i=0;i<pixels.data.length;i+=pixels.info.channels){const r=pixels.data[i],g=pixels.data[i+1],b=pixels.data[i+2];if(r<20&&g>140&&g<195&&b>230)cyan++;if(r>210&&g<110&&b<130)red++;if(r>220&&g>160&&b<110)owner++;if(Math.max(r,g,b)-Math.min(r,g,b)<70&&r>45&&g>45&&b>35)backgroundPixels++;}
  assert.ok(cyan>1000,'drawing rasterized at full resolution');assert.ok(red>100,'red marker and status visible');assert.ok(owner>100,'owner border visible');
  fs.writeFileSync(path.join(__dirname,'mobile-v6-export-bank-1F-4096.png'),output);
  assert.ok(backgroundPixels>1000000,'map artwork must not be a blank dark background');
  const portableUnseen=await api.prepareRasterImages(unseen,{convertImage});const full=await sharp(Buffer.from(portableUnseen.svg),{unlimited:true}).png().toBuffer();assert.equal((await sharp(full).metadata()).width,6144);
  cases.push('the shipped WebP-to-PNG compatibility preparation preserves all map artwork and caches repeated images; real 4096x2304 and 6144x3456 rasterization confirms background, ink, owner color and red markers');

  // Exercise the shipped canvas control flow using a standalone image/Canvas
  // adapter. Pixel decoding is real sharp; this is not a browser Canvas test.
  const oldImage=env.win.Image,oldBlob=env.win.Blob,oldCreate=env.doc.createElement.bind(env.doc),oldObjectURL=env.win.URL.createObjectURL,oldRevoke=env.win.URL.revokeObjectURL;
  const objectURLs=new Map(),canvases=[];let urlIndex=0,revoked=0;
  env.win.Blob=Blob;env.win.URL.createObjectURL=blob=>{const id='blob:test-'+(++urlIndex);objectURLs.set(id,blob);return id;};env.win.URL.revokeObjectURL=id=>{objectURLs.delete(id);revoked++;};
  env.win.Image=class{set src(value){if(!value)return;Promise.resolve().then(async()=>{const bytes=value.startsWith('data:')?Buffer.from(value.split(',')[1],'base64'):Buffer.from(await objectURLs.get(value).arrayBuffer());const converted=await sharp(bytes,{unlimited:true}).png().toBuffer();this._png=converted;const m=await sharp(converted).metadata();this.naturalWidth=m.width;this.naturalHeight=m.height;if(this.onload)this.onload();}).catch(()=>{if(this.onerror)this.onerror();});}};
  env.doc.createElement=function(name){if(name!=='canvas')return oldCreate(name);const canvas={width:0,height:0,getContext(){return{fillRect(){},drawImage(image){canvas._image=image;}};},toDataURL(){return'data:image/png;base64,'+canvas._image._png.toString('base64');},toBlob(callback){setImmediate(()=>callback(new Blob([canvas._image._png],{type:'image/png'})));}};canvases.push(canvas);return canvas;};
  try{const pipelinePNG=await api.rasterize(frame,{});assert.equal((await sharp(Buffer.from(await pipelinePNG.arrayBuffer())).metadata()).width,4096);assert.ok(canvases.length>2);assert.ok(canvases.every(canvas=>canvas.width===1&&canvas.height===1));assert.equal(objectURLs.size,0);assert.equal(revoked,1);}finally{env.win.Image=oldImage;env.win.Blob=oldBlob;env.doc.createElement=oldCreate;env.win.URL.createObjectURL=oldObjectURL;env.win.URL.revokeObjectURL=oldRevoke;}
  cases.push('the shipped rasterization control flow converts WebP layers, composes the full PNG and releases every temporary canvas/object URL using a standalone Canvas/image adapter');

  const nodeBlob=new Blob([output],{type:'image/png'});let uploaded=[],next=0,statusCalls=0,beginCalls=0,cancelCalls=0;
  const bridge={begin:(name,w,h,bytes)=>{beginCalls++;assert.match(name,/\.png$/);assert.equal(w,4096);assert.equal(h,2304);assert.equal(bytes,nodeBlob.size);return JSON.stringify({ok:true,session:'s1',state:'awaiting_permission'});},status:()=>{statusCalls++;return JSON.stringify(statusCalls===1?{ok:true,state:'receiving'}:{ok:true,state:'complete',uri:'content://media/external/images/media/1',path:'Pictures/R6Maps/test.png'});},append:(session,index,data)=>{assert.equal(session,'s1');assert.equal(index,next);assert.ok(data.length<=65536);uploaded.push(Buffer.from(data,'base64'));return JSON.stringify({ok:true,nextIndex:++next});},finish:()=>JSON.stringify({ok:true,state:'saving',pending:true}),cancel:()=>{cancelCalls++;return '{}';}};
  const saved=await api.savePng(nodeBlob,frame,'test.png',{bridge});assert.equal(saved.uri,'content://media/external/images/media/1');assert.equal(Buffer.compare(Buffer.concat(uploaded),output),0);assert.equal(cancelCalls,0);assert.ok(next>1);assert.equal(statusCalls,2);
  cases.push('chunked PNG bridge transfer waits for legacy permission and terminal gallery confirmation and preserves every PNG byte without a full-image base64 string');

  let stop=false;const rejectBridge={...bridge,begin:()=>JSON.stringify({ok:true,session:'s2',state:'receiving'}),append:()=>JSON.stringify({ok:false,error:'storage full',code:'disk_full'}),cancel:()=>{stop=true;return '{}';}};
  await assert.rejects(api.savePng(nodeBlob,frame,'test.png',{bridge:rejectBridge}),/storage full/);assert.equal(stop,true);
  const denied={...bridge,status:()=>JSON.stringify({ok:false,error:'permission denied',code:'permission_denied'})};await assert.rejects(api.savePng(nodeBlob,frame,'test.png',{bridge:denied}),/permission denied/);
  const controller=new AbortController();controller.abort();await assert.rejects(api.savePng(nodeBlob,frame,'test.png',{bridge,signal:controller.signal}),/取消/);
  cases.push('write failures, denied permission and cancellation reject instead of reporting saved, and failed sessions are cleaned up');

  await assert.rejects(api.composeFloor(engine,99,{longEdge:4096}),/有效楼层/);await assert.rejects(api.composeFloor(engine,1,{longEdge:100000}),/清晰度/);
  assert.throws(()=>api.dimensions([0,0,1,0],4096),/画布/);
  cases.push('unknown floors, invalid canvas dimensions and unsupported resolutions are rejected before image allocation or gallery writes');

  let call=0,reported=[],session=0;
  const partialBridge={begin:()=>JSON.stringify({ok:true,session:'p'+(++session),state:'receiving'}),append:(s,i)=>JSON.stringify({ok:true,nextIndex:i+1}),finish:()=>++call===1?JSON.stringify({ok:true,state:'complete',uri:'content://media/1',path:'Pictures/R6Maps/one.png'}):JSON.stringify({ok:false,error:'gallery full'}),cancel:()=>JSON.stringify({ok:true})};
  const tiny=new Blob([Buffer.alloc(80)],{type:'image/png'});
  try{await api.exportFloors(engine,[1,0],{bridge:partialBridge,rasterize:async()=>tiny,onProgress:p=>reported.push(p.phase)});assert.fail('expected partial failure');}catch(error){assert.match(error.message,/gallery full/);assert.equal(error.partialResults.length,1);assert.equal(error.partialResults[0].floor,1);}
  assert.equal(api.isBusy(),false);assert.ok(reported.includes('compose'));assert.ok(reported.includes('render'));assert.ok(reported.includes('save'));
  cases.push('multi-floor export saves one complete image per selection, reports partial success on a later failure and releases its busy state');

  await env.choose('district');assert.equal(engine.getState().availableFloors.length,1);const district=await api.composeFloor(engine,engine.getState().availableFloors[0],{longEdge:4096});assert.equal(district.width,4096);assert.ok(district.svg.includes('data:image/'));
  await env.choose('casino');const casino=env.win.MobileMapData.maps.find(map=>map.id==='casino'),basement=casino.floors.find(floor=>floor.label==='B2');assert.ok(basement);const basementImage=await api.composeFloor(engine,basement.id,{longEdge:6144});assert.equal(basementImage.floor,basement.id);assert.equal(basementImage.width,6144);assert.ok(basementImage.svg.includes('export-Floor '+basement.id));
  cases.push('the real flat District map and Casino B2 also export from their available floor metadata without assuming a first-floor-only layout');

  assert.equal(env.errors.length,0);const report={pass:true,scope:'Shipped full UI/engine/SVGs in JSDOM, fake-indexeddb, real sharp/librsvg 4K/6K rendering, and mocked native bridge; no browser canvas/WebView or Android gallery device test',cases};fs.writeFileSync(path.join(__dirname,'mobile-export-full-dom-regression.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
 }finally{env.engine.destroy();env.dom.window.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
