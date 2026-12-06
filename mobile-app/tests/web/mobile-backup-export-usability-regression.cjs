'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{JSDOM}=require('jsdom');
const web=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?path.join(__dirname,'../mobile-app/web'):path.resolve(__dirname,'../../web'),cases=[],KEY='r6calls.mobile.backupHistory.v1';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check){const end=Date.now()+3000;while(!check()){if(Date.now()>end)throw Error('UI completion timeout');await wait(5);}}
function backupFixture(options={}){
 const dom=new JSDOM('<button id="backup-entry"></button><div id="backup-dialog" hidden><button id="backup-close"></button><fieldset id="backup-map-list"></fieldset><button id="backup-save"></button><output id="backup-selection-count"></output><button id="backup-open-file"></button><p id="backup-preview"></p><select id="backup-mode"><option value="merge">merge</option></select><button id="backup-apply"></button><p id="backup-status"></p>'+(options.noHistory?'':'<p id="backup-history"></p>')+'</div>',{url:'https://appassets.androidplatform.net/assets/index.html',runScripts:'outside-only'}),win=dom.window,doc=win.document,n=id=>doc.getElementById(id);
 if(options.seed)win.localStorage.setItem(KEY,options.seed);
 let state=options.outcome||'saved',suggested='',commits=0,statusCalls=0;
 win.NativeTacticalBackup={beginSave(filename){suggested=filename;return JSON.stringify({ok:true,session:'save-1',state:'receiving'});},append(){return '{"ok":true}';},commit(){commits++;return '{"ok":true}';},status(){statusCalls++;return JSON.stringify({ok:true,session:'save-1',state,error:state==='failed'?'provider write failed':'',...(options.actualFilename?{filename:options.actualFilename}:{})});},cancel(){return options.reportTerminal?JSON.stringify({ok:true,session:'save-1',state,filename:options.actualFilename}):'{"ok":true}';}};
 win.eval(fs.readFileSync(path.join(web,'backup-ui.js'),'utf8'));
 const maps=options.maps||[{id:'bank',name:'Bank'},{id:'house',name:'House'}],ui=win.MobileBackupUI.create({host:win,document:doc,engine:{getState:()=>({mapId:options.currentMap?options.currentMap():'bank'})},getMaps:()=>maps,ensureMaps:options.ensureMaps,backup:{exportData:async ids=>{if(options.exportError)throw Error('snapshot failed');if(options.onExport)options.onExport([...ids]);return {maps:ids.map(id=>({id}))};}}});
 return{win,doc,n,ui,suggested:()=>suggested,commits:()=>commits,statusCalls:()=>statusCalls,finishSave(){state='saved';},async save(){n('backup-save').click();await until(()=>!n('backup-save').disabled);},close(){ui.close();win.close();}};
}
function exportFixture(options={}){
 const dom=new JSDOM('<main id="map-stage"></main><button id="export-open"></button><div id="export-dialog" hidden><p id="export-map-name"></p><fieldset id="export-floor-list"></fieldset><select id="export-resolution"><option value="4096">4K</option><option value="6144">6K</option></select><p id="export-dimensions"></p><p id="export-status"></p><ul id="export-results"></ul><button id="export-close"></button><button id="export-start"></button><button id="export-all"></button><button id="export-none"></button>'+(options.noCurrent?'':'<button id="export-current"></button>')+'</div>',{url:'https://appassets.androidplatform.net/assets/index.html',runScripts:'outside-only'}),win=dom.window,doc=win.document,n=id=>doc.getElementById(id);
 let state={mapId:'bank',leftFloor:1,rightFloor:2,split:true,coordinateSpace:[0,0,100,100]},map={id:'bank',name:'Bank',floors:[{id:0,label:'B'},{id:1,label:'1F'},{id:2,label:'2F'}]},calls=[],resolveExport;
 win.MobileMapExport={exportFloors(engine,floors,settings){calls.push({floors:[...floors],longEdge:settings.longEdge});return new Promise(resolve=>{resolveExport=resolve;});}};
 win.eval(fs.readFileSync(path.join(web,'export-ui.js'),'utf8'));const ui=win.MobileExportUI.create({engine:{getState:()=>state},getMap:()=>map});
 return{win,doc,n,ui,calls,state,setMap(value){map=value;},selected:()=>[...n('export-floor-list').querySelectorAll('input:checked')].map(input=>Number(input.value)),finish(){resolveExport(calls.at(-1).floors.map(floor=>({floor,uri:'content://gallery/'+floor,width:4096,height:4096,filename:'floor-'+floor+'.png'})));},close(){win.close();}};
}
async function run(){let r;try{
 r=backupFixture();await r.ui.open();assert.match(r.n('backup-history').textContent,/尚无成功备份/);r.n('backup-map-list').querySelectorAll('input')[1].checked=true;await r.save();const first=JSON.parse(r.win.localStorage.getItem(KEY));assert.equal(first.maps,2);assert.equal(first.filename,null);assert.equal(first.suggestedFilename,r.suggested());assert(Number.isFinite(Date.parse(first.savedAt)));assert.match(r.n('backup-status').textContent,/已保存.*2 张地图.*建议文件名/s);assert.match(r.n('backup-history').textContent,/保存位置由你选择/);assert(!/Pictures\/|content:\/\//.test(r.n('backup-history').textContent));const seed=r.win.localStorage.getItem(KEY);r.close();r=null;cases.push('only a confirmed Native saved status records successful time, actual exported map count and suggested filename without inventing a SAF filesystem path');
 r=backupFixture({seed});assert.match(r.n('backup-history').textContent,/2 张地图/);await r.ui.open();assert.match(r.n('backup-history').textContent,/上次备份/);r.close();r=null;cases.push('the independent versioned backup summary restores into a new UI runtime and remains visible when reopening backup');
 for(const outcome of ['failed','cancelled']){r=backupFixture({seed,outcome});await r.ui.open();await r.save();assert.equal(r.win.localStorage.getItem(KEY),seed);assert.match(r.n('backup-status').textContent,outcome==='failed'?/provider write failed/:/已取消/);r.close();r=null;}cases.push('provider write failures and file-picker cancellation keep the previous success summary byte-for-byte');
 r=backupFixture({seed,exportError:true});await r.ui.open();await r.save();assert.equal(r.commits(),0);assert.equal(r.win.localStorage.getItem(KEY),seed);r.close();r=null;cases.push('snapshot/export failure cannot create a last-backup success record before any file write');
 r=backupFixture({seed,outcome:'choosing'});await r.ui.open();r.n('backup-save').click();await until(()=>r.statusCalls()>0);r.ui.close();await wait(180);assert.equal(r.win.localStorage.getItem(KEY),seed);r.close();r=null;cases.push('closing while a provider is pending invalidates its generation and cannot publish late success metadata');
 r=backupFixture({seed,outcome:'choosing',reportTerminal:true,actualFilename:'已完成的备份.r6tactics.json'});
 await r.ui.open();r.n('backup-save').click();await until(()=>r.statusCalls()>0);
 r.finishSave();r.ui.close();
 const confirmed=JSON.parse(r.win.localStorage.getItem(KEY));
 assert.equal(confirmed.maps,1);assert.equal(confirmed.filename,'已完成的备份.r6tactics.json');
 await wait(180);assert.deepEqual(JSON.parse(r.win.localStorage.getItem(KEY)),confirmed);r.close();r=null;
 cases.push('Closing after the native provider has saved but before the next poll records the completed backup exactly once.');
 r=backupFixture({seed});const originalSet=r.win.Storage.prototype.setItem;r.win.Storage.prototype.setItem=function(key,value){if(key===KEY)throw Error('quota');return originalSet.call(this,key,value);};await r.ui.open();await r.save();assert.equal(r.win.localStorage.getItem(KEY),seed);assert.match(r.n('backup-status').textContent,/文件本身已保存/);assert.match(r.n('backup-status').textContent,/备份记录未能保存/);r.close();r=null;cases.push('summary quota failure reports partial metadata persistence while preserving the confirmed file-save result and previous stored record');
 r=backupFixture({actualFilename:'队伍战术.json'});await r.ui.open();await r.save();assert.match(r.n('backup-history').textContent,/文件名：队伍战术.json/);assert(!r.n('backup-history').textContent.includes('建议文件名'));assert.equal(JSON.parse(r.win.localStorage.getItem(KEY)).filename,'队伍战术.json');r.close();r=null;cases.push('an explicitly returned provider filename is shown as actual; absent provider names always remain labelled as suggestions');
 r=backupFixture({seed:'{bad',noHistory:true});await r.ui.open();await r.save();assert.equal(JSON.parse(r.win.localStorage.getItem(KEY)).version,1);r.close();r=null;cases.push('malformed optional summary and legacy markup without the new history node never prevent creating a valid backup');
 let mapId='bank', catalog, release, reject, exports=[];
 const options={currentMap:()=>mapId,ensureMaps:()=>catalog,onExport:ids=>exports.push(ids)};
 const deferMaps=()=>{catalog=new Promise((resolve,fail)=>{release=resolve;reject=fail;});};
 const chosen=()=>[...r.n('backup-map-list').querySelectorAll('input:checked')].map(input=>input.value);
 r=backupFixture(options);
 await r.ui.open();assert.deepEqual(chosen(),['bank']);r.ui.close();
 mapId='house';deferMaps();const reopening=r.ui.open();
 assert.deepEqual(chosen(),[]);assert.equal(r.n('backup-save').disabled,true);
 r.n('backup-save').click();assert.deepEqual(exports,[]);
 release();await reopening;
 assert.deepEqual(chosen(),['house']);await r.save();assert.deepEqual(exports,[['house']]);
 r.ui.close();deferMaps();const failed=r.ui.open();reject(Error('目录读取失败'));await failed;
 assert.deepEqual(chosen(),[]);assert.equal(r.n('backup-save').disabled,true);
 assert.equal(r.n('backup-open-file').disabled,false);assert.match(r.n('backup-status').textContent,/目录读取失败/);
 r.ui.close();deferMaps();const cancelled=r.ui.open();const releaseCancelled=release;r.ui.close();
 mapId='bank';deferMaps();const again=r.ui.open();releaseCancelled();await cancelled;
 assert.deepEqual(chosen(),[]);assert.equal(r.n('backup-save').disabled,true);
 release();await again;assert.deepEqual(chosen(),['bank']);
 r.close();r=null;
 const catalogMaps=[{id:'bank',name:'Bank'}];
 mapId='bank';r=backupFixture({...options,maps:catalogMaps});deferMaps();
 const changing=r.ui.open();catalogMaps.splice(0,1,{id:'house',name:'House'});release();await changing;
 assert.deepEqual(chosen(),[]);assert.match(r.n('backup-selection-count').textContent,/已选 0/);assert.equal(r.n('backup-save').disabled,true);
 r.close();r=null;
 cases.push('Reopening waits for current map selection. Failure or late completion after close cannot reuse the prior map or start a backup.');
 r=exportFixture();r.ui.open();assert.deepEqual(r.selected(),[1,2]);r.n('export-current').click();assert.deepEqual(r.selected(),[1]);assert.equal(r.calls.length,0);assert.match(r.n('export-status').textContent,/当前视窗楼层.*1F/);r.state.leftFloor=2;r.state.rightFloor=1;r.n('export-current').click();assert.deepEqual(r.selected(),[2]);assert.equal(r.calls.length,0);r.close();r=null;cases.push('current-floor shortcut keeps the old split-view default, then selects the live primary floor when no active-pane field exists without starting export');
 r=exportFixture();r.ui.open();r.n('export-all').click();r.n('export-resolution').value='6144';r.n('export-current').click();r.n('export-start').click();assert(r.n('export-current').disabled);assert.deepEqual(r.calls,[{floors:[1],longEdge:6144}]);r.state.leftFloor=2;r.n('export-current').click();assert.deepEqual(r.selected(),[1]);r.finish();await until(()=>!r.n('export-start').disabled);assert(!r.n('export-current').disabled);r.close();r=null;cases.push('shortcut respects chosen resolution and is disabled throughout export, preserving the submitted floor set until completion');
 r=exportFixture();r.ui.open();r.state.leftFloor=99;r.n('export-current').click();assert.deepEqual(r.selected(),[1,2]);assert.match(r.n('export-status').textContent,/不在导出目录/);r.state.leftFloor=1;r.state.mapId='house';r.n('export-current').click();assert.deepEqual(r.selected(),[1,2]);assert.match(r.n('export-status').textContent,/地图已切换/);r.close();r=null;r=exportFixture({noCurrent:true});r.ui.open();assert.deepEqual(r.selected(),[1,2]);r.close();r=null;cases.push('stale map or unknown primary-floor state fails visibly without changing selection, and legacy markup retains its original export behavior');
 const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-backup-export-usability-regression.json'),JSON.stringify({pass:true,cases,scope:'Production backup/export UI in isolated JSDOM with a Native session/file-provider double and explicit storage failure injection. No actual SAF filename/path availability, phone/gallery, physical layout or system sharing acceptance.'},null,2));console.log(JSON.stringify({pass:true,cases:cases.length}));
 }finally{if(r)r.close();}}
run().catch(error=>{console.error(error);process.exitCode=1;});
