'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const han = value => typeof value === 'string' && /[\u3400-\u9fff]/.test(value);
const groups = ['calls', 'spawns'];
const structural = ['pic', 'bg', 'strat', 'backdrop'];
const dedicated = ['txt', 'ip', 'bmb', 'sec', 'hst'];
const app = path.resolve(__dirname, '..');
const web = path.join(app, 'web');
const work = path.join(app, 'tests', 'fixtures', 'work');
const defaultSnapshots = fs.existsSync(work) ? work : path.join(app, '../work');
const validId = name => typeof name === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(name);
const validLabel = name => typeof name === 'string' && name.length <= 160 && !!name.trim() && !/[\x00-\x1f\x7f-\x9f]/.test(name);
const plain = value => value && typeof value === 'object' && !Array.isArray(value);

function createRuntime() {
  const { JSDOM } = require(require.resolve('jsdom', {paths:[path.join(app,'tests'), __dirname]}));
  const dom = new JSDOM('<section><div id="left"></div><div id="right"></div></section>',
    {url: 'https://offline.test/', runScripts: 'outside-only', pretendToBeVisual: true});
  const window = dom.window, hashes = {};
  function load(file) {
    const bytes = fs.readFileSync(path.join(web, file));
    hashes[file] = sha256(bytes);
    window.eval(bytes.toString('utf8'));
  }
  ['map-data.js', 'map-callouts.js', 'map-engine.js'].forEach(load);
  const engine = new window.MobileMapEngine({left:window.document.querySelector('#left'), right:window.document.querySelector('#right')});
  return {window, engine, hashes, load, close() { engine.destroy(); window.close(); }};
}

function snapshotReader(folder) {
  const manifestFile = path.join(folder, 'sources.json');
  const manifest = fs.existsSync(manifestFile) ? json(manifestFile) : null;
  const records = Object.create(null);
  function read(key, file, alias, url) {
    const bytes = fs.readFileSync(file);
    const digest = sha256(bytes);
    const source = manifest?.[key] || manifest?.[alias];
    records[key] = {file:path.basename(file), url:source?.url || url, fetchedUtc:source?.fetchedUtc || null,
      lastModified:source?.lastModified || null,
      bytes:bytes.length, sha256:digest, verifiedByManifest:!!source && source.bytes===bytes.length && source.sha256===digest};
    if (manifest) {
      assert(source, 'Missing sources.json entry: ' + key);
      assert.equal(source.bytes, bytes.length, key + ' bytes');
      assert.equal(source.sha256, digest, key + ' SHA-256');
    }
    return bytes.toString('utf8');
  }
  function readJson(key, fixture, url) {
    const file = [key, fixture].map(name=>path.join(folder,name)).find(name=>fs.existsSync(name));
    assert(file, 'Missing ' + key + ' in ' + folder);
    return JSON.parse(read(key,file,fixture,url).replace(/^\uFEFF/,''));
  }
  return {records, read, readJson};
}

function semanticType(id, known) {
  const match = /^(?:-?\d+|bg)-([a-z][a-z0-9_-]*)$/.exec(id);
  if (!match) return null;
  const exact = match[1];
  if (known.has(exact)) return {type:exact, known:true, suffixed:false};
  const base = exact.replace(/-\d+$/, '');
  if (base !== exact && known.has(base)) return {type:base, known:true, suffixed:true};
  return {type:exact, known:false, suffixed:false};
}

function svgLayers(root, known) {
  const layers = [];
  // A layer belongs to the document, a floor, or the global Background. Look
  // through anonymous editor wrappers, but stop at the first semantic layer.
  // Symbols, definitions, path IDs and other art inside a layer are not layers.
  function collect(owner, container) {
    for (const node of container.children) {
      if (!['g','image'].includes(node.localName)) continue;
      const id = node.id || '';
      if (id === 'Background' || /^Floor -?\d+$/.test(id)) {
        collect(id, node);
        continue;
      }
      if (/^Floor -?\d+-strat$/.test(id)) continue;
      const semantic = semanticType(id,known);
      if (semantic) {
        layers.push({owner, id, ...semantic});
        continue;
      }
      if (node.localName === 'g' && /^(?:|g\d+|layer\d+)$/.test(id)) collect(owner, node);
    }
  }
  collect('root', root);
  return layers;
}

