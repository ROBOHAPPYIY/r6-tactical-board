'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {JSDOM}=require('jsdom');
const Maps=require('../mobile-app/web/map-updates.js'),Catalog=require('../mobile-app/web/catalog-updates.js'),Resources=require('../mobile-app/web/resource-updates.js'),UI=require('../mobile-app/web/updates-ui.js');
const Callouts=require('../mobile-app/web/map-callouts.js');
const cases=[],copy=value=>JSON.parse(JSON.stringify(value)),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const icon='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const base={version:1,operators:[{id:'op-a',name:'A',side:'attack',icon}],items:[{id:'gear-a',name:'Gear',side:'attack',kind:'equipment',icon}]};
function environment(calloutEnabled=false){
 const values=new Map(),calls=[],tasks=new Map();let blocked=null;
 const host={MobileMapData:{maps:['bank','house'].map(id=>({id,name:id,revision:1,minFloorNumber:0,maxFloorNumber:2}))},MobileAnnotationCatalog:copy(base),localStorage:{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)},atob:s=>Buffer.from(s,'base64').toString('binary'),setTimeout,clearTimeout,AbortController};
 host.fetch=async raw=>{
  calls.push(raw);const url=new URL(raw,'https://appassets.androidplatform.net'),task=url.searchParams.get('task'),kind=url.pathname.includes('/maps/')?'maps':'catalog';let value;
  if(url.pathname.endsWith('/status'))value=kind==='maps'?{ok:true,installed:[],taskSupport:true}:{ok:true,catalog:null,revision:null,taskSupport:true,deepCheckSupport:true,calloutSupport:calloutEnabled};
  else if(url.pathname.endsWith('/cancel')){const entry=tasks.get(task);if(entry){entry.state='cancelled';if(blocked){blocked.resolve({ok:false,error:'cancelled'});blocked=null;}}value={ok:true,task:{id:task,state:'cancelled',phase:'downloading',bytes:12,totalBytes:100}};}
  else if(url.pathname.endsWith('/task'))value={ok:true,task:tasks.get(task)||{id:task,state:'idle',phase:'idle',bytes:0}};
  else{
   if(task)tasks.set(task,{id:task,state:'running',phase:'downloading',bytes:1048576,totalBytes:2097152,name:'test'});
   if(url.pathname==='/api/maps/check')value={ok:true,checkedAt:100,maps:['bank','house'].map(id=>({id,name:id,revision:2,minFloorNumber:0,maxFloorNumber:2}))};
   else if(url.pathname==='/api/maps/install'){
    if(host.blockDownload)value=await new Promise(resolve=>blocked={resolve});
    else value={ok:true,map:{id:url.searchParams.get('id'),name:url.searchParams.get('id'),revision:2,minFloorNumber:0,maxFloorNumber:2,scaleFactor:1,viewBox:[0,0,1000,600],floorIds:[0,1,2],sha256:'a'.repeat(64),bytes:100,updatedAt:200}};
   }else if(url.pathname==='/api/catalog/check')value={ok:true,checkedAt:300,revision:'b'.repeat(64),update:true,summary:{operatorsAdded:0,operatorsUpdated:0,itemsAdded:0,itemsUpdated:0,imagesUpdated:url.searchParams.get('deep')==='1'?1:0}};
   else if(url.pathname==='/api/catalog/install')value=host.blockIconInstall?await new Promise(resolve=>blocked={resolve}):{ok:true,revision:'b'.repeat(64),catalog:copy(base),...host.iconInstall};
   else throw Error('Unexpected '+raw);
   if(kind==='catalog' && url.searchParams.get('callouts')==='1') Object.assign(value,host.calloutResponse);
   if(url.pathname==='/api/catalog/check') Object.assign(value,host.iconResponse);
   if(url.pathname==='/api/maps/check') Object.assign(value,host.mapResponse);
   if(task&&value.ok)tasks.get(task).state='completed';
  }
  if(url.pathname==='/api/catalog/status')Object.assign(value,host.iconStatus);
  return {ok:value.ok,json:async()=>value};
 };
 if(calloutEnabled) host.MobileMapCallouts=Callouts.create(host);
 const maps=Maps.create(host),catalog=Catalog.create(host),resource=Resources.create(host,maps,catalog);return{host,maps,catalog,resource,calls,values};
}
async function previewChanges(){
 const e=environment(), dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../mobile-app/web/index.html'),'utf8'));
 const doc=dom.window.document, ui=UI.create({document:doc,updater:e.resource});
 const panel=doc.getElementById('update-icon-details'), content=doc.getElementById('update-icon-changes');
 const history=doc.getElementById('update-icon-history'), historyContent=doc.getElementById('update-icon-history-changes');
 const historyTime=doc.getElementById('update-icon-history-time');
 const empty={operatorsAdded:[],operatorsRetired:[],skillsChanged:[],equipmentAdded:[],equipmentRetired:[],avatarsChanged:[],otherImagesChanged:[],namesChanged:[]};
 const counts={operatorsAdded:0,operatorsUpdated:0,itemsAdded:0,itemsUpdated:0};
 const item=(id,name,nameZh='',side='defense')=>({id,name,nameZh,side});
 const doctor=item('op-doc','Doc','医生'), oldSkill={...item('ability-doc-stim-pistol','Stim Pistol'),subAbility:false};
 const newSkill={...item('ability-doc-e-heal-monitor','E-HEAL Monitor'),subAbility:false};
 const retreat=item('gear-retired','Retired Shield','旧盾');
 function box(){return doc.querySelector('#update-list input[aria-label*="图标"]');}
 async function check(response){
  e.host.iconResponse=response;
  await e.resource.check();
  ui.render(e.resource.getState());
 }
 async function offer(changes){await check({update:true,summary:{...counts,changes:{...empty,...changes}}});}
 await e.resource.initialize();
 dom.window.MobileIconLabels={localName:entry=>entry.id===newSkill.id?'医用监护仪':''};
 await offer({skillsChanged:[{operator:doctor,added:[newSkill],removed:[oldSkill]}],equipmentRetired:[retreat],
  namesChanged:[{before:{...newSkill,name:'Old Monitor'},after:newSkill}]});
 assert.equal(panel.hidden,false);
 assert.equal(content.childNodes.length,0);
 const toggle=panel.querySelector('summary');
 assert.equal(toggle.closest('label'),null);
 box().click();
 assert(!ui.selectedIds().includes('annotation-catalog'));
 toggle.click();
 await sleep(5);
 assert(panel.open && !box().checked);
 assert.match(content.textContent,/防守方 · 医生（Doc）主技能：Stim Pistol → 医用监护仪（E-HEAL Monitor）/);
 assert.match(content.textContent,/退役装备（1）防守方 · 旧盾（Retired Shield）/);
 assert.match(content.textContent,/Old Monitor → E-HEAL Monitor/);
 assert(!e.calls.some(url=>url.includes('/install')));
 const first=content.firstElementChild, state=e.resource.getState();
 ui.render({...state,busy:true,phase:'installing',progress:{current:1,total:2,name:'地图'}});
 ui.render({...state,updates:state.updates.filter(row=>row.id!=='house')});
 assert.equal(content.firstElementChild,first);
 assert.equal(box().checked,false);
 cases.push('Doctor skill replacement and retired gear are readable with the local translation and original names before download. Preview stays open and deselected through unrelated progress and map updates.');
 const recruit=item('op-recruit-test','Fixture <Recruit>','新干员','attack');
 const primary={...item('ability-recruit-primary','Signal Beacon','信标','attack'),subAbility:false};
 const secondary={...item('ability-recruit-secondary','Range Sensor','','attack'),subAbility:true};
 await offer({operatorsAdded:[{...recruit,abilities:[primary,secondary]}]});
 assert.equal(content.querySelectorAll('li').length,1);
 assert.match(content.textContent,/进攻方 · 新干员（Fixture <Recruit>）主技能新增：信标（Signal Beacon）副技能新增：Range Sensor/);
 assert.equal(content.querySelector('recruit'),null);
 assert(!content.textContent.includes('Doc'));
 cases.push('A newer report for the same revision replaces the open preview with the new operator and their main and secondary skills. Markup-like names render as text.');
 await offer({avatarsChanged:[doctor]});
 assert.equal(content.querySelectorAll('h2').length,1);
 assert.equal(content.querySelector('h2').textContent,'头像更新（1）');
 assert.equal(box().closest('li').querySelector('.update-item-copy > span').textContent,'头像更新 1');
 await offer({avatarsChanged:[{...doctor,sourceChanged:true}]});
 assert.equal(content.querySelector('h2').textContent,'头像来源变更（1）');
 assert.equal(box().closest('li').querySelector('.update-item-copy > span').textContent,'头像来源变更 1');
 cases.push('An avatar-only update appears once under its own heading. A changed URL with no confirmed image change is labeled separately in both the summary and detail.');
 await check({iconError:'网络不可用'});
 assert(panel.open && !panel.hidden && !box().checked);
 await check({iconError:'无有效干员',iconRejected:true});
 assert(panel.hidden && !panel.open && !content.textContent && !box());
 await offer({avatarsChanged:[doctor]});
 await check({update:false,summary:counts});
 assert(panel.hidden && !box());
 for(const summary of [counts,{...counts,changes:{...empty,avatarsChanged:[{}]}}]){
  await check({update:true,summary});
  assert(panel.hidden && box());
  assert.match(box().closest('li').textContent,/新增干员 0/);
 }
 await offer({avatarsChanged:[doctor]});
 await e.resource.installPending(['annotation-catalog']); ui.render(e.resource.getState());
 assert(panel.hidden && !box());
 cases.push('The detail follows the installable candidate through transient errors, rejection, no-change checks and installation. Legacy or invalid optional details preserve the count-based download offer.');
 assert(history.hidden);
 const noor=item('op-noor','Noor'), lance={...item('ability-noor-horus-lance-launcher','Horus Lance Launcher'),subAbility:false};
 const change={...empty,skillsChanged:[{operator:doctor,added:[newSkill],removed:[oldSkill]}],operatorsAdded:[{...noor,abilities:[lance]}]};
 const firstReceipt={revision:'b'.repeat(64),installedAt:Date.UTC(2026,11,5,9,30),changes:change};
 await offer(change);
 assert(history.hidden);
 e.host.iconInstall={lastInstalledChange:firstReceipt};
 await e.resource.installPending(['annotation-catalog']); ui.render(e.resource.getState());
 assert(panel.hidden && !history.hidden && !history.open && !historyContent.textContent);
 const beforeExpand=e.calls.length;
 history.querySelector('summary').click();await sleep(5);
 assert(history.open && !box());
 assert.match(historyContent.textContent,/防守方 · Noor主技能新增：Horus Lance Launcher/);
 assert.match(historyContent.textContent,/主技能：Stim Pistol → 医用监护仪（E-HEAL Monitor）/);
 assert.equal(historyTime.dateTime,new Date(firstReceipt.installedAt).toISOString());
 dom.window.MobileIconLabels.localName=entry=>entry.id===noor.id?'努尔':'';
 dom.window.dispatchEvent(new dom.window.Event('r6-icon-label-change'));
 assert.match(historyContent.textContent,/努尔（Noor）/);
 assert.equal(e.calls.length,beforeExpand);
 cases.push('After a successful install the history shows the native receipt, installation time, Noor and the Doc rework. Expanding it and editing a local alias send no requests.');
 const retainedRow=historyContent.firstElementChild;
 await e.resource.installPending(['bank']);ui.render(e.resource.getState());
 const nextRevision='c'.repeat(64), later={...firstReceipt,revision:nextRevision,installedAt:firstReceipt.installedAt+3600000,changes:{...empty,avatarsChanged:[doctor]}};
 await check({revision:nextRevision,update:true,summary:{...counts,changes:later.changes}});
 toggle.click();await sleep(5);
 assert(!history.hidden && history.open && panel.open && historyContent.firstElementChild===retainedRow);
 assert.match(content.textContent,/头像更新/);assert(!content.textContent.includes('Noor'));
 e.host.iconInstall={revision:'e'.repeat(64),lastInstalledChange:later};
 await e.resource.installPending(['annotation-catalog']);ui.render(e.resource.getState());
 assert(e.catalog.getState().update && historyContent.firstElementChild===retainedRow);
 e.host.blockIconInstall=true;
 const interrupted=e.resource.installPending(['annotation-catalog']);await sleep(5);
 await e.resource.cancel();await interrupted;e.host.blockIconInstall=false;ui.render(e.resource.getState());
 assert.match(e.catalog.getState().message,/取消/);
 assert.deepEqual(e.catalog.getState().lastInstalledChange,firstReceipt);
 await check({iconError:'拒收目录',iconRejected:true});
 assert(panel.hidden && history.open && historyContent.firstElementChild===retainedRow);
 cases.push('A pending avatar update can be viewed beside installed history. Map-only installs, mismatched revisions, cancellations and rejected candidates preserve the earlier receipt.');
 await check({revision:nextRevision,update:true,summary:{...counts,changes:later.changes}});
 e.host.iconInstall={revision:nextRevision,lastInstalledChange:later};
 await e.resource.installPending(['annotation-catalog']);ui.render(e.resource.getState());
 assert(panel.hidden && history.open);
 assert.equal(historyContent.querySelectorAll('li').length,1);
 assert.match(historyContent.textContent,/头像更新（1）防守方 · 医生/);
 assert(!historyContent.textContent.includes('Noor'));
 assert.equal(historyTime.dateTime,new Date(later.installedAt).toISOString());
 cases.push('The next successful install replaces the open history with its own timestamp and confirmed changes.');
 const restart=environment(), installedRevision='d'.repeat(64);
 restart.host.iconStatus={catalog:copy(base),revision:installedRevision,lastInstalledChange:firstReceipt};
 const localFetch=restart.host.fetch;
 restart.host.fetch=(url,...args)=>url.startsWith('/api/catalog/status') || url.startsWith('/api/maps/status') ? localFetch(url,...args) : Promise.reject(Error('源站断网'));
 const coldDom=new JSDOM(fs.readFileSync(path.join(__dirname,'../mobile-app/web/index.html'),'utf8'));
 const coldDoc=coldDom.window.document,coldUI=UI.create({document:coldDoc,updater:restart.resource});
 await restart.resource.initialize();coldUI.open();
 const coldHistory=coldDoc.getElementById('update-icon-history');
 coldHistory.querySelector('summary').click();await sleep(5);
 assert(!coldHistory.hidden && coldHistory.open && coldDoc.getElementById('update-icon-details').hidden);
 const restored=coldDoc.getElementById('update-icon-history-changes').textContent;
 assert(restored.includes('Horus Lance Launcher') && restored.includes('Stim Pistol → E-HEAL Monitor'));
 assert.equal(restart.catalog.getState().revision,installedRevision);assert.deepEqual(restart.catalog.getState().lastInstalledChange,firstReceipt);
 assert.deepEqual(restart.calls.sort(),['/api/catalog/status','/api/maps/status']);
 await restart.resource.check();coldUI.render(restart.resource.getState());
 assert.equal(coldDoc.getElementById('update-icon-history-changes').textContent,restored);
 coldDom.window.close();
 cases.push('Offline cold startup reads history from local status only. A later fingerprint-only catalog revision and an unsuccessful network check retain the last meaningful changes.');
 for(const receipt of [undefined,{...later,installedAt:9e15},{...later,changes:empty},{...later,changes:{...empty,skillsChanged:[{}]}}]){
  const legacy=environment();
  legacy.host.iconStatus={catalog:copy(base),revision:installedRevision,lastInstalledChange:receipt};
  await legacy.catalog.initialize();
  assert(legacy.catalog.getState().supported);
  assert.equal(legacy.catalog.getState().revision,installedRevision);
  assert.equal(legacy.catalog.getState().lastInstalledChange,null);
 }
 cases.push('Legacy installed catalogs and malformed or empty optional receipts still load the offline library without inventing history.');
 dom.window.close();
}
(async()=>{
 let e=environment();await e.resource.initialize();assert(e.maps.getState().taskSupport&&e.catalog.getState().deepCheckSupport);assert.equal(e.calls.length,2);cases.push('task capabilities are negotiated through local status without startup network checks');
 await e.resource.check();assert(e.calls.some(p=>p.includes('/api/maps/check?task=')));assert(e.calls.some(p=>p.includes('/api/catalog/check?task=')));assert.equal(e.resource.getState().updates.length,3);cases.push('both adapters attach unique native task IDs only when the host advertises support');
 let start=e.calls.length;await e.resource.installPending(['bank']);const requests=e.calls.slice(start);assert(requests.some(p=>p.startsWith('/api/maps/install?id=bank')));assert(!requests.some(p=>p.includes('id=house')||p.includes('/catalog/install')));assert.equal(e.resource.getState().updates.length,2);cases.push('selected downloads install only requested maps and leave other maps/icons pending');
 start=e.calls.length;await e.resource.check({deep:true,catalogOnly:true});assert(!e.calls.slice(start).some(p=>p.includes('/api/maps/check')));assert(e.calls.slice(start).some(p=>p.includes('/api/catalog/check?deep=1&task=')));assert.equal(e.catalog.getState().lastDeepChecked,300);assert.equal(Catalog.create(e.host).getState().lastDeepChecked,300);cases.push('explicit deep image checks target only icons and preserve a separate successful deep-check timestamp');
 e=environment();await e.resource.initialize();
 const partial={operatorsAdded:0,operatorsUpdated:0,itemsAdded:0,itemsUpdated:0,imagesChecked:4,imagesUpdated:1,imagesDeferred:1};
 e.host.iconResponse={update:true,summary:partial};
 await e.catalog.check();assert.equal(e.catalog.getState().summary.imagesUpdated,1);assert.match(e.catalog.getState().message,/发现图标资料更新.*本轮核对 3 张图片，另有 1 张暂未核实/);
 e.host.iconResponse={update:false,summary:{...partial,imagesUpdated:0,imagesDeferred:0}};
 await e.catalog.check();assert.match(e.catalog.getState().message,/本轮未发现.*本轮核对 4 张图片/);
 cases.push('ordinary checks report sampled PNGs, pending image-only changes, and temporarily unavailable images without claiming complete library coverage');
 e=environment();await e.resource.initialize();await e.resource.check();e.host.blockDownload=true;const pending=e.resource.installPending(['bank','house']);await sleep(180);assert.equal(e.maps.getState().transfer.bytes,1048576);assert.equal(e.resource.getState().canCancel,true);await e.resource.cancel();await pending;assert.equal(e.maps.getState().installedCount,0);assert.equal(e.maps.getState().updates.length,2);assert(!e.calls.some(p=>p.includes('/maps/install?id=house')));assert.match(e.maps.getState().message,/保留/);cases.push('progress polls carry byte/stage values; cancellation reaches native endpoint, stops the queue and preserves old data');
 await sleep(500);const after=e.calls.length;await sleep(500);assert.equal(e.calls.length,after);cases.push('completed or cancelled task observers clear their timers and do not continue polling');
 e=environment();await e.resource.initialize();await e.resource.check();const nativeFetch=e.host.fetch;e.host.fetch=(url,...args)=>url.includes('/api/maps/install')?Promise.reject(Error('lost client request')):nativeFetch(url,...args);await e.resource.installPending(['bank']);assert(e.calls.some(url=>url.includes('/api/maps/cancel?task=')));assert.equal(e.maps.getState().updates.length,2);cases.push('a lost client transport also requests native producer cancellation and retains pending updates for retry');
 for (const failure of ['native','invalid','offline']) {
  e=environment(true);
  const dictionary=(revision,text)=>({revision:revision.repeat(64),calls:{bank:{Vault:text}},spawns:{}});
  const words=e.host.MobileMapCallouts, urlFetch=e.host.fetch;
  e.host.calloutResponse={callouts:dictionary('1','原金库')};
  await e.resource.check();
  await e.resource.installPending(['map-callouts']);
  e.host.calloutResponse={callouts:dictionary('2','候选金库')};
  await e.resource.check();
  assert(e.resource.getState().updates.some(item=>item.id==='map-callouts'));
  if(failure==='native') e.host.calloutResponse={calloutError:'地图报点词表缺少有效译名'};
  if(failure==='invalid') e.host.calloutResponse={callouts:{revision:'3'.repeat(64),calls:{},spawns:{}}};
  if(failure==='offline') e.host.fetch=(url,...args)=>url.includes('/api/catalog/check')?Promise.reject(Error('offline')):urlFetch(url,...args);
  await e.resource.check();
  const failed=e.resource.getState();
  assert.match(failed.callouts.message,/词表检查失败/);
  assert(failed.updates.some(item=>item.id==='annotation-catalog'));
  assert.equal(failed.updates.some(item=>item.id==='map-callouts'),failure==='offline');
  if(failure==='offline') assert.match(failed.callouts.message,/上次查到的词表仍可手动安装/);
  await e.resource.installPending(['map-callouts']);
  assert.equal(Callouts.create(e.host).resolve('bank','calls','Vault'),failure==='offline'?'候选金库':'原金库');
  e.host.fetch=urlFetch;
  e.host.calloutResponse={callouts:dictionary('4','更新金库')};
  await e.resource.check();
  await e.resource.installPending(['map-callouts']);
  assert.equal(words.resolve('bank','calls','Vault'),'更新金库');
 }
 cases.push('Native and Web dictionary validation failures remove the stale install entry. Offline rechecks preserve a verified earlier candidate, and healthy checks recover normally.');
 e=environment(true);
 let offeredNames;
 e.host.MobileMapUpdates={offerNames:names=>{offeredNames=names;}};
 e.host.calloutResponse={mapNames:{Bank:'新银行'},callouts:{revision:'6'.repeat(64),calls:{bank:{Vault:'新金库'}},spawns:{}}};
 await e.resource.check();
 const wordsBefore=e.host.MobileMapCallouts.getState(), iconsBefore=e.catalog.getState();
 assert.equal(wordsBefore.update,true);
 assert.equal(iconsBefore.update,true);
 const previousFetch=e.host.fetch;
 e.host.fetch=(url,...args)=>url.includes('/api/catalog/check') ?
  Promise.resolve({status:409,ok:false,json:async()=>({ok:false,error:'已有较新的资料检查结果',
   mapNames:{Bank:'旧银行'},callouts:{revision:'5'.repeat(64),calls:{bank:{Vault:'旧金库'}},spawns:{}}})}) :
  previousFetch(url,...args);
 await e.resource.check();
 assert.deepEqual(offeredNames,{Bank:'新银行'});
 assert.deepEqual(e.host.MobileMapCallouts.getState(),wordsBefore);
 assert.equal(e.catalog.getState().availableRevision,iconsBefore.availableRevision);
 assert.equal(e.catalog.getState().update,true);
 cases.push('A superseded combined check leaves the newer map names, callout candidate and icon candidate visible without reporting an invalid dictionary.');
 for (const failure of ['native','deep','invalid','transient']) {
  e=environment();
  await e.resource.check();
  assert(e.resource.getState().updates.some(item=>item.id==='annotation-catalog'));
  if(failure==='native') e.host.iconResponse={iconError:'官网干员目录的进攻方没有可用干员',iconRejected:true};
  if(failure==='invalid') e.host.iconResponse={revision:'not-a-revision'};
  if(failure==='transient') e.host.iconResponse={iconError:'图标资料请求失败'};
  const fetch=e.host.fetch;
  if(failure==='deep') e.host.fetch=(url,...args)=>url.includes('/api/catalog/check?deep=1')?
    Promise.resolve({status:422,ok:false,json:async()=>({ok:false,error:'拒收目录'})}):fetch(url,...args);
  await e.resource.check(failure==='deep'?{deep:true,catalogOnly:true}:undefined);
  const failed=e.resource.getState(), retryable=failure==='transient';
  assert.equal(failed.updates.some(item=>item.id==='annotation-catalog'),retryable);
  assert.equal(failed.catalog.availableRevision,retryable?'b'.repeat(64):null);
  assert.equal(failed.catalog.summary===null,!retryable);
  assert(failed.updates.some(item=>item.id==='bank'));
  const before=e.calls.length;
  await e.resource.installPending(['annotation-catalog']);
  assert.equal(e.calls.slice(before).some(url=>url.includes('/api/catalog/install?')),retryable);
  e.host.fetch=fetch;
  e.host.iconResponse={};
  await e.resource.check();
  assert(e.resource.getState().updates.some(item=>item.id==='annotation-catalog'));
 }
 cases.push('Deterministically rejected icon metadata clears both candidate revision and selection in shallow/deep checks. A transient failure preserves the prior candidate and unrelated maps.');
 for (const failure of ['native','invalid','transient']) {
  e=environment();
  await e.resource.check();
  assert(e.resource.getState().updates.some(item=>item.id==='bank'));
  const fetch=e.host.fetch;
  if(failure==='native') e.host.fetch=(url,...args)=>url.includes('/api/maps/check')?
    Promise.resolve({status:422,ok:false,json:async()=>({ok:false,error:'拒收目录'})}):fetch(url,...args);
  if(failure==='invalid') e.host.mapResponse={maps:[{id:'bank',name:'Bank',revision:2,minFloorNumber:0,maxFloorNumber:2},{id:'bank',name:'Duplicate'}]};
  if(failure==='transient') e.host.fetch=(url,...args)=>url.includes('/api/maps/check')?Promise.reject(Error('offline')):fetch(url,...args);
  await e.resource.check();
  const failed=e.resource.getState(), retryable=failure==='transient';
  assert.equal(failed.updates.some(item=>item.id==='bank'),retryable);
  assert(failed.updates.some(item=>item.id==='annotation-catalog'));
  if(retryable) assert.match(failed.maps.message,/上次查到的地图仍可手动安装/);
  const before=e.calls.length;
  await e.resource.installPending(['bank']);
  assert.equal(e.calls.slice(before).some(url=>url.includes('/api/maps/install?id=bank')),retryable);
  e.host.fetch=fetch;
  e.host.mapResponse={};
  await e.resource.check();
  await e.resource.installPending(['house']);
  assert(e.resource.getState().lastInstalledIds.includes('house'));
 }
 cases.push('Rejected map catalogs clear old selections and block stale install, while offline checks retain earlier valid downloads and icon updates.');
 const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../mobile-app/web/index.html'),'utf8'));const doc=dom.window.document,calls=[];let state={ready:true,supported:true,autoCheck:false,busy:false,phase:'idle',lastChecked:200,maps:{message:'map failed',lastChecked:100},catalog:{message:'icons current',lastChecked:200,lastDeepChecked:180,deepCheckSupport:true},updates:[{id:'bank',name:'Bank',revision:2,oldRevision:1},{id:'annotation-catalog',kind:'catalog',nameZh:'图标',summary:{imagesUpdated:1}}]};
 const ui=UI.create({document:doc,updater:{getState:()=>state,installPending:ids=>calls.push(ids),check:arg=>calls.push(arg),cancel:()=>calls.push('cancel')}});ui.render(state);
 const boxes=doc.querySelectorAll('#update-list input');boxes[0].checked=false;boxes[0].dispatchEvent(new dom.window.Event('change'));doc.getElementById('update-install').click();await sleep(0);assert.deepEqual(calls[0],['annotation-catalog']);assert.match(doc.getElementById('update-map-state').textContent,/map failed/);assert.match(doc.getElementById('update-icon-state').textContent,/icons current/);cases.push('real update UI keeps per-resource outcomes and submits exactly the checked update IDs');
 ui.render({...state,busy:true,canCancel:true,phase:'installing'});assert([...doc.querySelectorAll('#update-list input')].every(input=>input.disabled));assert(!doc.getElementById('update-cancel').hidden);ui.render(state);doc.getElementById('update-deep').click();await sleep(0);assert.deepEqual(calls[1],{deep:true,catalogOnly:true});cases.push('selection controls lock during work, explicit cancel remains reachable and deep checks require a dedicated action');
 ui.open();ui.close();assert(!calls.includes('cancel'));dom.window.close();cases.push('closing the resource panel does not silently cancel an active transaction');
 await previewChanges();
 const report={pass:true,cases,scope:'Production Web resource adapters/task observer with deterministic native-response doubles, plus real update UI in JSDOM. Actual native task fences are tested separately; no website transport or phone claim.'};fs.writeFileSync(path.join(__dirname,'mobile-v17-updates-regression.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
})().catch(error=>{console.error(error);process.exitCode=1});
