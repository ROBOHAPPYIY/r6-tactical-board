/* Replays the unmodified Java HTTPS result through the shipped web adapters. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const sharp=require('sharp');
const {runtime}=require('./mobile-drawing-full-dom-regression.cjs');
const root=path.resolve(__dirname,'..'),cases=[],clone=x=>JSON.parse(JSON.stringify(x)),hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const installedPath=path.join(__dirname,'mobile-v15-live-installed-catalog.json'),checkPath=path.join(__dirname,'mobile-v15-live-native-check.json');
const native=JSON.parse(fs.readFileSync(installedPath,'utf8')),checked=JSON.parse(fs.readFileSync(checkPath,'utf8'));
const changeIds=['equipment-attack-drone','structure-barricade','structure-reinforce'];
async function run(){
 const env=await runtime(),{win,doc,engine,byId,click,until}=env,requests=[];
 try{
  await until(()=>engine.getState().annotations.ready);
  const baseline=clone(win.MobileAnnotationCatalog),beforeItems=new Map(baseline.items.map(item=>[item.id,item]));
  assert.equal(native.ok,true);assert.equal(checked.ok,true);assert.equal(native.revision,checked.revision);
  const cleaned=win.MobileCatalogUpdates.validate(native.catalog);
  assert.equal(cleaned.operators.length,baseline.operators.length);assert.equal(cleaned.items.length,baseline.items.length);
  const changed=cleaned.items.filter(item=>Object.keys(item).some(key=>item[key]!==beforeItems.get(item.id)?.[key]));
  const cameraId='equipment-defense-camera', archivedCamera=cleaned.items.find(item=>item.id===cameraId);
  const currentCamera=beforeItems.get(cameraId);
  assert.deepEqual([archivedCamera.name,archivedCamera.nameZh],['Default Camera','固定摄像头']);
  assert.deepEqual([currentCamera.name,currentCamera.nameZh],['Watch Camera','监控摄像头']);
  assert.deepEqual(clone(archivedCamera),{...currentCamera,name:'Default Camera',nameZh:'固定摄像头'});
  assert.deepEqual(clone(changed.map(item=>item.id).sort()),[...changeIds,cameraId].sort());
  assert.equal(checked.summary.operatorsAdded,0);assert.equal(checked.summary.itemsAdded,0);assert.equal(checked.summary.itemsUpdated,3);
  assert.equal(cleaned.items.find(item=>item.id==='equipment-attack-drone').nameZh,'无人机');
  cases.push('The original v15 HTTPS result still reports three changed items. Compared with the current 77-operator and 183-item bundle its only additional difference is the two camera names corrected in v45.');

  engine.setAnnotationMode(true);engine.chooseAnnotation('equipment-attack-drone');env.stroke('left',[[350,180]]);
  const droneBefore=clone(engine.getState().annotations.selectedRecord),selectedId=droneBefore.id;
  const droneNode=()=>byId('map-left').querySelector('[data-annotation-id="'+selectedId+'"]');
  assert.equal(droneNode().querySelector('image').getAttribute('href'),beforeItems.get('equipment-attack-drone').icon);
  win.fetch=async raw=>{const url=new URL(raw,win.location.href);requests.push(url.pathname+url.search);return{ok:true,json:async()=>url.pathname==='/api/catalog/status'?{ok:true,catalog:null,revision:null}:url.pathname==='/api/catalog/check'?clone(checked):url.pathname==='/api/catalog/install'?clone(native):url.pathname==='/api/maps/check'?{ok:true,maps:win.MobileMapData.maps.map(map=>({id:map.id,name:map.name,revision:map.revision,minFloorNumber:map.minFloorNumber,maxFloorNumber:map.maxFloorNumber}))}:{ok:true,installed:[]}};};
  click('map-switch');click('update-open');click('update-check');await until(()=>!win.MobileResourceUpdates.getState().busy&&win.MobileResourceUpdates.getState().catalog.update);
  assert.match(byId('update-list').textContent,/新增干员 0/);assert.match(byId('update-list').textContent,/变更图标 3/);
  assert.equal(requests.some(url=>url.startsWith('/api/catalog/install')),false);assert.equal(droneNode().querySelector('image').getAttribute('href'),beforeItems.get('equipment-attack-drone').icon);
  cases.push('the shipped unified update UI displays the actual native metadata check and does not change or download icons until manual installation');

  click('update-install');await until(()=>!win.MobileResourceUpdates.getState().busy&&win.MobileCatalogUpdates.getState().revision===native.revision);
  const actualDrone=cleaned.items.find(item=>item.id==='equipment-attack-drone');
  assert.equal(droneNode().querySelector('image').getAttribute('href'),actualDrone.icon);
  const after=(await engine.getAnnotationFloorSnapshot(engine.getState().leftFloor)).records.find(record=>record.id===selectedId);
  assert.equal(after.itemId,droneBefore.itemId);assert.equal(after.x,droneBefore.x);assert.equal(after.y,droneBefore.y);assert.equal(engine.getState().annotations.canUndo,true);
  assert.equal(win.MobileAnnotationCatalog.operators.length,77);assert.equal(win.MobileAnnotationCatalog.items.length,183);
  cases.push('manual installation of the native output redraws an already placed drone with its downloaded PNG while preserving its stable ID, coordinates and undo history');

  click('updates-close');click('close-picker');click('marker-button');doc.querySelector('[data-category="equipment"]').click();doc.querySelector('[data-side="attack"]').click();
  let card=doc.querySelector('.annotation-card[data-item-id="equipment-attack-drone"]');assert.ok(card);assert.equal(card.querySelector('span').textContent,'无人机');assert.equal(card.querySelector('img').getAttribute('src'),actualDrone.icon);
  doc.querySelector('[data-side="defense"]').click();
  for(const [itemId,label,points] of [['structure-reinforce','加固',[[190,190],[240,190]]],['structure-barricade','封阻',[[260,210],[310,210]]]]){
   card=doc.querySelector('.annotation-card[data-item-id="'+itemId+'"]');assert.ok(card);assert.equal(card.querySelector('span').textContent,label);assert.equal(card.querySelector('img').getAttribute('src'),cleaned.items.find(item=>item.id===itemId).icon);card.click();
   points.forEach(point=>env.stroke('left',[point]));assert.equal(engine.getState().annotations.selectedRecord.itemId,itemId);assert.ok(Number.isFinite(engine.getState().annotations.selectedRecord.x2));
   click('annotation-choose');doc.querySelector('[data-category="equipment"]').click();doc.querySelector('[data-side="defense"]').click();
  }
  click('annotations-close');await engine.flushAnnotations();
  const snapshot=await engine.getAnnotationFloorSnapshot(engine.getState().leftFloor);assert.equal(snapshot.records.length,3);
  cases.push('actual downloaded Drone, Reinforce and Barricade names/PNGs appear in the correct menus; both updated structures still use two-endpoint placement');

  const frame=await win.MobileMapExport.composeFloor(engine,engine.getState().leftFloor,{longEdge:4096}),parsed=new win.DOMParser().parseFromString(frame.svg,'image/svg+xml');
  const annotationLayer=parsed.querySelector('[data-export-layer="annotations"]'),exportDrone=annotationLayer.querySelector('[data-annotation-id="'+selectedId+'"]');
  assert.equal(exportDrone.querySelector('image').getAttribute('href'),actualDrone.icon);assert.equal(frame.annotations,3);assert.equal(parsed.querySelector('button'),null);assert.equal(parsed.querySelector('.map-annotation-handle'),null);
  for(const record of snapshot.records.filter(record=>record.id!==selectedId)){assert.ok(annotationLayer.querySelector('[data-annotation-id="'+record.id+'"] rect'));}
  cases.push('the real complete-floor export embeds the exact native-downloaded PNG and preserves both updated structure geometries without editor controls');

  const imageEvidence=[];
  for(const item of changed){const bytes=Buffer.from(item.icon.split(',')[1],'base64'),decoded=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});let visible=0;for(let i=3;i<decoded.data.length;i+=4)if(decoded.data[i]>0)visible++;assert.ok(visible>100);imageEvidence.push({id:item.id,sha256:hash(bytes),width:decoded.info.width,height:decoded.info.height,visiblePixels:visible});}
  const portable=await win.MobileMapExport.prepareRasterImages(frame,{convertImage:async href=>'data:image/png;base64,'+(await sharp(Buffer.from(href.split(',')[1],'base64')).png().toBuffer()).toString('base64')});
  const png=await sharp(Buffer.from(portable.svg),{unlimited:true}).png().toBuffer(),metadata=await sharp(png).metadata();assert.equal(metadata.width,4096);
  const without=new win.DOMParser().parseFromString(portable.svg,'image/svg+xml');without.querySelector('[data-annotation-id="'+selectedId+'"] image').remove();
  const withoutPng=await sharp(Buffer.from(new win.XMLSerializer().serializeToString(without)),{unlimited:true}).png().toBuffer();
  const rendered=await sharp(png).ensureAlpha().raw().toBuffer(),absent=await sharp(withoutPng).ensureAlpha().raw().toBuffer();let differentPixels=0;
  for(let i=0;i<rendered.length;i+=4)if(rendered[i]!==absent[i]||rendered[i+1]!==absent[i+1]||rendered[i+2]!==absent[i+2])differentPixels++;
  assert.ok(differentPixels>100,'downloaded drone PNG must render actual visible pixels');
  const imagePath=path.join(__dirname,'mobile-v15-live-native-bank-4096.png');fs.writeFileSync(imagePath,png);
  cases.push('sharp decodes all three genuinely downloaded PNGs and a 4096px complete Bank export renders the updated drone as visible pixels rather than a missing image');
  assert.equal(env.errors.length,0);
  const reviewedFiles=['mobile-app/web/update-http.js','mobile-app/web/catalog-updates.js','mobile-app/web/resource-updates.js','mobile-app/web/app.js','mobile-app/web/annotations-ui.js','mobile-app/web/map-annotations.js','mobile-app/web/map-engine.js','mobile-app/web/map-export.js','mobile-app/web/index.html','work/mobile-v15-live-native-check.json','work/mobile-v15-live-installed-catalog.json'];
  const report={pass:true,scope:'Actual native Java HTTPS check/install JSON is replayed unchanged through shipped web adapters and JSDOM app; real SVG placement and sharp/librsvg PNG decoding/rendering. Native network execution is evidenced separately; this test does not use a browser, emulator or phone.',cases,actualSource:{revision:native.revision,operators:77,items:183,operatorsAdded:0,itemsAdded:0,itemsUpdated:3},imageEvidence,render:{path:path.relative(root,imagePath).replaceAll('\\','/'),sha256:hash(png),width:metadata.width,height:metadata.height,downloadedIconDifferentPixels:differentPixels},reviewedHashes:Object.fromEntries(reviewedFiles.map(file=>[file,hash(fs.readFileSync(path.join(root,file)))]))};
  fs.writeFileSync(path.join(__dirname,'mobile-v15-native-web-live-regression.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
 }finally{engine.destroy();env.dom.window.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
