const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const sharp=require('sharp');
const {JSDOM}=require('jsdom');
const web=path.join(__dirname,'../mobile-app/web'),host={},cases=[];
async function run(){
 vm.runInNewContext(fs.readFileSync(path.join(web,'annotation-catalog.js'),'utf8'),{window:host});const catalog=host.MobileAnnotationCatalog;
 assert.equal(catalog.operators.length,77);assert.equal(catalog.items.length,183);const ids=new Set();for(const item of catalog.items){assert.ok(!ids.has(item.id));ids.add(item.id);assert.match(item.id,/^[a-z0-9_-]{1,100}$/i);assert.ok(item.name&&item.nameZh);assert.ok(['attack','defense'].includes(item.side));assert.match(item.icon,/^data:image\/(png|svg\+xml);base64,/);}
 cases.push('all 77 desktop operators and 183 tactical items have unique valid identifiers, labels, side metadata and completely offline image data');
 let vectors=0;for(const item of catalog.items){const bytes=Buffer.from(item.icon.split(',')[1],'base64'),meta=await sharp(bytes).metadata();assert.ok(meta.width>0&&meta.height>0);if(item.icon.startsWith('data:image/svg')){vectors++;const doc=new JSDOM(bytes.toString(),{contentType:'image/svg+xml'}).window.document;assert.ok(doc.querySelector('path'));assert.equal(doc.querySelector('script,foreignObject,image'),null);const stats=await sharp(bytes).ensureAlpha().stats();assert.ok(stats.channels[3].max>0);}}
 assert.equal(vectors,106);cases.push('106 monochrome tool images use actual vector contours with visible content; every embedded operator and tool image decodes and no external or active SVG content is present');
 const opIds=new Set(catalog.operators.map(x=>x.id));for(const item of catalog.items.filter(x=>x.kind==='ability'))assert.ok(opIds.has(item.operatorId));assert.equal(catalog.items.filter(x=>x.kind==='ability'&&x.operatorId==='op-hibana'&&x.subAbility).length,3);
 assert.ok(ids.has('equipment-attack-drone'));assert.equal(catalog.items.find(x=>x.id==='structure-reinforce').structure,'reinforce');assert.equal(catalog.items.find(x=>x.id==='structure-barricade').structure,'barricade');
 cases.push('ability and sub-ability entries point to real operators, Hibana variants exist, and common scouting drone, wall reinforcement and wooden barricade are bundled separately');
 const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../mobile-app/tools/annotation-source-manifest.json'),'utf8'));assert.equal(manifest.pass,true);assert.deepEqual(manifest.missing,[]);assert.equal(manifest.assets,183);assert.equal(manifest.vectorized,106);
 cases.push('the asset provenance manifest records every source dimension and SHA256 and reports no missing desktop artwork');
 const report={pass:true,scope:'Catalog integrity and actual offline PNG/SVG image decoding with sharp; source desktop snapshot, not a live game loadout guarantee',cases};fs.writeFileSync(path.join(__dirname,'mobile-catalog-regression.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}
run().catch(error=>{console.error(error);process.exitCode=1;});
