const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {runtime}=require('./mobile-drawing-full-dom-regression.cjs');
const cases=[];
async function run(){
  const env=await runtime(),{win,doc,byId,click,change,engine,until}=env;
  try{
    await until(()=>engine.getState().annotations.ready);
    click('export-open');
    assert.equal(byId('export-dialog').hidden,false);assert.equal(byId('layers-panel').hidden,true);assert.equal(byId('map-stage').inert,true);
    const floors=byId('export-floor-list').querySelectorAll('input');assert.equal(floors.length,win.MobileMapData.maps.find(map=>map.id==='bank').floors.length);
    assert.equal(byId('export-resolution').value,'4096');assert.match(byId('export-dimensions').textContent,/4096 × 2304/);
    click('export-none');assert.equal(byId('export-start').disabled,true);click('export-all');assert.equal(byId('export-start').disabled,false);
    assert.equal(win.mobileApp.handleBack(),true);assert.equal(byId('export-dialog').hidden,true);assert.equal(byId('map-stage').inert,false);
    cases.push('export dialog exposes every map floor, defaults to 4096-pixel output, reports dimensions and selection, and allows cancellation before export');

    const selected = () => Array.from(byId('export-floor-list').querySelectorAll('input:checked'), input => Number(input.value));
    click('compare-button');
    const first = engine.getState().leftFloor, second = engine.getState().rightFloor;
    assert.notEqual(first, second);
    engine.panBy(0, 0, 1);
    click('export-open');
    assert.deepEqual(selected(), [first, second].sort((a, b) => a - b));
    click('export-current');
    assert.deepEqual(selected(), [second]);
    assert.match(byId('export-status').textContent, /当前视窗楼层/);
    click('export-close');
    click('swap-floors');
    assert.equal(engine.getState().activePane, 0);
    click('export-open'); click('export-current');
    assert.deepEqual(selected(), [second]);
    click('export-close');
    engine.setFloors(second, second, 1);
    click('export-open'); click('export-current');
    assert.deepEqual(selected(), [second], 'Two panes on one floor must not create duplicate jobs');
    click('export-close');
    click('compare-button');
    click('export-open'); click('export-current');
    assert.deepEqual(selected(), [second]);
    click('export-close');
    cases.push('The current-floor shortcut follows the active pane through swaps and falls back to the single floor after exiting, while opening comparison export still starts with both distinct floors.');

    let resolveExport, captured;
    win.MobileMapExport={exportFloors:(sentEngine,selection,options)=>{captured={sentEngine,selection:Array.from(selection),options};options.onProgress({message:'正在保存第 1 层'});return new Promise(resolve=>{resolveExport=resolve;});}};
    click('marker-button');click('annotation-export');click('export-all');change('export-resolution','6144');click('export-start');
    assert.equal(captured.sentEngine,engine);assert.equal(captured.options.longEdge,6144);assert.equal(captured.selection.length,floors.length);
    assert.equal(byId('export-start').disabled,true);assert.equal(byId('export-close').disabled,true);assert.equal(byId('export-close').textContent,'×');assert.equal(byId('export-cancel').hidden,false);assert.equal(byId('export-cancel').disabled,false);assert.match(byId('export-status').textContent,/正在保存/);assert.equal(captured.options.signal.aborted,false);
    resolveExport(captured.selection.map(floor=>({floor,width:6144,height:3456,filename:'bank-'+floor+'.png',uri:'content://media/'+floor,path:'Pictures/R6Maps'})));
    await until(()=>!byId('export-start').disabled);
    assert.match(byId('export-status').textContent,/已保存/);assert.equal(byId('export-results').children.length,captured.selection.length);assert.match(byId('export-results').textContent,/6144 × 3456/);assert.equal(byId('export-close').disabled,false);
    cases.push('library export passes engine, chosen floors, quality and cancellation signal to exportFloors, displays progress and reports only confirmed media results');

    win.MobileMapExport.exportFloors=async()=>{const error=new Error('存储空间不足');error.partialResults=[{floor:1,width:4096,height:2304,filename:'bank-1.png',uri:'content://media/1'}];throw error;};
    click('export-start');await until(()=>!byId('export-start').disabled);
    assert.match(byId('export-status').textContent,/导出未完成.*存储空间不足/);assert.match(byId('export-status').textContent,/已保存 1 张/);assert.equal(byId('export-results').children.length,1);
    win.MobileMapExport.exportFloors=async()=>{throw Object.assign(new Error('用户取消保存'),{code:'cancelled'});};
    click('export-start');await until(()=>!byId('export-start').disabled);assert.match(byId('export-status').textContent,/已取消导出/);assert.equal(byId('export-results').children.length,1);assert.match(byId('export-results').textContent,/bank-1\.png/);
    cases.push('partial failures list confirmed images and keep remaining failures explicit; cancelled media saving does not report success');

    win.MobileMapExport.exportFloors=async(_engine,_floors,options)=>new Promise((_resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(Object.assign(new Error('已取消'),{code:'cancelled',partialResults:[{floor:1,width:4096,height:2304,filename:'saved.png',uri:'content://media/1'}]})));});
    click('export-start');assert.equal(win.mobileApp.handleBack(),true);assert.equal(byId('export-dialog').hidden,false);await until(()=>!byId('export-start').disabled);
    assert.match(byId('export-status').textContent,/已取消导出/);assert.match(byId('export-status').textContent,/已保存 1 张/);assert.equal(byId('export-results').children.length,1);assert.equal(byId('map-stage').inert,true);
    cases.push('Back aborts a running export, keeps the dialog and any confirmed partial results visible, and prevents map interaction until the user closes it');

    win.MobileMapExport.exportFloors=async()=>captured.selection.map(floor=>({floor,width:4096,height:2304,filename:'unconfirmed.png'}));
    click('export-start');await until(()=>!byId('export-start').disabled);assert.match(byId('export-status').textContent,/未收到全部图片的保存确认/);
    win.MobileMapExport=null;click('export-start');assert.match(byId('export-status').textContent,/当前环境无法导出/);
    cases.push('missing exporter or media confirmation produces an actionable error instead of a false saved-to-gallery message');
    win.mobileApp.handleBack();
    const originalLoad = engine.loadMap.bind(engine);
    let rejectLoad;
    engine.loadMap = (meta, ...args) => meta.id === 'house' && !rejectLoad
      ? new Promise((_resolve, reject) => { rejectLoad = reject; }) : originalLoad(meta, ...args);
    const exports = [];
    win.MobileMapExport = { exportFloors: async (mapEngine, floorIds) => {
      exports.push(mapEngine.getState().mapId);
      return floorIds.map(floor => ({ floor, width: 4096, height: 2304, uri: 'content://media/' + floor }));
    } };

    function blockedExportEntries() {
      click('layers-button');
      assert.equal(byId('export-open').disabled, true);
      click('export-open');
      assert.equal(byId('export-dialog').hidden, true);
      click('annotation-export');
      assert.equal(byId('export-dialog').hidden, true);
      click('help-open');
      click('task-guide-open');
      click('task-guide-next');
      click('task-guide-next');
      click('task-guide-go');
      assert.equal(byId('export-dialog').hidden, true);
      click('help-close');
    }

    click('map-switch');
    byId('map-search').value = 'house';
    byId('map-search').dispatchEvent(new win.Event('input', { bubbles: true }));
    byId('map-grid').querySelector('img[src$="/house.webp"]').closest('button').click();
    await until(() => !!rejectLoad);
    assert.equal(engine.getState().mapId, 'bank');
    blockedExportEntries();
    rejectLoad(new Error('House base map read failed'));
    await until(() => !byId('retry-map').hidden);
    blockedExportEntries();
    assert.deepEqual(exports, []);

    click('retry-map');
    await until(() => engine.getState().mapId === 'house' && byId('map-message').hidden);
    assert.equal(byId('export-open').disabled, false);
    if (byId('layers-panel').hidden) click('layers-button');
    click('export-open');
    click('export-current');
    click('export-start');
    await until(() => /已保存/.test(byId('export-status').textContent));
    assert.deepEqual(exports, ['house']);
    cases.push('export stays blocked during a map change and load failure, then exports the successfully reloaded map instead of the previous map');

    change('export-resolution','6144');
    win.MobileMapExport.exportFloors = async (mapEngine, floorIds) => {
      exports.push(mapEngine.getState().mapId);
      throw new Error('手机暂时无法创建导出画布');
    };
    click('export-start');
    await until(() => !byId('export-retry-4k').hidden);
    assert.deepEqual(exports, ['house','house']);

    const oldSource = engine.getState().sourceGeneration;
    const onLoading = engine.onLoading;
    try {
      // Replace the loaded SVG under the same map id while the dialog still holds its previous floor list.
      engine.onLoading = () => {};
      const house = win.MobileMapData.maps.find(map => map.id === 'house');
      assert.ok(await originalLoad(house, engine.getState()));
    } finally { engine.onLoading = onLoading; }
    assert.notEqual(engine.getState().sourceGeneration, oldSource);
    click('export-current');
    assert.match(byId('export-status').textContent, /重新选择/);
    click('export-start');
    assert.match(byId('export-status').textContent, /重新选择/);
    click('export-retry-4k');
    assert.match(byId('export-status').textContent, /重新选择/);
    assert.deepEqual(exports, ['house','house']);
    cases.push('current-floor selection, export and the 4K retry reject a stale dialog even if the map id is unchanged');

    click('global-settings-open');
    assert.equal(byId('global-settings-dialog').hidden, false);
    click('export-close');
    assert.equal(byId('global-settings-dialog').hidden, false);
    assert.equal(byId('map-stage').inert, true);
    click('global-settings-close');
    assert.equal(byId('map-stage').inert, false);
    click('layers-button');
    click('export-open');
    assert.equal(byId('export-dialog').hidden, false);
    let continueLoad;
    engine.loadMap = (meta, ...args) => new Promise(resolve => {
      continueLoad = () => resolve(originalLoad(meta, ...args));
    });
    click('map-switch');
    byId('map-search').value = 'bank';
    byId('map-search').dispatchEvent(new win.Event('input', { bubbles: true }));
    byId('map-grid').querySelector('img[src$="/bank.webp"]').closest('button').click();
    await until(() => !!continueLoad);
    click('export-close');
    assert.equal(byId('map-left').inert, true);
    assert.equal(byId('map-right').inert, true);
    continueLoad();
    await until(() => engine.getState().mapId === 'bank' && byId('map-message').hidden);
    assert.equal(byId('map-left').inert, false);
    cases.push('closing export preserves the map lock of another dialog and keeps both panes locked while a map is loading');
    assert.deepEqual(env.errors,[]);
    const result={passed:true,cases:cases.length,tests:cases,limitations:'JSDOM UI tests use an export API double; real PNG renderer and Android MediaStore are tested separately.'};
    fs.writeFileSync(path.join(__dirname,'mobile-export-ui-regression.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
  }finally{engine.destroy();env.dom.window.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
