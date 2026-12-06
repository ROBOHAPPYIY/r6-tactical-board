'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{JSDOM}=require('jsdom');
const web=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?path.join(__dirname,'../mobile-app/web'):path.resolve(__dirname,'../../web');
const cases=[],wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check){const end=Date.now()+3000;while(!check()){if(Date.now()>end)throw Error('Export UI did not settle');await wait(5);}}
const result=floor=>({floor,width:4096,height:2304,uri:'content://media/'+floor,path:'Pictures/R6Maps',filename:'floor-'+floor+'.png'});
function fixture(options={}){
 const html='<main id="map-stage"></main><button id="export-open"></button><div id="export-dialog" hidden><p id="export-map-name"></p><fieldset id="export-floor-list"></fieldset><select id="export-resolution"><option value="4096">4K</option><option value="6144">6K</option></select><p id="export-dimensions"></p><p id="export-status"></p><ul id="export-results"></ul><button id="export-close">×</button><button id="export-start"></button><button id="export-all"></button><button id="export-none"></button><button id="export-current"></button><button id="export-retry-4k" hidden></button>'+(options.legacy?'':'<button id="export-cancel" hidden>取消导出</button><div id="export-progress" hidden><progress id="export-progress-bar" max="1" value="0"></progress><span id="export-progress-label"></span></div>')+'</div>';
 const dom=new JSDOM(html,{url:'https://appassets.androidplatform.net/assets/index.html',runScripts:'outside-only'}),win=dom.window,doc=win.document,n=id=>doc.getElementById(id),calls=[];
 if(options.noAbort)win.AbortController=undefined;
 const map={id:'bank',nameZh:'银行',floors:[{id:1,label:'1F'},{id:2,label:'2F'},{id:3,label:'3F'}]},state={mapId:'bank',leftFloor:1,rightFloor:2,split:true,coordinateSpace:[0,0,160,90]},engine={getState:()=>state};
 win.MobileMapExport={exportFloors(sentEngine,floors,settings){return new Promise((resolve,reject)=>{calls.push({engine:sentEngine,floors:[...floors],settings,resolve,reject});});}};
 win.eval(fs.readFileSync(path.join(web,'export-ui.js'),'utf8'));const ui=win.MobileExportUI.create({engine,getMap:()=>map});
 ui.open();n('export-all').click();
 return{win,doc,n,ui,calls,state,start(){n('export-start').click();return calls.at(-1);},value(){return Number(n('export-progress-bar').value);},async idle(){await until(()=>!n('export-start').disabled);},close(){win.close();}};
}
async function run(){let r;
 try{
  r=fixture();assert.equal(r.n('export-close').textContent,'×');assert.equal(r.n('export-cancel').hidden,true);assert.equal(r.n('export-progress').hidden,true);assert.equal(r.calls.length,0);const before=JSON.stringify(r.state),call=r.start();assert.equal(r.n('export-start').disabled,true);assert.equal(r.n('export-close').disabled,true);assert.equal(r.n('export-close').textContent,'×');assert.equal(r.n('export-cancel').hidden,false);assert.equal(r.n('export-cancel').disabled,false);assert.equal(r.n('export-progress-bar').max,3);assert.equal(r.value(),0);assert.equal(JSON.stringify(r.state),before);
  cases.push('a dedicated cancel control appears during export while the close icon keeps its meaning and disables; opening and starting the UI do not change tactical state');
  call.settings.onProgress({phase:'compose',index:1,total:3,floor:1});assert.equal(r.value(),0);assert.match(r.n('export-progress-label').textContent,/已保存 0 \/ 3.*1F.*准备图层/);call.settings.onProgress({phase:'render',index:1,total:3,floor:1});assert.equal(r.value(),0);call.settings.onProgress({phase:'save',index:1,total:3,floor:1});assert.equal(r.value(),0);call.settings.onProgress({phase:'permission'});assert.equal(r.value(),0);assert.match(r.n('export-status').textContent,/允许保存图片/);call.settings.onProgress({phase:'compose',index:2,total:3,floor:2});assert.equal(r.value(),1);call.settings.onProgress({phase:'render',index:2,total:3,floor:2});assert.equal(r.value(),1);call.settings.onProgress({phase:'compose',index:3,total:3,floor:3});assert.equal(r.value(),2);call.settings.onProgress({phase:'complete',index:3,total:3});assert.equal(r.value(),2);call.resolve([result(1),result(2),result(3)]);await r.idle();assert.equal(r.value(),3);assert.equal(r.n('export-progress-bar').getAttribute('aria-valuetext'),'已保存 3 / 3 层');assert.equal(r.n('export-results').children.length,3);assert(r.n('export-cancel').hidden);assert(!r.n('export-close').disabled);
  cases.push('progress counts confirmed completed floors only; compose/render/save and permission remain stage text without weighted percentages, and full completion waits for valid save receipts');
  const finalText=r.n('export-status').textContent;call.settings.onProgress({message:'late stale progress'});assert.equal(r.n('export-status').textContent,finalText);const next=r.start();call.settings.onProgress({message:'old run overwrites a new export'});assert.doesNotMatch(r.n('export-status').textContent,/old run/);next.resolve([result(1),result(2),result(3)]);await r.idle();r.close();r=null;
  cases.push('late progress cannot overwrite a finished result or a later export, because callbacks are fenced by running state and request generation');

  r=fixture();const cancelCall=r.start();let aborts=0;cancelCall.settings.signal.addEventListener('abort',()=>{aborts++;cancelCall.reject(Object.assign(Error('已取消'),{code:'cancelled',partialResults:[result(1)]}));});r.n('export-close').click();r.n('export-dialog').click();assert.equal(cancelCall.settings.signal.aborted,false);assert(!r.n('export-dialog').hidden);r.n('export-cancel').click();assert.equal(cancelCall.settings.signal.aborted,true);assert.equal(r.n('export-cancel').disabled,true);r.n('export-cancel').click();cancelCall.settings.onProgress({message:'late cancel progress'});assert.doesNotMatch(r.n('export-status').textContent,/late cancel/);await r.idle();assert.equal(aborts,1);assert.equal(r.value(),1);assert.equal(r.n('export-results').children.length,1);assert.match(r.n('export-status').textContent,/已取消导出.*已保存 1 张/);assert.equal(r.n('map-stage').inert,true);r.n('export-close').click();assert(r.n('export-dialog').hidden);assert.equal(r.n('map-stage').inert,false);r.close();r=null;
  cases.push('close and backdrop do not abort accidentally; explicit cancellation aborts once, ignores late progress, retains confirmed images and releases map input only after closing');

  r=fixture();const backCall=r.start();backCall.settings.signal.addEventListener('abort',()=>backCall.reject(Object.assign(Error('已取消'),{code:'cancelled'})));assert(r.ui.handleBack());assert(!r.n('export-dialog').hidden);assert(backCall.settings.signal.aborted);await r.idle();assert.equal(r.value(),0);assert(r.n('export-results').hidden);assert(r.ui.handleBack());assert(r.n('export-dialog').hidden);r.close();r=null;
  cases.push('Android Back retains the established stop-first and close-second behavior without treating an unsaved cancellation as success');

  r=fixture();const duplicate=r.start();duplicate.resolve([result(1),result(1),result(3)]);await r.idle();assert.match(r.n('export-status').textContent,/未收到全部图片的保存确认/);assert.equal(r.n('export-results').children.length,2);assert.equal(r.value(),2);r.close();r=null;
  cases.push('duplicate or missing floor receipts cannot impersonate a complete batch; only unique confirmed selected floors appear as saved');

  r=fixture();r.n('export-resolution').value='6144';const failed=r.start();failed.reject(Object.assign(Error('画布内存不足'),{partialResults:[result(1),{...result(99),width:NaN},{floor:2,width:4096,height:2304}]}));await r.idle();assert.equal(r.value(),1);assert.equal(r.n('export-results').children.length,1);assert(!r.n('export-retry-4k').hidden);assert.equal(r.n('export-resolution').value,'4096');r.n('export-retry-4k').click();const retry=r.calls.at(-1);assert.deepEqual(retry.floors,[2,3]);assert.equal(retry.settings.longEdge,4096);assert.equal(r.n('export-results').children.length,1);retry.resolve([result(2),result(3)]);await r.idle();assert.equal(r.n('export-results').children.length,3);assert.match(r.n('export-status').textContent,/已保存 3 张/);assert.equal(r.n('export-progress-bar').max,3);assert.equal(r.value(),3);r.close();r=null;
  cases.push('6K failure retains valid saved floors and rejects unconfirmed or unrelated rows; explicit 4K retry sends only unfinished floors and keeps earlier saved rows in the final list');

  for (const failure of ['已取消','相册存储不足','6K 画布内存不足']) {
    r = fixture();
    if (failure.includes('6K')) r.n('export-resolution').value = '6144';
    r.start().reject(Object.assign(Error(failure), {partialResults:[result(1)]}));
    await r.idle();
    const second = r.start();
    assert.deepEqual(second.floors, [2,3]);
    assert.equal(r.value(), 1);
    assert.equal(second.settings.longEdge, 4096);
    second.reject(Object.assign(Error('再次中断'), {partialResults:[result(2)]}));
    await r.idle();
    const last = r.start();
    assert.deepEqual(last.floors, [3]);
    last.resolve([result(3)]); await r.idle();
    assert.equal(r.n('export-results').children.length, 3);
    assert.equal(r.value(), 3);
    const nextBatch = r.start();
    assert.deepEqual(nextBatch.floors, [1,2,3]);
    nextBatch.resolve(nextBatch.floors.map(result)); await r.idle();
    r.close(); r = null;
    cases.push('Main action after ' + failure + ' resumes twice without duplicate floor submissions and permits a fresh export after completion.');
  }

  r=fixture({noAbort:true});const unsupported=r.start();assert.equal(unsupported.settings.signal,null);assert.equal(r.n('export-cancel').disabled,true);assert(r.ui.handleBack());assert.match(r.n('export-status').textContent,/不支持取消.*等待/);unsupported.resolve([result(1),result(2),result(3)]);await r.idle();assert.equal(r.value(),3);r.n('export-close').click();assert(r.n('export-dialog').hidden);r.close();r=null;
  cases.push('an environment without AbortController exposes no false working cancel button, explains the wait and still restores controls when real completion arrives');

  r=fixture({legacy:true});const legacy=r.start();assert.equal(r.n('export-close').textContent,'取消导出');assert(!r.n('export-close').disabled);legacy.settings.signal.addEventListener('abort',()=>legacy.reject(Object.assign(Error('已取消'),{code:'cancelled'})));r.n('export-close').click();assert(legacy.settings.signal.aborted);await r.idle();assert.equal(r.n('export-close').textContent,'×');r.close();r=null;
  cases.push('legacy lightweight markup without the optional controls preserves its prior close-as-cancel contract and does not require progress DOM');
  const report={pass:true,cases,scope:'Production export UI under JSDOM using explicit asynchronous exporter, save-receipt, cancellation and late-callback doubles. Floor counts come from real event ordering and validated receipts; no weighted/timed percentage. No browser pixels, actual PNG composition, physical Back, Android gallery or device-speed acceptance.'};
  const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-export-progress-regression.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({pass:true,cases:cases.length}));
 }finally{if(r)r.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
