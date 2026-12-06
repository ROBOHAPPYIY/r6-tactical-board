'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');

(async () => {
  const r = await fixture();
  const { win, byId } = r, names = win.MobileMapCallouts, cases = [];
  const input = byId('callout-name'), select = byId('callout-select');
  const choose = name => {
    const index = [...select.options].findIndex(option => option.textContent.split(' · ')[0] === name);
    assert(index >= 0, name);
    select.selectedIndex = index;
    select.dispatchEvent(new win.Event('change'));
  };
  const type = text => {
    input.value = text;
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  };
  const offer = (digit, name) => names.offer({
    revision: digit.repeat(64), calls: { bank: { 'Main Stairs': name } }, spawns: {}
  });
  try {
    byId('callout-editor').open = true;
    await r.settle();
    choose('Main Stairs');
    const busy = win.MobileMapExport.isBusy;
    win.MobileMapExport.isBusy = () => true;
    offer('a', '自动楼梯甲');
    await win.MobileResourceUpdates.installPending(['map-callouts']);
    type('准备保存的楼梯');
    input.focus();
    input.setSelectionRange(2, 4);
    win.MobileMapExport.isBusy = busy;
    win.dispatchEvent(new win.Event('r6-map-export-idle'));
    assert.equal(names.resolve('bank', 'calls', 'Main Stairs'), '自动楼梯甲');
    assert.equal(input.value, '准备保存的楼梯');
    assert.equal(r.doc.activeElement, input);
    assert.deepEqual([input.selectionStart, input.selectionEnd], [2, 4]);
    assert.equal(names.hasCustom('bank', 'calls', 'Main Stairs'), false);
    r.click('callout-save');
    assert.equal(names.resolve('bank', 'calls', 'Main Stairs'), '准备保存的楼梯');
    cases.push('When a deferred download activates, the selected name, unsaved characters, focus and selection survive until the user explicitly saves.');

    type('临时文字');
    r.click('callout-reset');
    assert.equal(input.value, '自动楼梯甲');
    assert.equal(names.hasCustom('bank', 'calls', 'Main Stairs'), false);
    offer('b', '自动楼梯乙');
    await win.MobileResourceUpdates.installPending(['map-callouts']);
    assert.equal(input.value, '自动楼梯乙');
    assert.equal(byId('callout-reset').disabled, true);
    cases.push('Reset explicitly drops a draft and shows the newest automatic name. An untouched input then tracks the next vocabulary update.');

    input.dispatchEvent(new win.CompositionEvent('compositionstart', { bubbles: true }));
    offer('c', '自动楼梯丙');
    await win.MobileResourceUpdates.installPending(['map-callouts']);
    assert.equal(input.value, '自动楼梯乙');
    type('输入法新楼梯');
    input.dispatchEvent(new win.CompositionEvent('compositionend', { bubbles: true }));
    names.setCustom('bank', 'calls', 'Blue Stairs', '蓝梯新名');
    assert.equal(input.value, '输入法新楼梯');
    choose('Blue Stairs');
    assert.equal(input.value, '蓝梯新名');
    choose('Main Stairs');
    assert.equal(input.value, '自动楼梯丙');
    assert.equal(names.hasCustom('bank', 'calls', 'Main Stairs'), false);
    cases.push('A vocabulary refresh during IME composition leaves the input alone. Changing the selected room explicitly loads its saved name.');

    type('');
    names.setCustom('bank', 'calls', 'Blue Stairs', '另一蓝梯');
    assert.equal(input.value, '');
    assert.equal(byId('callout-save').disabled, true);
    assert.equal(names.resolve('bank', 'calls', 'Main Stairs'), '自动楼梯丙');
    cases.push('An intentionally empty unsaved field stays empty across refresh, with the saved translation and the Save button unchanged.');
    fs.writeFileSync(path.join(__dirname, 'mobile-callout-editor-draft-regression.json'), JSON.stringify({ pass: true, cases }, null, 2));
  } finally {
    await r.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
