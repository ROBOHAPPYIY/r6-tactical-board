'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),crypto=require('crypto');
const {JSDOM}=require('jsdom');
const web=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?path.join(__dirname,'../mobile-app/web'):path.resolve(__dirname,'../../web');
const html=fs.readFileSync(path.join(web,'index.html'),'utf8'),cases=[],samples=[];
const dom=new JSDOM(html,{url:'https://appassets.androidplatform.net/assets/index.html'}),win=dom.window,doc=win.document,byId=id=>doc.getElementById(id),app=byId('app');
const styles=[...doc.querySelectorAll('link[rel="stylesheet"]')].map(node=>node.getAttribute('href')).filter(name=>name&&!/^(?:https?:|\/)/.test(name));
for(const name of styles){const style=doc.createElement('style');style.textContent=fs.readFileSync(path.join(web,name),'utf8');doc.head.appendChild(style);}
// CSS sizing can be checked before the parent integrates the new entry. Full
// settings DOM/behaviour is separately checked by its integration suite.
let settings=byId('global-settings-open');if(!settings){settings=doc.createElement('button');settings.id='global-settings-open';settings.className='icon-button';byId('topbar').appendChild(settings);}
byId('portrait-more-button').hidden=false;
function selectors(text){const parts=[];let part='',depth=0;for(const c of text){if(c==='('||c==='[')depth++;if(c===')'||c===']')depth--;if(c===','&&!depth){parts.push(part.trim());part='';}else part+=c;}if(part.trim())parts.push(part.trim());return parts;}
function specificity(selector){
 // The rules matching these targets use flat selector lists. A functional
 // pseudo-class takes its most specific argument, not the sum of the list.
 const clean=selector.replace(/:where\([^)]*\)/g,'').replace(/:(?:is|not|has)\(([^()]*)\)/g,(_,list)=>
  selectors(list).sort((a,b)=>{
   const left=specificity(a),right=specificity(b);
   return right[0]-left[0]||right[1]-left[1]||right[2]-left[2];
  })[0]);
 const ids=(clean.match(/#[\w-]+/g)||[]).length;
 const classes=(clean.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+(?:\([^)]*\))?/g)||[]).length;
 const types=(clean.replace(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|::?[\w-]+(?:\([^)]*\))?/g,'').match(/(?:^|[\s>+~])([a-z][\w-]*)/gi)||[]).length;
 return[ids,classes,types];
}
function mediaMatches(text,viewport){return selectors(text).some(query=>{
 if(/prefers-reduced-motion/.test(query))return false;
 const orientation=/orientation\s*:\s*(portrait|landscape)/.exec(query);if(orientation&&orientation[1]!== (viewport.height>=viewport.width?'portrait':'landscape'))return false;
 for(const m of query.matchAll(/\((min|max)-(width|height)\s*:\s*(\d+)px\)/g)){const actual=viewport[m[2]],limit=Number(m[3]);if(m[1]==='min'?actual<limit:actual>limit)return false;}
 return true;
});}
function cascade(node,viewport){
 const values={},weights={};let order=0;
 function visit(rules){for(const rule of rules){
  if(rule.type===4){if(mediaMatches(rule.conditionText,viewport))visit(rule.cssRules);continue;}
  if(rule.cssRules){visit(rule.cssRules);continue;}
  if(rule.type!==1)continue;order++;
  for(const selector of selectors(rule.selectorText)){let match=false;try{match=node.matches(selector);}catch{}if(!match)continue;
   const rank=specificity(selector);
   for(let i=0;i<rule.style.length;i++){const name=rule.style[i],priority=rule.style.getPropertyPriority(name)==='important'?1:0,weight=[priority,...rank,order],old=weights[name];
    let wins=!old;if(old){for(let j=0;j<weight.length;j++){if(weight[j]!==old[j]){wins=weight[j]>old[j];break;}}}
    if(wins){weights[name]=weight;values[name]={value:rule.style.getPropertyValue(name).trim(),selector,weight};}
   }
  }
 }}
 for(const sheet of doc.styleSheets)visit(sheet.cssRules);return values;
}
const value=(node,viewport,name)=>cascade(node,viewport)[name]?.value;
try{
 app.classList.add('portrait-ui');byId('right-pane').hidden=false;
 const viewports=[{width:320,height:568},{width:360,height:800},{width:390,height:844},{width:390,height:320}];
 for(const viewport of viewports){
  const header=cascade(byId('topbar'),viewport),heading=cascade(doc.querySelector('.map-heading'),viewport),title=cascade(byId('map-name'),viewport),subtitle=cascade(byId('map-subtitle'),viewport);
  assert.equal(header.display.value,'grid');assert.equal(header['grid-template-columns'].value,'minmax(0,1fr) auto');assert.equal(header.gap.value,'6px');
  assert.equal(heading.flex.value,'1 1 auto');assert.equal(heading['min-width'].value,'0');assert.equal(heading.overflow.value,'hidden');assert.equal(heading['text-align'].value,'left');
  for(const line of[title,subtitle]){assert.equal(line.display.value,'-webkit-box');assert.equal(line['max-width'].value,'100%');assert.equal(line['white-space'].value,'normal');assert.equal(line.overflow.value,'hidden');assert.equal(line['-webkit-line-clamp'].value,'2');assert.equal(line['overflow-wrap'].value,'anywhere');}
  const systemActions=doc.querySelector('.topbar .system-actions');
  assert.equal(value(systemActions,viewport,'display'),'grid');
  assert.equal(value(systemActions,viewport,'grid-column'),'2/-1');
  assert.equal(value(systemActions,viewport,'grid-template-columns'),'repeat(4,minmax(44px,1fr))');
  for(const button of[settings,byId('portrait-more-button'),byId('callout-search-open'),byId('export-open')]){assert.equal(button.parentElement,systemActions);assert.equal(value(button,viewport,'width'),'100%');assert.equal(value(button,viewport,'height'),'44px');assert.equal(value(button,viewport,'min-width'),'44px');}
  assert.equal(value(doc.querySelector('.map-switch>svg'),viewport,'flex'),'none');assert.equal(value(doc.querySelector('.app-mark'),viewport,'justify-content'),'center');
  samples.push({viewport,headerColumns:header['grid-template-columns'],headingFlex:heading.flex,subtitleDisplay:subtitle.display});
  cases.push(`portrait header at ${viewport.width}x${viewport.height}: name column wraps within two lines while all four 44px actions and the arrow keep their size; the subtitle survives the legacy short-height rule`);
 }
 const portrait=viewports[2],upper=cascade(byId('left-badge'),portrait),lower=cascade(byId('right-badge'),portrait);
 for(const badge of[upper,lower]){assert.equal(badge.left.value,'8px');assert.equal(badge.top.value,'7px');assert.equal(badge['max-width'].value,'calc(100% - 16px)');assert.equal(badge['white-space'].value,'nowrap');assert.equal(badge['text-overflow'].value,'ellipsis');assert.equal(badge.overflow.value,'hidden');assert.equal(badge.position.value,'absolute');assert.equal(badge['pointer-events'].value,'none');}
 assert.deepEqual(upper.left.weight.slice(0,4),lower.left.weight.slice(0,4));assert.equal(lower.left.selector,'#app.portrait-ui .floor-badge');assert(lower.left.weight[1]>=1&&lower.left.weight[2]>=2);
 samples.push({upperLeft:upper.left,lowerLeft:lower.left});
 cases.push('actual parsed CSS cascade beats the legacy right-pane ID selector and gives both stacked floor badges identical pane-relative corners and bounded single-line text');

 app.style.setProperty('--safe-left','30px');app.style.setProperty('--safe-right','20px');byId('map-name').textContent='新疆本地化地图名称'.repeat(20);byId('map-subtitle').textContent='Long subtitle for offline map availability '.repeat(20);byId('left-badge').textContent='上 · 非常长的楼层名称'.repeat(20);byId('right-badge').textContent='下 · 非常长的楼层名称'.repeat(20);
 assert.equal(value(byId('left-badge'),portrait,'left'),'8px');assert.equal(value(byId('right-badge'),portrait,'left'),'8px');assert(!value(byId('left-badge'),portrait,'max-width').includes('safe'));
 assert.equal(value(byId('map-name'),portrait,'-webkit-line-clamp'),'2');assert.equal(value(byId('map-subtitle'),portrait,'overflow'),'hidden');
 cases.push('long map and floor names stay within declared line bounds and floor labels do not add the safe-left inset again inside the native-safe viewport');

 for(const [pane,badge,map]of[['left-pane','left-badge','map-left'],['right-pane','right-badge','map-right']]){assert.equal(byId(badge).parentElement,byId(pane));assert.equal(byId(map).contains(byId(badge)),false);assert.equal(value(byId(pane),portrait,'position'),'relative');byId(map).style.transform='translate(100px,200px) rotate(45deg) scale(3)';assert.equal(value(byId(badge),portrait,'position'),'absolute');assert.equal(cascade(byId(badge),portrait).transform,undefined);}
 cases.push('floor captions remain siblings of the transformed canvas inside their own positioned panes, so map translation/rotation/zoom do not reposition the caption');

 app.classList.add('controls-hidden');assert.equal(value(byId('topbar'),portrait,'visibility'),'hidden');settings.hidden=true;assert.equal(value(settings,portrait,'display'),'none');settings.hidden=false;app.classList.remove('controls-hidden');
 cases.push('portrait header constraints preserve full-screen visibility rules and the important hidden attribute still wins over the settings action display');

 app.classList.remove('portrait-ui');const landscape={width:844,height:390};assert.equal(value(byId('topbar'),landscape,'display'),'grid');assert.equal(value(byId('topbar'),landscape,'grid-template-columns'),'minmax(0,1fr) auto auto');assert.equal(value(doc.querySelector('.top-actions'),landscape,'display'),'flex');assert.equal(value(byId('right-badge'),landscape,'left'),'9px');assert.equal(value(byId('left-badge'),landscape,'top'),'8px');
 cases.push('returning to landscape restores its fixed action-slot grid rather than portrait columns; original pane-caption offsets remain unchanged');
 const report={pass:true,cases,samples,sourceHashes:Object.fromEntries(styles.map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync(path.join(web,name))).digest('hex')])),scope:'JSDOM parses the shipped stylesheets; matching author rules are resolved with importance, ordinary-selector specificity, source order and the tested viewport media conditions. Checks CSS layout/truncation contracts, not actual browser glyph layout, pixels, Android cutout/IME/font scaling or visual acceptance.'};
 const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-portrait-label-regression.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({pass:true,cases:cases.length}));
}finally{dom.window.close();}
