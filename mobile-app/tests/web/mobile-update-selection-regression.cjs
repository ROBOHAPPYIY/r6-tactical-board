'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const { create } = require('../mobile-app/web/resource-updates.js');

(async () => {
  const cases = [], calls = { maps: [], icons: 0, words: 0 };
  let offers = [], sendMaps, withWords = true, withIcons = true, busy = false, transfer = null, progress = null;
  const maps = {
    initialize: async () => {}, subscribe: fn => {sendMaps = fn;},
    getState: () => ({ready:true, supported:true, busy, taskSupport:true, updates:offers, transfer, progress}),
    installPending: async ids => {calls.maps.push(Array.from(ids));}
  };
  const icons = {
    initialize: async () => {}, subscribe: () => {},
    getState: () => ({ready:true, supported:true, update:withIcons, availableRevision:'icons2'}),
    installPending: async () => {calls.icons++;}
  };
  const vocabulary = {
    getState: () => ({update:withWords, availableRevision:'terms2', message:''}),
    installPending: async () => {calls.words++;}
  };
  const coordinator = create({MobileMapCallouts:vocabulary}, maps, icons);
  const r = await fixture({configureHost(win) {
    Object.defineProperty(win,'MobileResourceUpdates',{configurable:true,get:()=>coordinator,set() {}});
  }});
  const {byId,click}=r, all=byId('update-select-all'), onlyMap=byId('update-only-map'), onlyWords=byId('update-only-callouts');
  const boxes = () => Array.from(byId('update-list').querySelectorAll('input'));
  const selected = () => boxes().flatMap((node,i) => node.checked ? [coordinator.getState().updates[i].id] : []);
  try {
    offers=Array.from(r.win.MobileMapData.maps,map=>({id:map.id,nameZh:map.nameZh,revision:'v2',oldRevision:'v1'}));
    sendMaps();
    click('global-settings-open');click('update-open');
    assert.equal(boxes().length,31);assert.equal(selected().length,31);
    assert(all.checked && !all.indeterminate && !onlyWords.hidden && !onlyMap.hidden);
    click('update-only-callouts');assert.deepEqual(selected(),['map-callouts']);
    assert(!all.checked && all.indeterminate);assert.deepEqual(calls,{maps:[],icons:0,words:0});
    click('update-install');await r.settle();
    assert.deepEqual(calls,{maps:[],icons:0,words:1});
    cases.push('With 29 map updates and both shared resources, one tap selects only Chinese callouts. A second explicit tap installs them without invoking the map or icon download adapter.');

    click('update-only-map');assert.deepEqual(selected(),['bank']);
    const old=offers;
    offers=offers.concat([{id:'new-offer',nameZh:'新增地图',revision:'next'}]);sendMaps();
    assert.deepEqual(selected(),['bank']);
    click('updates-close');click('update-open');assert.deepEqual(selected(),['bank']);
    click('update-install');await r.settle();
    assert.deepEqual(calls,{maps:[['bank']],icons:0,words:1});
    cases.push('Only current map resolves to Bank from the actual page. A new offer and reopening the sheet do not broaden a narrowed selection. Installation receives only Bank.');

    all.click();assert(all.checked && !all.indeterminate && selected().length===32);
    all.click();assert(!all.checked && !all.indeterminate && !selected().length && byId('update-install').disabled);
    boxes()[1].click();assert(all.indeterminate);assert.deepEqual(selected(),[offers[1].id]);
    busy=true;sendMaps();assert(all.disabled && onlyMap.disabled && onlyWords.disabled);
    click('update-only-callouts');assert.deepEqual(selected(),[offers[1].id]);busy=false;sendMaps();
    cases.push('Select all, clear all and individual checkboxes share their state and download count. While an update is busy every shortcut is disabled.');

    withWords=false;withIcons=false;offers=old.filter(item=>item.id!=='bank');sendMaps();
    assert(onlyWords.hidden && onlyMap.hidden && !byId('update-selection').hidden);
    offers=[offers[0]];sendMaps();assert(byId('update-selection').hidden);
    offers=[];sendMaps();assert(byId('update-selection').hidden && byId('update-install').disabled);
    assert.deepEqual(r.errors,[]);
    cases.push('An absent current map or dictionary is never offered as a shortcut. Single-item and empty updates keep the simple list and download controls.');
    const detail = () => byId('update-map-state').textContent.split('\n').pop();
    busy = true;
    progress = {current:1, total:1, name:'银行'};
    transfer = {phase:'downloading', name:'Bank', bytes:1536*1024, totalBytes:2*1048576, resumeCount:1, resumeFromBytes:1024*1024};
    sendMaps();
    assert.equal(detail(), '下载 · 银行 · 1.5 MB / 2.0 MB（75%） · 已从 1.0 MB 续传');
    transfer = {...transfer, bytes:512, totalBytes:null, resumeFromBytes:0}; sendMaps();
    assert.equal(detail(), '下载 · 银行 · 512 B');
    progress = null; transfer = {phase:'downloading', name:'地图目录', bytes:8192}; sendMaps();
    assert.equal(detail(), '下载 · 地图目录 · 8.0 KB');
    cases.push('The Android update sheet uses the selected Chinese map name, actual file percentage and confirmed resume offset. A full replacement or unknown length shows only the measured bytes.');
    fs.writeFileSync(path.join(__dirname,'mobile-update-selection-regression.json'),JSON.stringify({pass:true,cases},null,2));
  } finally {await r.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