function rawTextCounts(root, known) {
  const result = {calls:{textElements:0, nonblank:0, blank:0, expectedNamedOccurrences:0}, spawns:{textElements:0, nonblank:0, blank:0, codeElements:0, excludedCodeParts:0, expectedNamedOccurrences:0}};
  // Nearest matching ancestor prevents double-counting nested label groups.
  for (const text of root.querySelectorAll('text')) {
    let parent = text, kind, hiddenStrat = false;
    while (parent && parent !== root) {
      if (/^Floor -?\d+-strat$/.test(parent.id)) hiddenStrat = true;
      if (!kind) {
        const layer = semanticType(parent.id, known);
        if (layer?.type === 'txt') kind = 'calls';
        else if (layer?.type === 'ip') kind = 'spawns';
      }
      parent = parent.parentElement;
    }
    if (!kind || hiddenStrat) continue;
    const item = result[kind], value = text.textContent.trim();
    item.textElements++;
    item[value ? 'nonblank' : 'blank']++;
    if (kind === 'spawns' && /^[A-D\d]$/i.test(value)) item.codeElements++;
    if (!value) continue;
    const parts = text.children.length
      ? Array.from(text.querySelectorAll('tspan')).filter(n=>!n.children.length).map(n=>n.textContent.trim()).filter(Boolean)
      : [value];
    if (!parts.length) continue;
    if (kind === 'spawns') {
      const codeCount = parts.filter(part=>/^[A-D\d]$/i.test(part)).length;
      if (codeCount) {
        item.excludedCodeParts += codeCount;
        item.expectedNamedOccurrences += parts.length-codeCount;
        continue;
      }
    }
    item.expectedNamedOccurrences++;
  }
  return result;
}

function inspectLabels(engine, mapId, language, normalize) {
  const list = engine.getMapCallouts().labels, locations = engine.getCalloutLocations();
  const counts = {}, unresolved = [], kept = [];
  for (const group of groups) {
    const rows = list.filter(x => x.group === group);
    const places = locations.filter(x => x.group === group);
    counts[group] = {occurrences:places.length, distinctNames:rows.length};
    const keys = new Map(rows.map(row => [normalize(row.name), row]));
    const findings = new Map();
    for (const place of places) {
      // The search index may prefer the most complete of several occurrences.
      // Inspect each occurrence in addition to that de-duplicated entry.
      const row = keys.get(normalize(place.name));
      assert(row, 'Missing grouped name in ' + mapId + '/' + group + ': ' + place.name);
      const partial = row.partial && place.translation === row.translation;
      if (!partial && han(place.translation)) continue;
      const key = JSON.stringify([group,place.name,place.translation,partial]);
      const finding = findings.get(key) || {group,name:place.name,displayed:place.translation,partial,occurrences:0,where:[]};
      finding.occurrences++;
      const at = place.shared ? 'shared/' + place.layerId : 'floor ' + place.floor + '/' + place.layerId;
      if (!finding.where.includes(at)) finding.where.push(at);
      findings.set(key,finding);
    }
    for (const record of findings.values()) {
      const official = language[group]?.[mapId] || {};
      const quotedL = mapId === 'kanal' && group === 'calls' && record.name === '"L"' && record.displayed === '"L"'
        && [official['&quot;L&quot;'],official['"L"']].some(v => v === '&quot;L&quot;' || v === '"L"');
      if (quotedL) kept.push({...record, reason:'官方中文词表明确沿用同一带引号的位置代号'});
      else unresolved.push(record);
    }
  }
  return {counts, unresolved, kept};
}

