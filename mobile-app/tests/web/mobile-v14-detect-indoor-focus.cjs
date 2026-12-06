/* Build evidence from the semantic N-pic transparent indoor images, not the bg-pic satellite image.
 * No browser or GPU. Run: node work/mobile-v14-detect-indoor-focus.cjs
 * The runtime equivalent can read N-pic pixels through Image/canvas at a small sampling size.
 */
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { JSDOM } = require('jsdom');
const sharp = require('sharp');
const root = path.join(__dirname, '..'), web = path.join(root, 'mobile-app/web');
const target = path.join(__dirname, 'v14-indoor-focus'); fs.mkdirSync(target, {recursive:true});
function data() { const c = {window:{}}; vm.runInNewContext(fs.readFileSync(path.join(web, 'map-data.js'),'utf8'), c); return c.window.MobileMapData; }
function source(id) { const c={window:{}}; vm.runInNewContext(fs.readFileSync(path.join(web,'img/maps',id+'.js'),'utf8'),c); return c.window.__R6_OFFLINE__.maps[id]; }
const multiply=(a,b)=>[a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
function matrix(text) {
  let m=[1,0,0,1,0,0];
  for (const match of String(text || '').matchAll(/([A-Za-z]+)\s*\(([^)]*)\)/g)) {
    const a=match[2].trim().split(/[ ,]+/).map(Number); let n;
    if(match[1]==='translate')n=[1,0,0,1,a[0],a[1]||0];
    else if(match[1]==='scale')n=[a[0],0,0,a[1]===undefined?a[0]:a[1],0,0];
    else if(match[1]==='matrix')n=a;
    else if(match[1]==='rotate'){const r=a[0]*Math.PI/180,c=Math.cos(r),s=Math.sin(r);n=[c,s,-s,c,0,0];if(a.length>1)n=multiply(multiply([1,0,0,1,a[1],a[2]],n),[1,0,0,1,-a[1],-a[2]]);}
    else throw new Error('Unsupported transform '+match[0]);
    m=multiply(m,n);
  }
  return m;
}
function cumulative(node){const chain=[];for(let n=node;n&&n.localName!=='svg';n=n.parentElement)chain.unshift(n);return chain.reduce((m,n)=>multiply(m,matrix(n.getAttribute('transform'))),[1,0,0,1,0,0]);}
const point=(m,x,y)=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]];
function rectBounds(node,alpha){const x=Number(node.getAttribute('x')||0),y=Number(node.getAttribute('y')||0),w=Number(node.getAttribute('width')),h=Number(node.getAttribute('height')),m=cumulative(node);const [ax,ay,aw,ah]=alpha||[0,0,1,1]; const p=[[ax,ay],[ax+aw,ay],[ax,ay+ah],[ax+aw,ay+ah]].map(([u,v])=>point(m,x+u*w,y+v*h));return [Math.min(...p.map(t=>t[0])),Math.min(...p.map(t=>t[1])),Math.max(...p.map(t=>t[0])),Math.max(...p.map(t=>t[1]))];}
async function alphaBounds(node){
  const href=node.getAttribute('href')||node.getAttribute('xlink:href')||'';if(!/^data:image\//.test(href))throw new Error('No embedded raster '+node.id);
  const buffer=Buffer.from(href.slice(href.indexOf(',')+1),'base64'),{data,info}=await sharp(buffer).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const rows=new Uint32Array(info.height),columns=new Uint32Array(info.width);let x0=info.width,y0=info.height,x1=-1,y1=-1,pixels=0;
  for(let y=0;y<info.height;y++)for(let x=0;x<info.width;x++)if(data[(y*info.width+x)*4+3]>=64){rows[y]++;columns[x]++;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);pixels++;}
  if(x1<0)return null;
  const rawNormalized=[x0/info.width,y0/info.height,(x1-x0+1)/info.width,(y1-y0+1)/info.height],peakRow=Math.max(...rows),peakColumn=Math.max(...columns),minimumPixels=Math.ceil(2*Math.max(1,info.width/256,info.height/256)),rowMinimum=Math.min(peakRow,Math.max(minimumPixels,Math.ceil(peakRow*.005))),columnMinimum=Math.min(peakColumn,Math.max(minimumPixels,Math.ceil(peakColumn*.005)));
  x0=columns.findIndex(n=>n>=columnMinimum);y0=rows.findIndex(n=>n>=rowMinimum);x1=columns.length-1;y1=rows.length-1;while(columns[x1]<columnMinimum)x1--;while(rows[y1]<rowMinimum)y1--;
  return {normalized:[x0/info.width,y0/info.height,(x1-x0+1)/info.width,(y1-y0+1)/info.height],rawNormalized,raster:[info.width,info.height],occupied:pixels/(info.width*info.height),rowMinimum,columnMinimum};
}
function union(list){return [Math.min(...list.map(b=>b[0])),Math.min(...list.map(b=>b[1])),Math.max(...list.map(b=>b[2])),Math.max(...list.map(b=>b[3]))];}
const round=n=>Math.round(n*1e6)/1e6;
async function inspect(meta){
  const svg=source(meta.id), dom=new JSDOM(svg,{contentType:'image/svg+xml'}),doc=dom.window.document,root=doc.documentElement;
  const box=root.getAttribute('viewBox').trim().split(/[ ,]+/).map(Number),sources=[];
  const indoorIds=new Set(meta.floors.filter(f=>f.label!=='屋顶').map(f=>f.id));
  for(const node of doc.querySelectorAll('image'))if(/^-?\d+-pic$/.test(node.id)&&indoorIds.has(Number(node.id.split('-pic')[0]))){const alpha=await alphaBounds(node);if(!alpha)continue;sources.push({id:node.id,floor:Number(node.id.split('-pic')[0]),rect:rectBounds(node),bounds:rectBounds(node,alpha.normalized),rawBounds:rectBounds(node,alpha.rawNormalized),alpha:alpha.normalized,rawAlpha:alpha.rawNormalized,raster:alpha.raster,occupied:alpha.occupied,rowMinimum:alpha.rowMinimum,columnMinimum:alpha.columnMinimum});}
  const hasIndoor=sources.length>0; let bounds;
  if(hasIndoor)bounds=union(sources.map(item=>item.bounds));
  else bounds=[box[0],box[1],box[0]+box[2],box[1]+box[3]];
  bounds=[Math.max(box[0],bounds[0]),Math.max(box[1],bounds[1]),Math.min(box[0]+box[2],bounds[2]),Math.min(box[1]+box[3],bounds[3])];
  const normalized=[(bounds[0]-box[0])/box[2],(bounds[1]-box[1])/box[3],(bounds[2]-bounds[0])/box[2],(bounds[3]-bounds[1])/box[3]].map(round),center=[normalized[0]+normalized[2]/2,normalized[1]+normalized[3]/2].map(round);
  const evidence={id:meta.id,name:meta.nameZh,center,bounds:normalized,method:hasIndoor?'union-nonroof-floor-pic-alpha64-projection005':'flat-map-canvas',floorIds:sources.map(item=>item.floor),coordinateSpace:box,sources,needsReview:!hasIndoor?'No separate floor images: District is a single complete playable map; keep its playable canvas center.':null};
  for(const node of [...root.querySelectorAll('g')]){const match=/^Floor (-?\d+)$/.exec(node.id);if(match){if(Number(match[1])!==Math.min(...sources.map(t=>t.floor).filter(f=>f>=1)))node.remove();else{node.setAttribute('display','inline');for(const child of [...node.children])if(child.localName!=='image'||!/-pic$/.test(child.id))child.remove();}}}
  const bg=doc.getElementById('Background');if(bg){const background=doc.getElementById('bg-pic')||[...bg.children].find(n=>n.localName==='image');for(const n of [...bg.children])if(n!==background)n.remove();}
  // librsvg on this machine cannot paint embedded WebP; decode to PNG for evidence images only.
  for(const node of root.querySelectorAll('image')){const href=node.getAttribute('href')||node.getAttribute('xlink:href')||'';if(!/^data:image\//.test(href))continue;const png=await sharp(Buffer.from(href.slice(href.indexOf(',')+1),'base64')).resize({width:1024,height:1024,fit:'inside',withoutEnlargement:true}).png().toBuffer();node.removeAttribute('href');node.setAttributeNS('http://www.w3.org/1999/xlink','xlink:href','data:image/png;base64,'+png.toString('base64'));}
  root.setAttribute('width','640');root.setAttribute('height','360');
  const add=(name,attrs)=>{const n=doc.createElementNS('http://www.w3.org/2000/svg',name);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,String(v));root.append(n);};
  const size=box[2]/80;
  add('rect',{x:bounds[0],y:bounds[1],width:bounds[2]-bounds[0],height:bounds[3]-bounds[1],fill:'none',stroke:'#ffb842','stroke-width':box[2]/330});
  for(const[x,y,color]of [[box[0]+box[2]/2,box[1]+box[3]/2,'#00d5ff'],[box[0]+box[2]*center[0],box[1]+box[3]*center[1],'#ffb842']]){add('circle',{cx:x,cy:y,r:size*.6,fill:color,stroke:'#000','stroke-width':size*.15});add('path',{d:`M${x-size*1.4},${y}h${size*2.8} M${x},${y-size*1.4}v${size*2.8}`,fill:'none',stroke:color,'stroke-width':size*.22});}
  const imagePath=path.join(target,meta.id+'.png');await sharp(Buffer.from(root.outerHTML)).png().toFile(imagePath); dom.window.close(); return evidence;
}
async function main(){
  const records=[];for(const meta of data().maps){const record=await inspect(meta);records.push(record);console.log(record.id,JSON.stringify(record.center),JSON.stringify(record.bounds),record.floorIds.join(','));}
  fs.writeFileSync(path.join(target,'focus-evidence.json'),JSON.stringify({method:'For every map, use alpha >=64 pixels of semantic N-pic floor screenshots excluding floors labelled roof. Trim edge row/column occupancy below 0.5% of its respective peak, minimum equivalent to 2 pixels at 256px sampling resolution (capped to peak for tiny images), preserving multiple real sections. Union all cleaned playable floors after each image and ancestor SVG transform, then clip to viewBox. One center for the entire map and all floors. Raw and cleaned bounds retained. District has no separate floor raster and uses full playable map center.',maps:records},null,2)+'\n');
  fs.writeFileSync(path.join(target,'focus-catalog.json'),JSON.stringify(Object.fromEntries(records.map(r=>[r.id,{center:r.center,bounds:r.bounds,method:r.method} ])),null,2)+'\n');
  for(let start=0;start<records.length;start+=15){const slice=records.slice(start,start+15),cols=5,rows=Math.ceil(slice.length/cols),tiles=[];for(let i=0;i<slice.length;i++){const r=slice[i],x=(i%cols)*320,y=Math.floor(i/cols)*215;tiles.push({input:await sharp(path.join(target,r.id+'.png')).resize(320,180).toBuffer(),left:x,top:y});const label=`<svg width="320" height="35"><rect width="320" height="35" fill="#151a22"/><text x="8" y="15" font-family="sans-serif" font-size="12" fill="#fff">${r.id} / ${r.floorIds.length} indoor floors</text><text x="8" y="29" font-family="sans-serif" font-size="11" fill="#ffb842">center: ${r.center.join(', ')}</text></svg>`;tiles.push({input:Buffer.from(label),left:x,top:y+180});}await sharp({create:{width:320*cols,height:rows*215,channels:3,background:'#151a22'}}).composite(tiles).png().toFile(path.join(target,`contact-${start/15+1}.png`));}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={data,source,matrix,cumulative,rectBounds,alphaBounds,union,inspect};
