'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createHash} = require('node:crypto');
const {fixture} = require('./mobile-v18-layout-integration-regression.cjs');

const clone = value => JSON.parse(JSON.stringify(value));
const web = fs.existsSync(path.join(__dirname, '../mobile-app/web'))
  ? path.join(__dirname, '../mobile-app/web') : path.resolve(__dirname, '../../web');
const manifest = JSON.parse(fs.readFileSync(path.join(web,'update-baseline.json'), 'utf8'));
const trace = [], cases = [], audit = {};
const digest = text => createHash('sha256').update(text).digest('hex');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(name, test) {
  const deadline = Date.now() + 7500;
  while (!test()) {
    if (Date.now() > deadline) throw Error('Timed out: ' + name);
    await delay(10);
  }
}
function generation(id, name, revision, label, box, floors) {
  const body = '<svg xmlns="http://www.w3.org/2000/svg" data-geometry="' + label + '" viewBox="' + box.join(' ') + '">'
    + (floors.length ? floors.map(f => '<g id="Floor ' + f + '"><rect width="160" height="80"/></g>').join('')
      : '<rect width="160" height="80"/>') + '</svg>';
  return {body, meta:{id,name,revision,sha256:digest(body),bytes:Buffer.byteLength(body),
    minFloorNumber:floors[0] ?? 1,maxFloorNumber:floors.at(-1) ?? 1,scaleFactor:1,
    viewBox:box,floorIds:floors,origin:'downloaded',storage:'private'}};
}
function bundled(id) {
  const map = manifest.maps.find(x => x.id === id), context = {window:{__R6_OFFLINE__:{maps:{}}}};
  vm.runInNewContext(fs.readFileSync(path.join(web,'img/maps',id+'.js'),'utf8'),context);
  const body = context.window.__R6_OFFLINE__.maps[id];
  return {body,meta:{...map,bytes:Buffer.byteLength(body),sha256:digest(body),origin:'bundled',storage:'apk',
    floorIds:Array.from(body.matchAll(/\bid="Floor (-?[0-9]+)"/g), match => Number(match[1]))}};
}
function versions(latest, previous = null, selected = latest) {
  return {latest,previous,selected};
}
const bankA = generation('bank','Bank',16,'bank-A',[80,30,640,320],[1,2]);
const bankB = generation('bank','Bank',16,'bank-B',[-40,55,1000,500],[1,2,3]);
const borderB = bundled('border');
const borderA = generation('border','Border',borderB.meta.revision-1,'border-A',[35,-50,400,200],[1,2]);
const newMap = generation('atlas-new','Atlas New',1,'atlas-first',[90,20,600,400],[]);
function fileBridge() {
  let pieces, length, expected = 0; const files = [];
  const ok = value => JSON.stringify({ok:true,...value});
  return {files, beginSave(filename,bytes) { assert.match(filename,/\.r6tactics\.json$/); length = bytes; pieces = []; expected=0; return ok({session:'s1'}); },
    append(session,index,body) { assert.equal(session,'s1'); assert.equal(index,expected++); pieces.push(Buffer.from(body,'base64')); return ok({}); },
    commit() { const data = Buffer.concat(pieces);assert.equal(data.length,length);files.push(JSON.parse(data.toString('utf8')));return ok({}); },
    status() { return ok({state:'saved',filename:'history.r6tactics.json'}); }, cancel() { return ok({}); }};
}
function nativeAdapter(initial) {
  const state = {...initial};
  const server = {state, requests:[], fault:null, selections:0, fakeEvents:[], unexpected:[], currentRender:null};
  function describe(id) {
    const v=state[id];
    return {ok:true,id,latest:v.latest.meta,previous:v.previous ? v.previous.meta : null,selected:v.selected.meta,
      selectedSlot:v.selected===v.latest?'latest':'previous'};
  }
  const json = (value, status=200) => ({ok:status===200,status,json:async()=>clone(value)});
  const file = body => ({ok:true,status:200,text:async()=>body});
  server.fetch = async (raw,options) => {
    const u=new URL(raw,'https://appassets.androidplatform.net'), qp=u.searchParams, id=qp.get('id');
    assert.equal(u.origin,'https://appassets.androidplatform.net');
    const p=u.pathname;const row={path:p,id,revision:qp.get('revision'),sha256:qp.get('sha256'),fromRevision:qp.get('fromRevision'),fromSha256:qp.get('fromSha256')};
    server.requests.push(row);
    if (p==='/api/catalog/status') return json({ok:true,catalog:null,calloutSupport:true,deepCheckSupport:true});
    if (p==='/api/catalog/check') return json({ok:true,mapNames:{},iconError:'fixture',calloutError:'fixture'});
    if (p==='/api/maps/status') return json({ok:true,mapVersionSupport:true,versionMapIds:Object.keys(state),
      installed:Object.values(state).filter(v=>v.latest.meta.storage==='private').map(v=>v.latest.meta)});
    if (p==='/api/maps/check') return json({ok:true,maps:[newMap.meta],checkedAt:Date.now()});
    if (p==='/api/maps/install' && id===newMap.meta.id && qp.get('revision')==='1') {
      state[id]=versions(newMap);return json({ok:true,map:newMap.meta});
    }
    if (p==='/api/maps/versions' && state[id]) return json(describe(id));
    if (p==='/api/maps/version-file' || p==='/api/maps/select') {
      const v=state[id], target=v && [v.latest,v.previous].filter(Boolean).find(x=>String(x.meta.revision)===row.revision && x.meta.sha256===row.sha256);
      if (!target) return json({ok:false,error:'目标底图已变化'},409);
      if (p.endsWith('/version-file')) {
        if (target.meta.storage!=='private') { server.unexpected.push('requested APK over private route');return json({ok:false,error:'APK'},409); }
        if (server.fault==='bad-box') return file(target.body.replace(/viewBox="[^"]+"/,'viewBox="10 12 100 68"'));
        if (server.fault==='invalid-svg') return file(target.body.replace('<rect ','<image href="blocked.png"/><rect '));
        return file(target.body);
      }
      server.selections++;
      server.fakeEvents.push({id,target:row.sha256,renderAtCommit:server.currentRender?.()});
      if (server.fault==='peer') v.selected=target;
      if (server.fault==='conflict' || String(v.selected.meta.revision)!==row.fromRevision || v.selected.meta.sha256!==row.fromSha256) {
        return json({ok:false,error:'另一项操作改变了所选底图'},409);
      }
      if (server.gate) await server.gate;
      v.selected=target;
      if (server.fault==='lost') throw Error('response lost after local commit');
      return json(describe(id));
    }
    // A page may briefly load the normal latest download while discovering native capabilities.
    const legacy = /^\/api\/maps\/cached\/([a-z0-9_-]+)\.svg$/.exec(p);
    if (legacy && state[legacy[1]] && state[legacy[1]].latest.meta.storage==='private') return file(state[legacy[1]].latest.body);
    server.unexpected.push(p);throw Error('Unexpected native route ' + p);
  };
  return server;
}
function mapMeta(r,id) {return r.win.MobileMapData.maps.find(m=>m.id===id);}
function geometry(r) {return r.byId('map-left').querySelector('.mobile-map-svg')?.getAttribute('data-geometry');}
function snapshot(r) {
  const s=r.engine.getState(), b=s.coordinateSpace;
  return {box:clone(b), floor:s.leftFloor, dots:Array.from(s.markers,m=>[m.id,(m.x-b[0])/b[2],(m.y-b[1])/b[3]])};
}
function verifyBackupGeometry(row, version, screen) {
  assert.equal(row.revision, version.meta.revision);
  assert.deepEqual(row.coordinateSpace, version.meta.viewBox);
  const b=row.coordinateSpace;
  const actual=row.markers.map(dot=>[dot.id,(dot.x-b[0])/b[2],(dot.y-b[1])/b[3]]);
  assert.deepEqual(actual,screen.dots);
}
function closeSettings(r) { if (!r.byId('global-settings-dialog').hidden) r.click('global-settings-close'); }
function openSettings(r) { if (r.byId('global-settings-dialog').hidden) r.click('global-settings-open'); }
async function showVersions(r, expectSwitch=true) {
  openSettings(r);
  const details=r.byId('map-center-advanced');details.open=true;
  details.dispatchEvent(new r.win.Event('toggle'));
  if (expectSwitch) await until('switch available',()=>r.byId('map-version-switch') && !r.byId('map-version-panel').hidden && !r.byId('map-version-switch').disabled && !r.byId('map-version-switch').hidden);
}
async function choose(r,id) {
  closeSettings(r);r.click('map-switch');
  const card=[...r.doc.querySelectorAll('.map-card')].find(node=>node.querySelector('img')?.getAttribute('src')==='img/thumbnails/'+id+'.webp');
  assert.ok(card,'missing picker card '+id);card.click();
  await until('picker loaded '+id,()=>r.engine.getState().mapId===id && r.byId('map-message').hidden && r.engine.getState().drawing.ready);
}
async function backup(r,bridge,ids) {
  openSettings(r);r.click('backup-entry');
  const item=id=>r.doc.querySelector('#backup-map-list input[value="'+id+'"]');
  await until('backup map choices',()=>ids.every(item));
  r.click('backup-none');
  for (const id of ids) item(id).click();
  const count=bridge.files.length;r.click('backup-save');
  await until('backup persisted through file bridge',()=>bridge.files.length>count);
  await until('backup save receipt',()=>r.byId('backup-status').textContent.includes('已保存'));
  const document=bridge.files.at(-1);assert.deepEqual(document.maps.map(m=>m.id).sort(),ids.slice().sort());
  r.click('backup-close');return document;
}

async function verifyUnreadyMapControls() {
  const server = nativeAdapter({bank:versions(bankA),border:versions(borderA)});
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let waitForFile = true;
  const r = await fixture({configureHost(win) {
    win.fetch = async (raw, options) => {
      const url = new URL(raw, win.location.href);
      if (waitForFile && url.pathname === '/api/maps/version-file' && url.searchParams.get('id') === 'border') {
        await pending;
        return {ok:true,status:200,text:async() => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>'};
      }
      return server.fetch(raw, options);
    };
  }});
  const context = () => {
    const {mapId,leftFloor,split,scale,angle,layers,markers} = r.engine.getState();
    return clone({mapId,leftFloor,split,scale,angle,layers,markers});
  };
  const actionsDisabled = () => ['compare-button','layers-button','rotation-button','zoom-in','fit-map'].every(id => r.byId(id).disabled)
    && [...r.byId('floor-chips').children].every(button => button.disabled);
  function tryControls() {
    r.byId('floor-chips').querySelector('button[aria-pressed="false"]').click();
    r.click('compare-button');
    r.click('layers-button');
    r.byId('layer-labels').click();
    r.click('rotation-button');
    r.click('rotate-right');
    r.click('zoom-in');
    r.doc.body.dispatchEvent(new r.win.KeyboardEvent('keydown',{key:'+',bubbles:true,cancelable:true}));
  }
  try {
    r.engine.setMarkerMode(true);
    r.stroke(0,[[.54,.52]]);
    r.engine.setMarkerMode(false);
    assert.equal(context().markers.length,1);
    r.click('map-switch');
    const card = [...r.doc.querySelectorAll('.map-card')].find(node => node.querySelector('img')?.getAttribute('src') === 'img/thumbnails/border.webp');
    assert.ok(card); card.click();
    await until('Border is reading while Bank engine is still mounted', () => !r.byId('loading-ring').hidden && context().mapId === 'bank');
    const bank = context(), disabledWhileLoading = actionsDisabled();
    tryControls();
    const during = context();
    release();
    await until('failed Border exposes retry', () => !r.byId('retry-map').hidden);
    const disabledAfterError = actionsDisabled();
    tryControls();
    const afterError = context();
    waitForFile = false;
    r.click('retry-map');
    await until('Border retry mounts correct source', () => context().mapId === 'border' && r.byId('map-message').hidden);
    const recovered = context();
    r.click('compare-button');
    const activeCompare = context().split;
    const controlsEnabled = !r.byId('compare-button').disabled && !r.byId('layers-button').disabled && !r.byId('zoom-in').disabled;
    await choose(r,'bank');
    const bankAfter = context();
    const result = {bank,during,afterError,recovered,bankAfter,disabledWhileLoading,disabledAfterError,activeCompare,controlsEnabled,errors:r.errors};
    audit.unreadyMapControls = result;
    assert.deepEqual(during,bank,'visible controls touched the old engine during loading');
    assert.deepEqual(afterError,bank,'visible controls touched the old engine after failed loading');
    assert.ok(disabledWhileLoading && disabledAfterError && controlsEnabled);
    assert.equal(recovered.split,false);
    assert.ok(activeCompare && recovered.layers.labels);
    assert.deepEqual(bankAfter.markers, bank.markers);
    assert.deepEqual(r.errors,[]);
    cases.push('Delayed and failed map navigation disable view actions on the previous map, recover normal controls on retry and preserve its saved markers.');
  } finally {
    release();
    await r.close();
  }
}

async function run() {
  await verifyUnreadyMapControls();
  const server=nativeAdapter({bank:versions(bankB,bankA,bankA),border:versions(borderB,borderA,borderA)});
  const bridge=fileBridge(), env=()=>fixture({configureHost(win){win.fetch=server.fetch;win.NativeTacticalBackup=bridge;}});
  let r=await env();
  try {
    server.currentRender=()=>geometry(r);
    await until('bank cold-start pinned geometry',()=>geometry(r)==='bank-A');
    assert.deepEqual(snapshot(r).box,bankA.meta.viewBox);
    assert.equal(mapMeta(r,'bank').sha256,bankA.meta.sha256);
    assert.ok(server.requests.some(x=>x.path.endsWith('/version-file')&&x.sha256===bankA.meta.sha256));
    cases.push('A first WebView reads the native Bank pin and requests its exact revision and digest.');
    r.engine.setFloors(1,1);r.engine.setMarkerMode(true);r.stroke(0,[[.54,.52]]);r.engine.setMarkerMode(false);
    const initial=snapshot(r);assert.equal(initial.dots.length,1);
    const before=await backup(r,bridge,['bank','border']);
    for (const selected of [bankA,borderA]) {
      const map=before.maps.find(m=>m.id===selected.meta.id);
      assert.equal(map.revision,selected.meta.revision);assert.deepEqual(map.coordinateSpace,selected.meta.viewBox);
    }
    verifyBackupGeometry(before.maps.find(m=>m.id==='bank'),bankA,initial);
    assert.ok(server.requests.some(v=>v.path.endsWith('/versions')&&v.id==='border'));
    assert.ok(!server.requests.some(v=>v.path.endsWith('/version-file')&&v.id==='border'),'unopened map backup downloaded SVG');
    cases.push('The real backup dialog saves both pinned revisions and viewBoxes, including unopened Border below the APK revision and absent from status.installed.');
    audit.backup=before.maps.map(m=>({id:m.id,revision:m.revision,coordinateSpace:m.coordinateSpace}));
    await showVersions(r);
    server.fault='bad-box';
    const nBefore=server.selections, fileBefore=server.requests.filter(x=>x.path.endsWith('/version-file')).length;
    r.click('map-version-switch');
    await until('invalid candidate staged',()=>server.requests.filter(x=>x.path.endsWith('/version-file')).length>fileBefore && !r.byId('map-version-switch').disabled);
    assert.equal(server.selections,nBefore);assert.equal(geometry(r),'bank-A');assert.equal(server.state.bank.selected,bankA);
    cases.push('An incompatible SVG viewBox fails preflight without changing the selected version.');
    server.fault='invalid-svg';r.click('map-version-switch');
    await until('unexpected render failure recovered',()=>server.requests.filter(x=>x.path.endsWith('/version-file')).length>fileBefore+1 && !r.byId('map-version-switch').disabled);
    assert.equal(server.selections,nBefore,'unrenderable SVG submitted to the native selector');
    assert.equal(server.state.bank.selected,bankA);
    assert.equal(geometry(r),'bank-A');
    assert.deepEqual(snapshot(r),initial);
    cases.push('A renderer-only rejection leaves the previous selected and visible geometry and coordinates intact.');
    server.fault='conflict';
    const attempts=server.selections;r.click('map-version-switch');
    await until('conflicting switch requested',()=>server.selections>attempts);
    await until('409 restores the rendered old geometry',()=>geometry(r)==='bank-A' && !r.byId('map-version-switch').disabled);
    assert.deepEqual(snapshot(r),initial);assert.equal(server.state.bank.selected,bankA);
    assert.equal(server.selections,attempts+1);
    const conflict=server.requests.filter(q=>q.path.endsWith('/select')).at(-1);
    assert.deepEqual([conflict.revision,conflict.fromRevision],['16','16']);
    assert.deepEqual([conflict.sha256,conflict.fromSha256],[bankB.meta.sha256,bankA.meta.sha256]);
    cases.push('HTTP 409 restores the former Bank geometry and markers. Equal revision numbers still use different target and expected digests.');
    server.fault=null;
    let release;server.gate=new Promise(resolve=>{release=resolve;});const oldAttempts=server.selections;
    r.click('map-version-switch');await until('selection pending',()=>server.selections===oldAttempts+1);
    const during=server.fakeEvents.at(-1).renderAtCommit;assert.equal(during,'bank-A','the displayed base changed before the durable selection was confirmed');
    r.click('map-version-switch');await delay(15);assert.equal(server.selections,oldAttempts+1);
    release();delete server.gate;
    await until('CAS accepted',()=>server.state.bank.selected===bankB && geometry(r)==='bank-B' && !r.byId('map-version-switch').disabled);
    assert.deepEqual(snapshot(r).dots,initial.dots);assert.deepEqual(snapshot(r).box,bankB.meta.viewBox);
    assert.equal(server.state.border.selected,borderA);
    cases.push('The shown map stays in place while a validated target awaits confirmation; a second tap cannot submit another compare-and-set and the other map keeps its independent pin.');
    const afterSwitch=await backup(r,bridge,['bank']);
    verifyBackupGeometry(afterSwitch.maps[0],bankB,snapshot(r));
    await showVersions(r);server.fault='lost';r.click('map-version-switch');
    await until('lost acknowledgement reconciled',()=>server.state.bank.selected===bankA && geometry(r)==='bank-A' && !r.byId('map-version-switch').disabled);
    assert.deepEqual(snapshot(r),initial);server.fault=null;
    cases.push('A lost reply after local commit reconciles against native state and retains the rendered geometry and relative marker location.');
    const load=r.engine.loadMap.bind(r.engine), render=r.engine._render;
    let renderFailures=2;
    const recoveryAttempts=server.selections;
    r.engine.loadMap=async (...args)=>{
      if (!renderFailures) return load(...args);
      r.engine._render=()=>{renderFailures--;throw Error('test SVG render failure');};
      try { return await load(...args); } finally { r.engine._render=render; }
    };
    r.click('map-version-switch');
    await until('failed switch and failed rollback show retry',()=>renderFailures===0 && !r.byId('retry-map').hidden);
    assert.equal(server.state.bank.selected,bankA);
    assert.equal(server.selections,recoveryAttempts+2);
    assert(r.byId('loading-ring').hidden && r.byId('export-open').disabled && r.byId('drawing-button').disabled);
    closeSettings(r);
    assert.equal(r.byId('map-stage').inert,false);
    r.click('retry-map');
    await until('retry restores the native Bank selection',()=>r.byId('map-message').hidden && geometry(r)==='bank-A');
    assert.deepEqual(snapshot(r),initial);
    assert.equal(server.selections,recoveryAttempts+2);
    r.engine.loadMap=load;
    cases.push('If mounting the selected base map and restoring the old view both fail, retry exposes the saved selection without dropping markers or rewriting the native pointer.');

    await choose(r,'border');await until('older private border rendered',()=>geometry(r)==='border-A');
    assert.deepEqual(snapshot(r).box,borderA.meta.viewBox);
    await showVersions(r);const boundary=server.requests.length;r.click('map-version-switch');
    await until('upgraded APK selected',()=>server.state.border.selected===borderB && !r.byId('map-version-switch').disabled);
    assert.deepEqual(snapshot(r).box,borderB.meta.viewBox);
    assert.ok(!server.requests.slice(boundary).some(row=>row.path.endsWith('/version-file') && row.sha256===borderB.meta.sha256));
    assert.equal(server.state.bank.selected,bankA);
    cases.push('An upgraded APK whose revision exceeds the old download is a selectable latest geometry and loads through its actual signed map script.');
    await showVersions(r);r.click('map-version-switch');await until('restore Border pin',()=>server.state.border.selected===borderA && geometry(r)==='border-A' && !r.byId('map-version-switch').disabled);
    assert.ok(!server.requests.some(row=>row.path.endsWith('/check')),'offline selections or backup triggered a network check');
    openSettings(r);r.click('update-open');r.click('update-check');
    await until('one new map is available',()=>!r.byId('update-install').disabled && r.byId('update-list').textContent.includes('Atlas New'));
    r.click('update-install');
    await until('new map installed',()=>mapMeta(r,'atlas-new') && !r.win.MobileMapUpdates.getState().busy);
    r.click('updates-close');closeSettings(r);
    await choose(r,'atlas-new');await until('new map exact SVG',()=>geometry(r)==='atlas-first');
    await showVersions(r,false);await delay(60);
    const btn=r.byId('map-version-switch'),panel=r.byId('map-version-panel');
    assert.ok(panel.hidden || btn.disabled || btn.hidden,'a single-slot map offers a switch to an absent predecessor');
    assert.deepEqual(snapshot(r).box,newMap.meta.viewBox);
    const emptyFloorBackup=await backup(r,bridge,['atlas-new']);
    assert.equal(emptyFloorBackup.maps[0].revision,1);
    assert.deepEqual(emptyFloorBackup.maps[0].coordinateSpace,newMap.meta.viewBox);
    assert.ok(emptyFloorBackup.maps[0].floors.includes(1),'flat diagram lost its fallback floor');
    cases.push('The ordinary check/download/picker flow opens a first-ever flat map with one slot, no historical switch, and a valid backup at its actual revision and box.');
    assert.deepEqual(r.errors,[]);assert.deepEqual(server.unexpected,[]);
    await r.close();r=await env();server.currentRender=()=>geometry(r);
    await until('fresh page restores bank',()=>geometry(r)==='bank-A');
    await choose(r,'border');await until('fresh page restores border too',()=>geometry(r)==='border-A');
    assert.equal(server.state.bank.selected,bankA);assert.equal(server.state.border.selected,borderA);
    assert.deepEqual(r.errors,[]);assert.deepEqual(server.unexpected,[]);
    cases.push('Recreating the page without its previous JavaScript or local preference snapshot restores the two separate native map selections.');
    const beforePeer=server.selections;
    await showVersions(r);server.fault='peer';r.click('map-version-switch');
    await until('racing external selection responded',()=>server.selections===beforePeer+1 && !r.byId('map-version-switch').disabled);
    assert.equal(server.state.border.selected,borderB);assert.equal(geometry(r),'border-A');
    assert.equal(server.state.bank.selected,bankA);
    server.fault=null;closeSettings(r);await showVersions(r);
    await until('reconcile action offered',()=>r.byId('map-version-switch').textContent.includes('重新载入'));
    r.click('map-version-switch');
    await until('concurrent winner mounted',()=>mapMeta(r,'border').sha256===borderB.meta.sha256 &&
      JSON.stringify(snapshot(r).box)===JSON.stringify(borderB.meta.viewBox) && !r.byId('map-version-switch').disabled);
    assert.equal(server.selections,beforePeer+1,'reconciliation wrote back to the peer-owned pointer');
    cases.push('A competing service wins a real stale-from-digest race. Reopening settings reloads the winner without a second write or a switch on the other map.');
    trace.push(...server.requests);
  } catch (error) {
    error.message += ' / history=' + (r.byId('map-version-status')?.textContent || '') +
      ' / backup=' + r.byId('backup-status').textContent + ' / update=' + r.byId('update-status').textContent +
      ' / requests=' + JSON.stringify(server.requests.slice(-7)) + ' / fixtureErrors=' + server.unexpected.join(',');
    throw error;
  } finally {await r.close();}
  const fresh=nativeAdapter({}), clean=await fixture({configureHost(win){win.fetch=fresh.fetch;}});
  try {
    assert.equal(clean.engine.getState().mapId,'bank');
    assert.ok(!fresh.requests.some(row=>['/api/maps/versions','/api/maps/version-file','/api/maps/select'].includes(row.path)));
    assert.deepEqual(clean.errors,[]);assert.deepEqual(fresh.unexpected,[]);
    cases.push('A fresh installation with no private history opens the bundled map without any history lookup or network check.');
  } finally {await clean.close();}
  const report={pass:true,cases,audit,requests:trace,scope:'Shipped index, scripts, map picker, settings switch, update controls, engine and backup file bridge in JSDOM. Android transport/storage are deterministic doubles. No real WebView/device claim.'};
  fs.writeFileSync(path.join(__dirname,'mobile-map-version-protocol-regression.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({pass:true,cases},null,2));
}
run().catch(error=>{console.error(error);process.exitCode=1;});
