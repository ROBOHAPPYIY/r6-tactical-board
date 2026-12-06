/* Hardware-keyboard affordances: hidden until the host reports a keyboard,
 * then a compact strip plus a full shortcut sheet. JSDOM can dispatch the
 * events and observe the engine, but real key delivery and the Android
 * configuration change stay device checks. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const harness = require('./mobile-huawei-harness.cjs');
const cases = [];

async function main() {
  const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
  const r = await fixture();
  try {
    await r.settle();
    const hints = r.byId('keyboard-hints');
    assert.ok(hints, '快捷键条必须存在');
    assert.equal(hints.hidden, true, '没有键盘时不得显示');
    r.win.mobileApp.keyboardState(true);
    assert.equal(hints.hidden, true, '仅检测到键盘不得常驻显示');
    r.doc.dispatchEvent(new r.win.KeyboardEvent('keydown', { key: 'p', bubbles: true, cancelable: true }));
    assert.equal(hints.hidden, false, '按键后才短暂显示');
    r.win.mobileApp.keyboardState(false);
    assert.equal(hints.hidden, true, '键盘移除后立即隐藏');
    cases.push('快捷键条默认隐藏；仅检测到键盘不显示，按键后短暂出现；键盘移除立即隐藏');

    r.win.mobileApp.keyboardState(true);
    r.doc.dispatchEvent(new r.win.KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }));
    const sheet = r.byId('shortcut-dialog');
    assert.equal(sheet.hidden, false, '? 必须打开快捷键表');
    const rows = Array.from(sheet.querySelectorAll('.shortcut-list>div'));
    assert.deepEqual(rows.map(row => row.querySelector('dt').textContent.trim()), [
      'Ctrl + Z', 'Ctrl + Shift + Z 或 Ctrl + Y', 'P', '/ 或 Ctrl + F（⌘F）', 'E', 'V',
      '+ / −', 'F 或 0', '方向键', 'Ctrl + S', 'Esc', '?'
    ]);
    assert.match(rows[3].querySelector('dd').textContent, /查找地图报点.*上下键.*回车定位/);
    r.byId('shortcut-close').click();
    assert.equal(sheet.hidden, true, '关闭按钮必须生效');
    cases.push('按 ? 打开面板，原有 11 条快捷键与新增报点查找、方向键选择和回车定位指引均可见，关闭按钮生效');

    const before = r.engine.getState().x;
    r.doc.dispatchEvent(new r.win.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    await r.settle();
    assert.ok(Math.abs(r.engine.getState().x - before) > 0.5, '方向键必须平移地图');
    cases.push('方向键平移：ArrowLeft 后视图 x 从 ' + before.toFixed(1) + ' 变为 ' + r.engine.getState().x.toFixed(1));

    const java = fs.readFileSync(path.join(harness.web, '..', 'android', 'src', 'local', 'r6calls', 'maps', 'MainActivity.java'), 'utf8');
    assert.ok(java.indexOf('notifyKeyboard') >= 0 && java.indexOf('KEYBOARD_NOKEYS') >= 0, '原生必须按配置检测键盘');
    assert.ok(java.indexOf('keyboardState') >= 0, '原生必须把状态交给页面');
    const app = fs.readFileSync(path.join(harness.web, 'app.js'), 'utf8');
    assert.ok(app.indexOf('keyboardState: setKeyboardAvailable') >= 0, '页面必须暴露 keyboardState');
    cases.push('原生按 Configuration.keyboard 检测并通过 keyboardState 下发；页面暴露同名入口');
  } finally { await r.close(); }
  harness.report('mobile-keyboard-shortcuts.json', {
    cases: cases,
    scope: 'Shipped app + engine in JSDOM with synthetic KeyboardEvents. Proves visibility gating, the shortcut sheet and one navigation shortcut. Real magnetic/Bluetooth keyboard detection, key repeat and IME behaviour remain device checks.'
  });
}

main().catch(function (error) { console.error(error); process.exitCode = 1; });