function verifyLayerSwitches(engine, rows, floorIds, controlled) {
  const grouped = new Map(), results = [];
  for (const row of rows) {
    const floor = row.owner.startsWith('Floor ') ? Number(row.owner.slice(6)) : floorIds[0];
    if (!grouped.has(floor)) grouped.set(floor, []);
    grouped.get(floor).push(row);
  }
  for (const [floor, group] of grouped) {
    const states = [];
    for (const enabled of [true, false]) {
      engine.setLayers({labels:enabled,objectives:enabled,details:enabled});
      const svg = engine.configureFloorSvg(floor);
      states.push(group.map(row => {
        const nodes = [...svg.querySelectorAll('[id]')].filter(node => node.id === 'export-' + row.id);
        return nodes.map(node => {
          for (let p=node; p && p!==svg.parentNode; p=p.parentElement) if (p.style.display==='none' || p.getAttribute('display')==='none') return false;
          return true;
        });
      }));
    }
    for (const [i,row] of group.entries()) {
      const mode = ['sec','hst'].includes(row.type) ? 'disabled' :
        ['txt','ip','bmb'].includes(row.type) || controlled.has(row.type) && !structural.includes(row.type) ? 'toggle' : 'constant';
      const on = states[0][i], off = states[1][i];
      const expected = on.length > 0 && on.length === off.length &&
        on.every(v => v === (mode !== 'disabled')) && off.every(v => v === (mode === 'constant'));
      results.push({owner:row.owner,id:row.id,type:row.type,mode,on,off,expected});
    }
  }
  engine.setLayers({labels:true,objectives:true,details:true});
  return results;
}
function inspectLayers(engine, root, floorIds, known) {
  const rows = svgLayers(root,known);
  const frequencies = new Map();
  for (const r of rows) frequencies.set(r.id,(frequencies.get(r.id)||0)+1);
  const duplicateIds = [...frequencies].filter(([,count])=>count>1).map(([id,count])=>({id,count}));
  const unknown = rows.filter(r=>!r.known);
  const suspiciousIds = new Set(duplicateIds.map(row=>row.id));
  const candidates = new Map(rows.filter(r=>r.suffixed || suspiciousIds.has(r.id)).map(r=>[r.owner+'/'+r.id,r]));
  const checks = verifyLayerSwitches(engine, [...candidates.values()],floorIds,known);
  const suffixIds = new Set(rows.filter(r=>r.suffixed).map(r=>r.id));
  return {semanticLayers:rows.length, duplicates:duplicateIds, suffixes:checks.filter(r=>suffixIds.has(r.id)), duplicateVisibility:checks.filter(r=>suspiciousIds.has(r.id)),
    unknown:unknown.map(r=>({owner:r.owner,id:r.id,type:r.type}))};
}

function floorDifference(actual, effective, remote) {
  if (!remote) return {status:'absent-from-catalog'};
  const min = remote.minFloorNumber, max = remote.maxFloorNumber;
  if (!Number.isInteger(min)||!Number.isInteger(max)||min>max) return {status:'invalid-range',declared:[min,max]};
  const valid = effective.length && effective[0] === min && effective.at(-1) === max;
  // min/max establishes endpoints only; missing interior numbers are descriptive.
  const gaps = [];
  for (let n=min+1; n<max && gaps.length<64; n++) if (!effective.includes(n)) gaps.push(n);
  return {status:valid?(actual.length?'match':'flat-single-view'):'range-difference',declared:[min,max],gaps};
}
// Shape and row limits mirror CatalogUpdateService.callouts. The web module
// performs the real dictionary merge, fallback and locale resolution.
function canonical(value) {
  if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if (plain(value)) return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
  return JSON.stringify(value);
}
function installVocabulary(runtime, language, source, findings) {
  const pack = {}, missing = [];
  let total = 0, skipped = 0;
  for (const group of groups) {
    const maps = language[group];
    assert(plain(maps) && Object.keys(maps).length <= 256, 'Invalid zh.' + group);
    pack[group] = Object.create(null);
    for (const [id, rows] of Object.entries(maps)) {
      assert(validId(id) && plain(rows), 'Invalid ' + group + ' map: ' + id);
      const entries = Object.entries(rows);
      total += entries.length;
      assert(entries.length <= 2048 && total <= 20000, 'Oversized ' + group + ' vocabulary');
      const clean = pack[group][id] = Object.create(null);
      for (const [name, value] of entries) {
        if (validLabel(name) && validLabel(value)) clean[name] = value;
        else {
          skipped++;
          if (validLabel(name)) missing.push([group,id,name]);
        }
      }
    }
  }
  assert(total > skipped, 'No usable map vocabulary');
  if (missing.length) pack.missingTranslations = missing.sort((a,b)=>{
    const left=canonical(a), right=canonical(b);
    return left<right ? -1 : left>right ? 1 : 0;
  });
  // Compute the same clean table revision used by CatalogCore and the bundled
  // generator. The upstream language JSON also contains unrelated UI strings.
  pack.revision = sha256(canonical(pack));
  if (skipped) pack.ignoredLabels = skipped;
  const modified = Date.parse(source.lastModified);
  if (Number.isFinite(modified) && modified>0 && new Date(modified).toUTCString()===source.lastModified) {
    pack.lastModified = source.lastModified;
  }
  const words = runtime.window.MobileMapCallouts;
  words.offer(pack);
  const offered = words.getState();
  const unchanged = pack.revision===runtime.window.MobileMapData.calloutRevision;
  const pending = offered.availableRevision === pack.revision;
  if (pending) words.installPending();
  const sourceApplied = pending || unchanged;
  if (skipped) findings.push({kind:'invalid-translation-rows', skipped});
  return {valid:total-skipped, skipped, revision:pack.revision, sourceApplied,
    reason:pending?'installed':unchanged?'same-as-bundled':offered.message,
    sourceLastModified:pack.lastModified || null, bundledLastModified:runtime.window.MobileMapData.calloutLastModified || null};
}

