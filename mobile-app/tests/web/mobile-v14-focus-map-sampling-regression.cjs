const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const sharp=require('sharp');
const {data,source}=require('./mobile-v14-detect-indoor-focus.cjs');
const catalog=JSON.parse(fs.readFileSync(path.join(__dirname,'v14-indoor-focus/focus-catalog.json'),'utf8'));
const modulePath=fs.existsSync(path.join(__dirname,'../mobile-app/web/map-focus.js'))?path.join(__dirname,'../mobile-app/web/map-focus.js'):path.join(__dirname,'mobile-v14-focus-runtime.js');
async function main(){const rows=[],failures=[];for(const meta of data().maps){const dom=new JSDOM('<!doctype html><body></body>',{runScripts:'outside-only'}),win=dom.window;try{
  win.CanvasRenderingContext2D=function(){};
  win.Image=class{set src(href){if(!href.startsWith('data:image/'))return;const input=Buffer.from(href.slice(href.indexOf(',')+1),'base64');sharp(input).metadata().then(async info=>{this.naturalWidth=info.width;this.naturalHeight=info.height;const ratio=Math.min(1,256/info.width,256/info.height);this.pixels=await sharp(input).resize(Math.max(1,Math.round(info.width*ratio)),Math.max(1,Math.round(info.height*ratio))).ensureAlpha().raw().toBuffer();if(this.onload)this.onload();}).catch(error=>this.onerror&&this.onerror(error));}};
  const create=win.document.createElement.bind(win.document);win.document.createElement=tag=>{if(tag!=='canvas')return create(tag);let image;return{width:0,height:0,getContext(){return{drawImage(value){image=value;},getImageData(){return{data:image.pixels};}};}};};
  win.eval(fs.readFileSync(modulePath,'utf8'));const root=new win.DOMParser().parseFromString(source(meta.id),'image/svg+xml').documentElement;
  const expected=catalog[meta.id], result=await win.MobileMapFocus.resolve(root,Array.from(meta.builtinViewBox),Object.assign({},meta,{indoorFocus:expected}),{updated:true});
  const dx=Math.abs(result.x-expected.center[0]),dy=Math.abs(result.y-expected.center[1]);assert.ok(dx<.004&&dy<.004,`${meta.id}: sampling drift ${dx},${dy}`);
  assert.equal(result.source,meta.id==='district'?'metadata-fallback':'floor-alpha');
  rows.push({map:meta.id,pass:true,center:[result.x,result.y],fullResolutionCenter:expected.center,maxNormalizedError:Math.max(dx,dy),source:result.source});console.log('PASS '+meta.id+' '+Math.max(dx,dy).toFixed(6));
}catch(error){failures.push({map:meta.id,error:error.stack});console.error('FAIL '+meta.id+': '+error.message);}finally{win.close();}}
const report={pass:failures.length===0,caseCount:rows.length,mapCount:rows.length,maxNormalizedError:Math.max(...rows.map(row=>row.maxNormalizedError)),rows,failures,scope:'Node/JSDOM runtime resolver uses actual embedded WebP images decoded and sampled to 256px by sharp through mock Image/canvas. Compared to full raster alpha64 bounds for all 29 maps. Not a browser/phone rendering test.'};fs.writeFileSync(path.join(__dirname,'mobile-v14-focus-map-sampling-regression.json'),JSON.stringify(report,null,2)+'\n');if(failures.length)process.exitCode=1;}
main().catch(error=>{console.error(error);process.exitCode=1;});
