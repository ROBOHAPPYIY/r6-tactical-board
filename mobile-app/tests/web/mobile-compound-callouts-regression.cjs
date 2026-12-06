'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');

async function main() {
  const mapId = 'stadiumbravo';
  const r = await fixture({storage: {'r6calls.mobile.v1': JSON.stringify({version:1, currentMap:mapId, views:{}})}});
  const cases = [];
  try {
    const words = r.win.MobileMapCallouts, original = 'GANTRY SPAWN', translated = '高架平台出生点';
    const row = r.engine.getMapCallouts().labels.find(x => x.group === 'spawns' && x.name === original);
    assert(row);
    assert.equal(row.translation, translated);
    const location = r.engine.getCalloutLocations().find(x => x.name === original);
    assert.equal(location.translation, translated);
    const floor = r.engine.getState().availableFloors.find(f =>
      [...r.engine.configureFloorSvg(f).querySelectorAll('text,tspan')].some(n => n.textContent.trim() === translated));
    assert.notEqual(floor, undefined);
    r.engine.setFloors(floor, floor);
    assert([...r.byId('map-left').querySelectorAll('text,tspan')].some(n => n.textContent.trim() === translated));
    r.click('callout-search-open');
    const query = r.byId('callout-query');
    query.value = translated;
    query.dispatchEvent(new r.win.Event('input', {bubbles:true}));
    assert(r.byId('callout-results').textContent.includes(original));
    r.win.mobileApp.handleBack();
    cases.push('The bundled Stadium Bravo spawn has the same Chinese name on the floor, in the lookup list and in the floor export.');

    const pack = {revision:'3'.repeat(64), calls:{stadiumbravo:{'Replay Studio':'演播间'}},
        spawns:{stadiumbravo:{'West Spawn':'西侧出生点'}}};
    words.offer(pack); words.installPending();
    assert.equal(words.resolve(mapId, 'calls', 'Upper Replay Studio Entrance'), '上层演播间入口');
    assert.equal(words.resolve(mapId, 'spawns', 'North Replay Studio Spawn'), '北侧演播间出生点');
    cases.push('A newly downloaded room name supplies later room and spawn phrases without an APK update.');

    words.setCustom(mapId, 'calls', 'Replay Studio', '转播室');
    assert.equal(words.resolve(mapId, 'spawns', 'North Replay Studio Spawn'), '北侧转播室出生点');
    assert.equal(words.resolve('bank', 'spawns', 'North Replay Studio Spawn'), 'North Replay Studio Spawn');
    words.setCustom(mapId, 'calls', 'Replay Studio', '');
    assert.equal(words.resolve(mapId, 'spawns', 'North Replay Studio Spawn'), '北侧演播间出生点');
    cases.push('Personal room names are reused only on the same map; resetting a name restores the downloaded component.');

    const named = {...pack, revision:'4'.repeat(64), spawns:{stadiumbravo:{'North Replay Studio Spawn':'演播楼北点'}}};
    words.offer(named); words.installPending();
    assert.equal(words.resolve(mapId, 'spawns', 'North Replay Studio Spawn'), '演播楼北点');
    words.setCustom(mapId, 'spawns', 'North Replay Studio Spawn', '队内北点');
    assert.equal(words.resolve(mapId, 'spawns', 'North Replay Studio Spawn'), '队内北点');
    cases.push('A sourced full name takes precedence over a composed name and a personal full name still wins.');

    assert.equal(words.resolve(mapId, 'calls', 'Unlisted FYX Entrance'), 'Unlisted FYX Entrance');
    assert.equal(words.resolve('kanal', 'calls', '"L"'), '"L"');
    assert.equal(words.resolve(mapId, 'spawns', 'B'), 'B');
    cases.push('Unknown words, quoted location codes and spawn letters retain their original identity.');
  } finally { await r.close(); }
  fs.writeFileSync(path.join(__dirname,'mobile-compound-callouts-regression.json'), JSON.stringify({pass:true,cases},null,2));
}
main().catch(error => { console.error(error); process.exitCode=1; });