function checkedSvg(window, text) {
  assert(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|\0/i.test(text), 'Unsupported XML declaration');
  const doc = new window.DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  const svgNamespace = 'http://www.w3.org/2000/svg';
  assert(!doc.querySelector('parsererror') && root.localName === 'svg' && root.namespaceURI === svgNamespace, 'Invalid SVG XML or namespace');
  function safeReference(value) {
    const v = value.trim();
    assert(!v || v.startsWith('#') || /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(v),
      'Unsupported external SVG resource');
  }
  function checkStyle(value) {
    assert(!/@import|javascript:|expression\(|-moz-binding|\\/i.test(value), 'Unsupported SVG style');
    for (const match of value.matchAll(/url\s*\(\s*(['"]?)(.*?)\1\s*\)/gi)) safeReference(match[2]);
  }
  const all = [root,...root.querySelectorAll('*')];
  let prefixed = false;
  for (const node of all) {
    if (node.prefix && node.namespaceURI === svgNamespace) prefixed = true;
    assert(!/^(?:script|foreignobject|iframe|object|embed|set|animate.*|discard)$/i.test(node.localName), 'Unsupported active SVG content');
    if (node.localName === 'style') checkStyle(node.textContent);
    for (const attr of node.attributes) {
      assert(!/^on/i.test(attr.localName), 'Unsupported SVG event handler');
      if (['href','src'].includes(attr.localName)) safeReference(attr.value);
      else if (attr.localName === 'style' || /url\s*\(/i.test(attr.value)) checkStyle(attr.value);
    }
  }
  // Remove only the prolog/comments outside the root. For SVG namespace
  // prefixes rebuild element names via the DOM, preserving text and attributes.
  function unprefix(node) {
    if (node.nodeType !== 1) return node.cloneNode(true);
    const copy = doc.createElementNS(node.namespaceURI, node.namespaceURI===svgNamespace ? node.localName : node.nodeName);
    for (const attr of node.attributes) {
      if (attr.prefix === 'xmlns' && attr.value === svgNamespace) continue;
      copy.setAttributeNS(attr.namespaceURI,attr.name,attr.value);
    }
    for (const child of node.childNodes) copy.appendChild(unprefix(child));
    return copy;
  }
  const canonical = prefixed ? unprefix(root) : root;
  if (prefixed) canonical.setAttributeNS('http://www.w3.org/2000/xmlns/','xmlns',svgNamespace);
  const serialized = new window.XMLSerializer().serializeToString(canonical);
  return {root:canonical, serialized, prefixed};
}

function acceptedLayerIds(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 64) return [];
  const ids = rows.map(row=>row?.id);
  if (!ids.every(id=>typeof id === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(id)) || new Set(ids).size !== ids.length) return [];
  return ids;
}

async function auditMap(runtime, id, {meta, remote, local, known, mapDir, sources, transformSvg, language}) {
  const {engine,window} = runtime;
  let source, raw, transform = null;
  if (mapDir) {
    const file = id + '.svg';
    const original = sources.read('maps/'+file,path.join(mapDir,file),file,'https://www.r6calls.com/img/maps/'+file);
    let svg = checkedSvg(window,original);
    if (transformSvg) svg = checkedSvg(window,transformSvg(original,id));
    source = svg.serialized;
    raw = svg.root;
    transform = {method:transformSvg?'caller projection and DOM serialization':'DOM serialization of SVG root', svgPrefixNormalized:svg.prefixed,
      inputSha256:sources.records['maps/'+file].sha256, engineInputSha256:sha256(source)};
    window.__R6_OFFLINE__.maps[id] = source;
  } else {
    runtime.load('img/maps/'+id+'.js');
    source = window.__R6_OFFLINE__.maps[id];
    raw = new window.DOMParser().parseFromString(source,'image/svg+xml').documentElement;
  }
  const actual = Array.from(window.MobileMapEngineTools.inspect(source).floors);
  const parsed = await engine.loadMap(meta);
  assert.equal(parsed.mapId,id);
  const floors = Array.from(parsed.availableFloors), range = floorDifference(actual,floors,remote);
  const rawCounts = rawTextCounts(raw,known);
  const labels = inspectLabels(engine,id,language,window.MobileMapCallouts.normalizedName);
  const layers = inspectLayers(engine,raw,floors,known);
  return {id,name:meta.name || id,packagedRevision:local?.revision ?? null,catalogRevision:remote?.revision ?? null,
    floorIds:actual,effectiveFloors:floors,range,raw:rawCounts,labels,layers,transform};
}

async function scan({snapshots=defaultSnapshots, mapDir, transformSvg} = {}) {
  const sources = snapshotReader(snapshots);
  const catalog = sources.readJson('dataMap.json', 'mobile-update-remote-dataMap.json','https://www.r6calls.com/data/dataMap.json');
  const language = sources.readJson('zh.json','mobile-v15-live-zh.json','https://www.r6calls.com/language/zh.json');
  assert(Array.isArray(catalog.maps) && catalog.maps.length>0 && catalog.maps.every(m=>m && validId(m.id)), 'Invalid map catalog');
  const byId = new Map(catalog.maps.map(m=>[m.id,m]));
  assert.equal(catalog.maps.length,byId.size,'Duplicate dataMap ID');
  const runtime = createRuntime();
  try {
    const {window} = runtime, bundled = window.MobileMapData;
    const shipped = new Map(bundled.maps.map(m=>[m.id,m]));
    const findings = [], maps = [], failedMaps = [], expectedIdentifiers = [], changedRanges = [], versionSkew = [];
    const vocabulary = installVocabulary(runtime,language,sources.records['zh.json'],findings);
    const names = plain(language.maps) ? language.maps : {};
    const declaredKeys = Object.keys(names).length, namesAccepted = plain(language.maps) && declaredKeys <= 256;
    const missing = catalog.maps.filter(m=>!validLabel(m.name)||!validLabel(names[m.name])||!han(names[m.name])).map(m=>({id:m.id,name:m.name}));
    if (!namesAccepted) findings.push({kind:'map-name-table-rejected',entries:declaredKeys,offerLimit:256});
    for (const m of missing) findings.push({kind:'no-upstream-chinese-map-name',...m});
    const mapNames = {covered:catalog.maps.length-missing.length, total:catalog.maps.length, missing, entries:declaredKeys,
      importable:namesAccepted ? catalog.maps.length-missing.length : 0, offerLimit:256, localHistoryLimit:512};
    const declared = acceptedLayerIds(catalog.mapLayers);
    if (catalog.mapLayers && !declared.length) findings.push({kind:'invalid-map-layer-definitions'});
    const ids = mapDir ? fs.readdirSync(mapDir,{withFileTypes:true}).filter(f=>f.isFile() && f.name.endsWith('.svg'))
      .map(f=>f.name.slice(0,-4)).sort() : [...shipped.keys()];
    assert(ids.length,'Empty map directory');
    const catalogOnly = catalog.maps.filter(m=>!ids.includes(m.id)).map(m=>m.id);
    if (mapDir) for (const id of catalogOnly) findings.push({kind:'missing-map-svg',map:id});
    const counts = {maps:0, effectiveFloors:0, actualFloorGroups:0, raw:{}, app:{}, semanticLayers:0,
      verifiedSuffixGroups:0, duplicateIds:0, unrecognizedLayers:0, unresolvedGroupedLabels:0};
    for (const group of groups) { counts.raw[group] = {}; counts.app[group] = {occurrences:0,distinctNames:0}; }

    for (const id of ids) {
      const remote = byId.get(id), local = shipped.get(id);
      if (!remote) findings.push({kind:'absent-from-catalog',map:id});
      const meta = mapDir ? {...(remote || local || {id}),detailLayerIds:declared} : local;
      const known = new Set([...structural,...dedicated,...bundled.mapLayers.map(r=>r.id),...(meta.detailLayerIds || [])]);
      let row;
      try {
        assert(validId(id),'Invalid <map-id>.svg filename');
        row = await auditMap(runtime,id,{meta,remote,local,known,mapDir,sources,transformSvg,language});
      } catch(error) {
        const failure = {map:id,kind:'map-import-failed',reason:error.message};
        failedMaps.push(id);
        findings.push(failure);
        delete window.__R6_OFFLINE__.maps[id];
        continue;
      }
      maps.push(row);
      const {floorIds:actual,effectiveFloors:floors,range,raw:rawCounts,labels,layers} = row;
      if(local && remote && local.revision!==remote.revision) versionSkew.push({map:id,bundled:local.revision,catalog:remote.revision});
      if(!['match','flat-single-view'].includes(range.status)) {
        changedRanges.push({map:id,range,actual});
        if(remote && (mapDir || remote.revision===local?.revision || range.status==='invalid-range')) findings.push({map:id,kind:'catalog-floor-range',range});
      }
      counts.maps++; counts.actualFloorGroups+=actual.length; counts.effectiveFloors+=floors.length;
      counts.semanticLayers+=layers.semanticLayers; counts.verifiedSuffixGroups+=layers.suffixes.filter(r=>r.expected).length;
      counts.duplicateIds+=layers.duplicates.length; counts.unrecognizedLayers+=layers.unknown.length;
      counts.unresolvedGroupedLabels+=labels.unresolved.length;
      for(const group of groups){
        for(const [key,n] of Object.entries(rawCounts[group])) counts.raw[group][key]=(counts.raw[group][key]||0)+n;
        for(const [key,n] of Object.entries(labels.counts[group])) counts.app[group][key]+=n;
        if(rawCounts[group].expectedNamedOccurrences!==labels.counts[group].occurrences)
          findings.push({map:id,kind:'source-label-coverage',group,source:rawCounts[group].expectedNamedOccurrences,app:labels.counts[group].occurrences});
      }
      for(const value of labels.unresolved) findings.push({map:id,kind:'untranslated',...value});
      for(const value of layers.unknown) findings.push({map:id,kind:'unclassified-layer',...value});
      for(const value of layers.duplicates) findings.push({map:id,kind:'duplicate-id',...value});
      for(const value of layers.suffixes.filter(r=>!r.expected)) findings.push({map:id,kind:'layer-visibility',...value});
      for(const value of labels.kept) expectedIdentifiers.push({map:id,...value});
    }
    return {completed:true,noFindings:!findings.length,mode:mapDir?'raw-svg-directory':'packaged',
      attemptedMaps:ids.length,failedMaps,counts,mapNames,vocabulary,findings,expectedIdentifiers,changedRanges,versionSkew,catalogOnly,maps,
      snapshotSources:sources.records,localAssetSha256:runtime.hashes};
  } finally {runtime.close();}
}

const usage = 'node tools/audit-map-import.cjs [--snapshots <dir>] [--map-dir <dir>] [--out <report.json>]';
async function main(args) {
  if (args.includes('--help')) {console.log(usage);return;}
  const keys = {'--snapshots':'snapshots','--map-dir':'mapDir','--out':'out'};
  const options = {};
  for (let i=0;i<args.length;i+=2) {
    const key=keys[args[i]], value=args[i+1];
    if (!key || !value || value.startsWith('--')) throw new Error(usage);
    options[key]=path.resolve(value);
  }
  const report = await scan(options);
  const output = JSON.stringify(report,null,2)+'\n';
  if(options.out) fs.writeFileSync(options.out,output);
  else process.stdout.write(output);
  if(!report.noFindings) process.exitCode=2;
}
if(require.main===module) main(process.argv.slice(2)).catch(err=>{console.error(err.message);process.exitCode=1;});
module.exports={scan};
