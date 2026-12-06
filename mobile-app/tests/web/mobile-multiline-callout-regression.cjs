'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {fixture}=require('./mobile-v18-layout-integration-regression.cjs');

async function verify(map, floor, original, words, custom) {
  const r=await fixture({storage:{'r6calls.mobile.v1':JSON.stringify({version:1,currentMap:map,views:{}})}});
  try {
    const w=r.win, find=node=>[...node.querySelectorAll('text')].find(t=>{
      const spans=[...t.querySelectorAll('tspan')];
      return spans.length===words.length && spans.every((item,i)=>item.textContent.trim()===words[i]);
    });
    assert.equal(r.engine.getState().mapId,map);
    r.engine.setFloors(floor,floor);
    const pane=r.byId('map-left'), onMap=find(pane), exported=find(r.engine.configureFloorSvg(floor));
    assert(onMap); assert(exported);
    const geometry=node=>[...node.querySelectorAll('tspan')].map(x=>[x.getAttribute('x'),x.getAttribute('y')]);
    const before=geometry(onMap);
    assert.deepEqual(geometry(exported),before);
    r.byId('callout-editor').open=true; await r.settle();
    const select=r.byId('callout-select'), input=r.byId('callout-name');
    select.selectedIndex=[...select.options].findIndex(o=>o.textContent===original+' · '+words.join(''));
    assert(select.selectedIndex>=0);select.dispatchEvent(new w.Event('change'));
    assert.equal(input.value,words.join(''));
    assert(r.byId('callout-reset').disabled);
    input.value=custom;input.dispatchEvent(new w.Event('input'));r.click('callout-save');
    assert.equal(onMap.textContent.trim(),custom);
    assert.deepEqual(geometry(onMap),before);
    assert([...r.engine.configureFloorSvg(floor).querySelectorAll('text')].some(n=>n.textContent.trim()===custom));
    r.click('callout-reset');
    assert.equal(input.value,words.join(''));
    assert.equal(find(pane),onMap);
    return {map,floor,original,editorValue:input.value,originalSpans:words,coordinatesPreserved:true};
  } finally { await r.close(); }
}

async function affectedLabels() {
  const cases={
    consulate:{'Manager Hallway':'经理办公室过道'},
    favela:{'Green Bathroom':'绿色浴室'},
    kafe:{'Bar Freezer':'酒吧冷冻室','Cocktail Balcony':'鸡尾酒廊露台'},
    labs:{'Assembly Delivery':'装配区送货区','Animus Delivery':'Animus房间送货区','Meeting Balcony':'会议室露台'},
    oregon:{'Kids Roof':'儿童宿舍屋顶'},
    skyscraper:{'Museum Balcony':'博物馆阳台'},
    stadiumbravo:{'Guitar Balcony':'名人堂阳台'},
    themepark:{'Dragon Balcony':'卧龙阳台'},
    tower:{'Restaurant Reception':'餐厅接待处','Main Reception':'主接待处','Elevator Hallway':'电梯过道'}
  };
  let checked=0;
  for (const [map, translations] of Object.entries(cases)) {
    const r=await fixture({storage:{'r6calls.mobile.v1':JSON.stringify({version:1,currentMap:map,views:{}})}});
    try {
      const records=r.engine.getMapCallouts();
      assert.equal(records.mapId,map);
      for(const [original,translation] of Object.entries(translations)){
        const row=records.labels.find(item=>item.name===original && item.group==='calls');
        assert(row,map+' '+original);
        assert.equal(row.translation,translation,map+' '+original);
        const inExport=r.engine.getState().availableFloors.some(floor=>{
          const svg=r.engine.configureFloorSvg(floor);
          return [...svg.querySelectorAll('text')].some(node=>node.textContent.trim()===translation);
        });
        assert(inExport,map+' '+original+' is absent from export');
        checked++;
      }
    } finally { await r.close(); }
  }
  return {maps:Object.keys(cases).length, uniqueLabels:checked};
}

(async()=>{
  const examples=[
    await verify('kafe',3,'Cocktail Balcony',['鸡尾酒廊','露台'],'自订鸡尾酒露台'),
    await verify('tower',1,'Main Reception',['主','接待处'],'自订接待处'),
    await verify('chalet',0,'Car Garage Entrance',['','车库','入口'],'自订车库入口')
  ];
  const inventory=await affectedLabels();
  fs.writeFileSync(path.join(__dirname,'mobile-multiline-callout-regression.json'),JSON.stringify({
    pass:true,cases:[...examples.map(x=>x.original+' matches in editor, live SVG and exported SVG after save and reset.'),
      'All previously split labels in the nine affected maps match the reported editor name and a floor export.'],examples,inventory
  },null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
