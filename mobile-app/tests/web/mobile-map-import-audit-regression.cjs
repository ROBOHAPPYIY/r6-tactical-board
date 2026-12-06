'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const isolatedTool = path.resolve(__dirname,'../mobile-app/tools/audit-map-import.cjs');
const tool = fs.existsSync(isolatedTool) ? isolatedTool : path.resolve(__dirname,'../../tools/audit-map-import.cjs');
const { scan } = require(tool);
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const groups = [];
const svgNs = 'http://www.w3.org/2000/svg';

async function main() {
  const baseline = await scan();
  assert(baseline.noFindings);
  assert.deepEqual([baseline.counts.maps,baseline.counts.effectiveFloors,baseline.counts.actualFloorGroups],[29,114,113]);
  assert.deepEqual(baseline.counts.app,{calls:{occurrences:2943,distinctNames:1586},spawns:{occurrences:89,distinctNames:87}});
  assert.deepEqual([baseline.counts.raw.calls.textElements,baseline.counts.raw.calls.blank,baseline.counts.raw.spawns.textElements,baseline.counts.raw.spawns.excludedCodeParts],[2959,16,178,89]);
  assert.equal(baseline.mapNames.importable,29);
  assert.equal(baseline.vocabulary.valid,1664);
  assert.equal(baseline.snapshotSources['dataMap.json'].sha256,'fffdc14987656ad70eef0eaa2a35f73d9a8cc1684774ea6183dcea651a98311b');
  assert.equal(baseline.snapshotSources['zh.json'].sha256,'31198e3442e79d252871cb746a6532ecf8910afdf56bb88616a1c7f038ab72d3');
  assert.deepEqual(baseline.maps.filter(m=>m.layers.suffixes.length).map(m=>[m.id,m.layers.suffixes.map(r=>r.id).sort()]),[
    ['casino',['2-fh-7']],['villa',['2-bw-2','2-fh-1']]]);
  assert.deepEqual(baseline.expectedIdentifiers.map(r=>[r.map,r.name,r.occurrences]),[['kanal','"L"',2]]);
  assert.equal(baseline.maps.find(m=>m.range.status==='flat-single-view').id,'district');
  groups.push('All packaged maps pass fixed dataMap/zh fingerprints, floor ranges, exported numbered layers and player-visible callout counts.');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'r6-map-import-'));
  const mapDir = path.join(tmp,'maps');
  fs.mkdirSync(mapDir);
  // This map and its dictionary are absent from the package. Its exact txt-7 and
  // ip-3 IDs are detail layers; their suffixes must not turn them into callouts.
  const map = {id:'futureaudit',name:'Future Audit',revision:2,minFloorNumber:0,maxFloorNumber:2};
  const catalog = {maps:[map],mapLayers:['txt','ip','txt-7','ip-3','future','fh'].map(id=>({id}))};
  const language = {maps:{'Future Audit':'未来地图'},calls:{futureaudit:{'Nacre Studio':'珠光工作室',Room:'房间'}},
    spawns:{futureaudit:{'Nacre Spawn':'珠光出生点'}}};
  const body = '<svg:g id="Floor 0"><svg:g id="0-txt"><svg:text>Nacre Studio</svg:text></svg:g>'+
    '<svg:g id="0-ip"><svg:text><svg:tspan>A</svg:tspan><svg:tspan>Nacre Spawn</svg:tspan></svg:text></svg:g>'+
    '<svg:g id="0-txt-7"><svg:text>Detail badge</svg:text></svg:g>'+
    '<svg:g id="0-ip-3"><svg:text>Second badge</svg:text></svg:g>'+
    '<svg:g id="0-future-1"><svg:g id="0-vector-id"><svg:rect width="4" height="4"/></svg:g></svg:g></svg:g>'+
    '<svg:g id="Floor 2"/>';
  function xml(content) {
    return '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\n<!-- source header -->\n'+
      '<svg:svg xmlns:svg="'+svgNs+'" viewBox="0 0 100 100">'+content+'</svg:svg><!-- end -->';
  }
  function save(data, words, text, manifest=true) {
    const sources = {};
    for(const [key,value] of Object.entries({'dataMap.json':JSON.stringify(data),'zh.json':JSON.stringify(words),'maps/futureaudit.svg':text})){
      fs.writeFileSync(path.join(tmp,key),value);
      sources[key]={url:'https://example.test/'+key,fetchedUtc:'2026-01-01T00:00:00Z',bytes:Buffer.byteLength(value),sha256:hash(value)};
    }
    const manifestFile=path.join(tmp,'sources.json');
    if(manifest)fs.writeFileSync(manifestFile,JSON.stringify(sources));
    else if(fs.existsSync(manifestFile))fs.unlinkSync(manifestFile);
  }
  try {
    save(catalog,language,xml(body));
    const result=await scan({snapshots:tmp,mapDir});
    assert.deepEqual(result.findings,[]);
    assert.equal(result.maps[0].id,map.id);
    assert.equal(result.counts.raw.calls.expectedNamedOccurrences,1);
    assert.equal(result.counts.raw.spawns.expectedNamedOccurrences,1);
    assert.equal(result.counts.app.calls.occurrences,1);
    assert.equal(result.counts.app.spawns.occurrences,1);
    assert.equal(result.counts.raw.spawns.excludedCodeParts,1);
    assert.deepEqual(result.maps[0].layers.suffixes.map(r=>[r.id,r.expected]),[['0-future-1',true]]);
    assert(result.maps[0].transform.svgPrefixNormalized);
    assert.notEqual(result.maps[0].transform.inputSha256,result.maps[0].transform.engineInputSha256);
    assert.equal(result.snapshotSources['maps/futureaudit.svg'].sha256,hash(xml(body)));
    assert(result.vocabulary.sourceApplied);
    assert(Object.values(result.snapshotSources).every(r=>r.verifiedByManifest));
    groups.push('A new external SVG, its Chinese language rows and its new detail layers load through the shipping web engine.');
    groups.push('Exact numbered layer IDs precede suffix fallback, embedded artwork IDs and mixed spawn codes are excluded.');
    groups.push('XML declaration, BOM, comments and prefixed SVG elements normalize without changing floor or label semantics; raw bytes match the source receipt.');

    const brokenBody=body.replace('<svg:text>Nacre Studio</svg:text>','<svg:text>Never Translated</svg:text>'.repeat(2)+
      '<svg:text><svg:tspan x="1">Room</svg:tspan><svg:tspan x="2">Mystery</svg:tspan></svg:text>')+
      '<svg:g id="bg-missing"><svg:rect width="1" height="1"/></svg:g><svg:g id="bg-fh"/><svg:g id="bg-fh"/>';
    save({...catalog,maps:[{...map,maxFloorNumber:3},{...map,id:'absentaudit',name:'Absent'}]},
      {...language,maps:{},calls:{futureaudit:{...language.calls.futureaudit,'broken name':''}}},xml(brokenBody));
    const flawed=await scan({snapshots:tmp,mapDir});
    const has=(kind,predicate=()=>true)=>flawed.findings.some(f=>f.kind===kind&&predicate(f));
    assert(has('untranslated',f=>f.name==='Never Translated'&&f.occurrences===2));
    assert(has('untranslated',f=>f.name==='Room Mystery'&&f.partial));
    assert(has('unclassified-layer',f=>f.id==='bg-missing'));
    assert(has('duplicate-id',f=>f.id==='bg-fh'&&f.count===2));
    assert(has('catalog-floor-range') && has('no-upstream-chinese-map-name'));
    assert(has('missing-map-svg',f=>f.map==='absentaudit'));
    assert(has('invalid-translation-rows',f=>f.skipped===1));
    groups.push('Unknown and partially translated locations, duplicate and unknown layer groups, missing maps, absent map names and inconsistent floor ranges all surface in the report.');

    const large={...language.maps};
    for(let i=0;i<256;i++)large['future-'+i]='未来';
    save(catalog,{...language,maps:large},xml(body));
    const oversized=await scan({snapshots:tmp,mapDir});
    assert.equal(oversized.mapNames.covered,1);
    assert.equal(oversized.mapNames.importable,0);
    assert.equal(oversized.mapNames.localHistoryLimit,512);
    assert(oversized.findings.some(f=>f.kind==='map-name-table-rejected'));
    groups.push('An offer with 257 map-name entries is rejected even though the bounded on-device history holds 512 names.');

    save(catalog,language,xml(body));
    const receiptFile=path.join(tmp,'sources.json');
    const dated=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
    dated['zh.json'].lastModified='Mon, 01 Jan 2001 00:00:00 GMT';
    fs.writeFileSync(receiptFile,JSON.stringify(dated));
    const older=await scan({snapshots:tmp,mapDir});
    assert.equal(older.vocabulary.sourceApplied,false);
    assert(older.vocabulary.reason.includes('较新'));
    assert(older.findings.some(f=>f.kind==='untranslated' && f.name==='Nacre Studio'));
    groups.push('A dated older official vocabulary uses the production decision to retain the newer bundled dictionary and records why.');

    for(const [bad,message] of [['<svg>',/XML|namespace/],['<svg xmlns="urn:other"/>',/namespace/],
      ['<!DOCTYPE svg>'+xml(body),/declaration/],[xml(body+'<svg:image href="art.png"/>'),/external/]]){
      save(catalog,language,bad);
      const rejected=await scan({snapshots:tmp,mapDir});
      assert.deepEqual(rejected.failedMaps,[map.id]);
      assert.match(rejected.findings.find(f=>f.kind==='map-import-failed').reason,message);
    }
    const sibling={...map,id:'zzvalid',name:'Sibling'};
    save({...catalog,maps:[map,sibling]},{...language,maps:{...language.maps,Sibling:'另一张图'}},xml(body));
    const secondFile='maps/zzvalid.svg';
    const second=xml('<svg:g id="Floor 0"><svg:rect width="1" height="1"/></svg:g><svg:g id="Floor 2"/>');
    fs.writeFileSync(path.join(tmp,secondFile),second);
    const manifest=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
    manifest[secondFile]={url:'https://example.test/'+secondFile,bytes:Buffer.byteLength(second),sha256:hash(second)};
    fs.writeFileSync(receiptFile,JSON.stringify(manifest));
    fs.appendFileSync(path.join(mapDir,'futureaudit.svg'),' ');
    const tampered=await scan({snapshots:tmp,mapDir});
    assert.equal(tampered.noFindings,false);
    assert.deepEqual(tampered.failedMaps,[map.id]);
    assert.match(tampered.findings.find(f=>f.kind==='map-import-failed').reason,/bytes|SHA-256/);
    assert.equal(tampered.counts.maps,1);
    assert.equal(tampered.maps[0].id,sibling.id);
    fs.appendFileSync(path.join(tmp,'zh.json'),' ');
    await assert.rejects(scan({snapshots:tmp,mapDir}),/bytes|SHA-256/);
    groups.push('Malformed XML, non-SVG roots, DTDs, external pictures and tampered map bytes are reported; unaffected maps still run. A damaged shared dictionary fails the audit.');
  } finally {
    assert.equal(path.dirname(tmp),os.tmpdir());
    assert(path.basename(tmp).startsWith('r6-map-import-'));
    fs.rmSync(tmp,{recursive:true,force:true});
  }
  fs.writeFileSync(path.join(__dirname,'mobile-map-import-audit-regression.json'),JSON.stringify({pass:true,cases:groups},null,2)+'\n');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
