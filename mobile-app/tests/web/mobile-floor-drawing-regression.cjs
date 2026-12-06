const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const api = require('../mobile-app/web/map-drawings.js');
const cases = [], opened = [];
const line = (id, color) => ({ id, color, width:.004, points:[[.2,.3],[.6,.3]] });
const value = (color, version=2) => ({ version, strokes: color ? [line('seed',color)] : [] });
async function setup(store, floors=[1,1]) {
  const dom = new JSDOM('<div id="left"></div><div id="right"></div>', {url:'https://appassets.androidplatform.net'}), host = dom.window;
  const panes = [host.document.getElementById('left'),host.document.getElementById('right')];
  const drawing = api.create({ host,store });
  const configure = (next, mapId='bank', split=true) => drawing.configure({ mapId, box:[0,0,1000,500],floors:next,split,panes });
  configure(floors); await drawing.flush();
  function colors(side) { return Array.from(panes[side].querySelectorAll('.map-drawing-stroke')).map(node => node.getAttribute('stroke')); }
  function pen(side,color,x=.4) { drawing.setMode('pen'); drawing.setColor(color); assert.equal(drawing.start(side,{x,y:.5},1),true); drawing.end(false,{x:x+.1,y:.5}); }
  const env = { dom, drawing, configure, colors, pen }; opened.push(env); return env;
}
async function run() {
  const memory = api.createMemoryStore({'bank|floor|1':value('#112233')});
  let pending=0,maxPending=0;
  const delayed = {get:key=>memory.get(key),putIfAbsent:(key,v)=>memory.putIfAbsent(key,v),put:async(key,v)=>{pending++;maxPending=Math.max(maxPending,pending);await new Promise(resolve=>setTimeout(resolve,3));await memory.put(key,v);pending--;}};
  const env=await setup(delayed), d=env.drawing;
  d.setPane(0);d.clear();env.pen(0,'#aa0000');d.setPane(1);d.clear();env.pen(1,'#0000aa');d.swap();d.setPane(1);env.pen(1,'#00aa00');await d.flush();
  assert.deepEqual(env.colors(0),['#0000aa']);assert.deepEqual(env.colors(1),['#aa0000','#00aa00']);
  assert.deepEqual(memory.snapshot()['bank|floor|1'].strokes.map(s=>s.color),['#0000aa']);assert.equal(maxPending,1);
  cases.push('delayed writes execute serially; swapping same-floor drafts changes the authoritative saved version and later right edits cannot overwrite it');

  d.setPane(0);d.clear();await d.flush();assert.deepEqual(memory.snapshot()['bank|floor|1'].strokes,[]);
  await d.endSession();assert.deepEqual(env.colors(0),[]);assert.deepEqual(env.colors(1),[]);assert.equal(d.summary().canUndo,false);assert.equal(d.summary().canRedo,false);
  cases.push('an empty left document is persisted as an explicit deletion and session end resets both temporary drafts and histories from it');

  const failureMemory=api.createMemoryStore();let writeFail=true;
  const failure=await setup({get:key=>failureMemory.get(key),put:(key,v)=>writeFail?Promise.reject(Error('quota')):failureMemory.put(key,v)});
  failure.pen(0,'#aa55ff');await failure.drawing.flush();assert.match(failure.drawing.summary().error,/保存失败/);assert.deepEqual(failure.colors(0),['#aa55ff']);assert.equal(failureMemory.snapshot()['bank|floor|1'],undefined);
  writeFail=false;await failure.drawing.flush();assert.equal(failure.drawing.summary().error,'');assert.deepEqual(failureMemory.snapshot()['bank|floor|1'].strokes.map(s=>s.color),['#aa55ff']);
  cases.push('failed canonical saves retain editable ink and show an error; flush retries dirty data successfully without another drawing operation');

  const migrationMemory=api.createMemoryStore({'bank|0|1':value('#cc6600',1),'bank|1|1':value('#0099aa',1)});let migrateFail=true;
  const migrating=await setup({get:key=>migrationMemory.get(key),put:(key,v)=>migrationMemory.put(key,v),putIfAbsent:(key,v)=>migrateFail?Promise.reject(Error('quota')):migrationMemory.putIfAbsent(key,v)});
  assert.match(migrating.drawing.summary().error,/迁移保存失败/);assert.equal(migrating.drawing.summary().ready,false);assert.deepEqual(migrating.colors(0),['#cc6600']);assert.equal(migrationMemory.snapshot()['bank|floor|1'],undefined);assert.equal(migrationMemory.snapshot()['bank|1|1'].strokes[0].color,'#0099aa');
  migrateFail=false;await migrating.drawing.flush();assert.equal(migrating.drawing.summary().error,'');assert.equal(migrating.drawing.summary().ready,true);assert.deepEqual(migrationMemory.snapshot()['bank|floor|1'].strokes.map(s=>s.color),['#cc6600']);
  cases.push('migration failure keeps both legacy backups and displays the preferred drawing read-only until a successful retry safely commits it');

  const raceMemory=api.createMemoryStore({'bank|0|1':value('#cc6600',1)});let raced=false;
  const race=await setup({get:key=>raceMemory.get(key),put:(key,v)=>raceMemory.put(key,v),putIfAbsent:async(key,v)=>{if(!raced){raced=true;await raceMemory.put(key,value('#22aa44'));}return raceMemory.putIfAbsent(key,v);}});
  assert.deepEqual(race.colors(0),['#22aa44']);assert.deepEqual(race.colors(1),['#22aa44']);assert.equal(raceMemory.snapshot()['bank|floor|1'].strokes[0].color,'#22aa44');
  cases.push('migration uses put-if-absent so a newer canonical document created concurrently wins over a stale legacy copy');

  const badMemory=api.createMemoryStore({'bank|0|1':{version:1,strokes:'broken'},'bank|1|1':value('#99cc00',1)});
  const corrupt=await setup(badMemory);assert.match(corrupt.drawing.summary().error,/读取失败/);assert.equal(corrupt.drawing.summary().ready,false);assert.equal(badMemory.snapshot()['bank|floor|1'],undefined);assert.equal(badMemory.snapshot()['bank|1|1'].strokes[0].color,'#99cc00');
  cases.push('invalid old left data is reported and retained instead of silently falling back to the right or publishing a destructive replacement');

  const loadingMemory=api.createMemoryStore({'bank|floor|1':value('#ff0000'),'bank|floor|2':value('#0000ff')});
  const loading=await setup({get:async key=>{await new Promise(resolve=>setTimeout(resolve,key.includes('|floor|2')?15:1));return loadingMemory.get(key);},put:(key,v)=>loadingMemory.put(key,v)},[1,1]);
  loading.configure([1,2]);loading.drawing.swap();loading.configure([2,1]);await loading.drawing.flush();
  assert.deepEqual(loading.colors(0),['#0000ff']);assert.deepEqual(loading.colors(1),['#ff0000']);assert.equal(loading.drawing.summary().canUndo,false);
  cases.push('a swap while another floor loads keeps late records bound to their floor and renders the correct draft in each pane');

  const report={pass:true,scope:'Node/JSDOM drawing module with controlled storage delays, write errors, migration races and invalid data; no actual browser or Android device',cases};
  fs.writeFileSync(path.join(__dirname,'mobile-floor-drawing-regression.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{for(const env of opened){await env.drawing.flush();env.drawing.destroy();env.dom.window.close();}});
