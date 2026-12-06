const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {create}=require('../mobile-app/web/update-http.js'),cases=[];
const messages={unsupported:'此环境不支持安卓地图更新',invalidJson:'地图更新接口未能返回有效数据',failure:'地图更新请求失败',textFailure:'更新地图缓存无法读取'};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function hostFor(fetch,options={}){
 const pending=new Map(),calls=[],cleared=[],controllers=[];let sequence=0;
 const host={fetch,setTimeout(fn,ms){assert.equal(this,host);const id=sequence++;pending.set(id,{fn,ms});return id;},clearTimeout(id){assert.equal(this,host);cleared.push(id);pending.delete(id);}};
 if(options.controller!==false)host.AbortController=class{constructor(){this.signal={aborted:false};controllers.push(this);}abort(){this.signal.aborted=true;}};
 const original=host.fetch;if(typeof original==='function')host.fetch=async function(url,request){calls.push({url,request});return original(url,request);};
 return{host,pending,calls,cleared,controllers,request:create(host,messages),fire(){const first=pending.values().next().value;assert.ok(first);first.fn();}};
}
async function run(){
 {
  const env=hostFor(async()=>({ok:true,json:async()=>({ok:true,value:42})}));const result=await env.request('/api/maps/status',false,15000);
  assert.equal(result.value,42);assert.equal(env.calls[0].request.method,'GET');assert.equal(env.calls[0].request.cache,'no-store');assert.equal(env.calls[0].request.credentials,'omit');assert.equal(env.controllers[0].signal.aborted,false);assert.deepEqual(env.cleared,[0]);assert.equal(env.pending.size,0);
  cases.push('successful JSON GET preserves no-store/omit options and clears a valid zero-valued timer without aborting the completed request');
 }
 {
  const env=hostFor(async()=>({ok:true,text:async()=>'<svg/>'}));assert.equal(await env.request('/cache',true,20000),'<svg/>');assert.equal(env.pending.size,0);cases.push('text mode returns the SVG body and clears the timer after the body finishes');
 }
 for(const timeout of[15000,20000,45000,90000,240000,undefined]){
  const env=hostFor(()=>new Promise(()=>{}));const outcome=env.request('/waiting',false,timeout).catch(error=>error);assert.equal(env.pending.get(0).ms,timeout||30000);await tick();env.fire();const error=await outcome;assert.equal(error.message,'连接超时，请稍后重试');assert.equal(env.calls[0].request.signal.aborted,true);assert.equal(env.pending.size,0);assert.deepEqual(env.cleared,[0]);
 }
 cases.push('all existing 15/20/45/90/240 second deadlines and the 30 second default survive extraction, abort pending fetch and release their timers');
 for(const text of[false,true]){
  let release;const body=new Promise(resolve=>{release=resolve;});const env=hostFor(async()=>({ok:true,json:()=>body,text:()=>body}));const outcome=env.request('/slow-body',text,45000).catch(error=>error);await tick();assert.equal(env.pending.size,1);env.fire();assert.equal((await outcome).message,'连接超时，请稍后重试');assert.equal(env.controllers[0].signal.aborted,true);assert.equal(env.pending.size,0);release(text?'<svg/>':{ok:true});await tick();assert.equal(env.pending.size,0);
 }
 cases.push('the timeout covers unresolved JSON and text response bodies after headers, and a late body result cannot revive the timed-out request');
 {
  const env=hostFor(()=>new Promise(()=>{}),{controller:false});const outcome=env.request('/legacy',false,15000).catch(error=>error);await tick();assert.equal(env.calls[0].request.signal,undefined);env.fire();assert.equal((await outcome).message,'连接超时，请稍后重试');assert.equal(env.pending.size,0);cases.push('environments without AbortController still enforce and clean up the deadline');
 }
 {
  const env=hostFor(undefined);await assert.rejects(env.request('/offline',false,15000),{message:'此环境不支持安卓地图更新'});assert.equal(env.pending.size,0);cases.push('missing fetch reports the adapter-specific unsupported message before allocating a timer');
 }
 {
  const env=hostFor(async()=>{throw new Error('network failed');});await assert.rejects(env.request('/failed',false,45000),{message:'network failed'});assert.equal(env.pending.size,0);assert.deepEqual(env.cleared,[0]);cases.push('fetch failures retain their error and release the deadline timer');
 }
 {
  const original=new SyntaxError('original malformed JSON'),env=hostFor(async()=>({ok:true,json:async()=>{throw original;}}));await assert.rejects(env.request('/map-json',false,45000),{message:'地图更新接口未能返回有效数据'});const catalog=create(env.host,{unsupported:'此环境不支持资料更新',failure:'图标资料请求失败'});assert.equal(await catalog('/catalog-json',false,90000).catch(error=>error),original);assert.equal(env.pending.size,0);cases.push('map JSON decoding retains its localized error while catalogue decoding retains the exact original SyntaxError');
 }
 {
  for(const value of[null,{ok:false},{ok:true}]){
   const env=hostFor(async()=>({ok:false,json:async()=>value}));await assert.rejects(env.request('/http-failure',false,45000),{message:'地图更新请求失败'});assert.equal(env.pending.size,0);
  }
  const env=hostFor(async()=>({ok:false,json:async()=>({ok:false,error:'disk is full'})}));await assert.rejects(env.request('/native-failure',false,45000),{message:'disk is full'});assert.equal(env.pending.size,0);cases.push('HTTP errors, absent success envelopes and native error payloads preserve their existing failure messages');
 }
 {
  let reads=0;const env=hostFor(async()=>({ok:false,text:async()=>{reads++;return'error';}}));await assert.rejects(env.request('/cache-failure',true,20000),{message:'更新地图缓存无法读取'});assert.equal(reads,0);assert.equal(env.pending.size,0);cases.push('failed text HTTP status keeps the cache-read error and does not consume an untrusted error body');
 }
 {
  const env=hostFor(async()=>({ok:true,text:async()=>{throw new Error('body decode failed');}}));await assert.rejects(env.request('/text-decode',true,20000),{message:'body decode failed'});assert.equal(env.pending.size,0);cases.push('text body errors propagate unchanged and clean up the timer');
 }
 {
  let laterCalls=0,clearCalls=0;const sandbox={module:{exports:{}},setTimeout(fn,ms){laterCalls++;assert.equal(ms,30000);return 0;},clearTimeout(id){clearCalls++;assert.equal(id,0);}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../mobile-app/web/update-http.js'),'utf8'),sandbox);
  const request=sandbox.module.exports.create({fetch:async()=>({ok:true,json:async()=>({ok:true})})},messages);await request('/fallback',false);assert.equal(laterCalls,1);assert.equal(clearCalls,1);cases.push('hosts without timer methods use the environment timer fallback and clear its zero-valued handle');
 }
 {
  for(const source of['map-updates.js','catalog-updates.js']){const modulePath=path.join(__dirname,'../mobile-app/web',source);delete require.cache[require.resolve(modulePath)];assert.equal(typeof require(modulePath).create,'function');}
  const html=fs.readFileSync(path.join(__dirname,'../mobile-app/web/index.html'),'utf8');assert.ok(html.indexOf('src="update-http.js"')<html.indexOf('src="map-updates.js"'));assert.ok(html.indexOf('src="update-http.js"')<html.indexOf('src="catalog-updates.js"'));cases.push('each adapter still imports independently in CommonJS and the shipped browser page loads the shared transport before both adapters');
 }
 const report={pass:true,scope:'Focused Node/VM transport execution with deterministic timer and AbortController doubles; verifies response bodies, error identity and loading order without browser/device access.',cases};fs.writeFileSync(path.join(__dirname,'mobile-v15-web-update-http-regression.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}
run().catch(error=>{console.error(error);process.exitCode=1;});
