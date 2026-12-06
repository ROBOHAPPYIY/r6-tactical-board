/* Z6 + Z8: the pen section inside the existing global-settings dialog.
 *
 * Two halves:
 *   1. the shipped service against a storage double — schema, defaults, per
 *      field fallback and the byte-identical default record;
 *   2. the real shipped index.html with the shipped createUI() — control
 *      presence, aria labels, immediate save, storage failure channel, tab
 *      order and the shared PEN_COPY terms on both the settings and help page.
 *
 * JSDOM only: no browser layout, no focus ring rendering, no real keyboard and
 * no device storage. Weak-light legibility and 44dp pen hit targets (Z6 device
 * steps) stay unverified here. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const harness = require('./mobile-huawei-harness.cjs');
const api = require(path.join(harness.web, 'global-settings.js'));
const cases = [];
const plain = value => JSON.parse(JSON.stringify(value));
const KEY = api.STORAGE_KEY;
const DEFAULT_RECORD = '{"version":1,"orientationMode":"auto","iconDefaultPixels":25}';
const STATE_KEYS = ['version', 'orientationMode', 'iconDefaultPixels', 'error', 'nativeOrientationSupported'];

/** Storage-only host, mirroring the double used by the existing settings suite. */
function fixture(options) {
  const given = options || {}, saved = {};
  const storage = {
    getItem: key => { if (given.readError) throw Error('blocked'); return saved[key] || null; },
    setItem: (key, value) => { if (given.writeError) throw Error('quota'); saved[key] = value; }
  };
  if (given.saved !== undefined) saved[KEY] = typeof given.saved === 'string' ? given.saved : JSON.stringify(given.saved);
  const host = { localStorage: storage };
  const service = api.createService({ host: host });
  return { host: host, saved: saved, storage: storage, service: service };
}

/** The real shipped page plus the shipped settings UI. */
function page(options) {
  const given = options || {};
  const dom = new JSDOM(fs.readFileSync(path.join(harness.web, 'index.html'), 'utf8'), {
    url: 'https://appassets.androidplatform.net/assets/index.html', pretendToBeVisual: true
  });
  const win = dom.window, doc = win.document, byId = id => doc.getElementById(id);
  if (given.saved !== undefined) win.localStorage.setItem(KEY, typeof given.saved === 'string' ? given.saved : JSON.stringify(given.saved));
  const service = api.createService({ host: win });
  const ui = api.createUI({ service: service, document: doc, beforeOpen: function () {}, onClose: function () {} });
  const fire = (id, type, value) => {
    const node = byId(id);
    if (value !== undefined) node.value = String(value);
    node.dispatchEvent(new win.Event(type, { bubbles: true }));
  };
  const key = (value, shift) => doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: value, shiftKey: !!shift, bubbles: true, cancelable: true }));
  const text = id => byId(id).textContent.replace(/\s/g, '');
  return { dom: dom, win: win, doc: doc, byId: byId, service: service, ui: ui, fire: fire, key: key, text: text,
    close: function () { ui.destroy(); win.close(); } };
}

async function main() {
  /* ------------------------------------------------- -------- 服务端 schema */
  {
    const f = fixture();
    assert.deepEqual(Object.keys(f.service.getState()).sort(), STATE_KEYS.slice().sort(), 'getState() 键集合必须冻结为 5 个');
    assert.deepEqual(plain(f.service.getPenSettings()), { antiTouch: 'standard', sideKey: 'temporary', doubleTap: false });
    assert.deepEqual(f.saved, {}, '默认状态下不得写入任何东西');
    assert.equal(f.service.setIconDefaultPixels(25), true);
    assert.equal(f.saved[KEY], DEFAULT_RECORD, '默认态写出的 JSON 必须与 1.17.0 逐字节相同');
    cases.push('getState() 键集合恒为 version/orientationMode/iconDefaultPixels/error/nativeOrientationSupported（5 个）、getPenSettings() 默认 {standard,temporary,false}，且默认态 stored() 写出的 JSON 与 1.17.0 逐字节相同（不含任何新键）');
  }
  {
    const f = fixture({ saved: { version: 1, orientationMode: 'portrait', iconDefaultPixels: 40 } });
    assert.equal(f.service.setPenAntiTouch('strict'), true);
    const record = JSON.parse(f.saved[KEY]);
    assert.deepEqual(record, { version: 1, orientationMode: 'portrait', iconDefaultPixels: 40, penAntiTouch: 'strict' });
    assert.equal(f.service.setPenSideKey('toggle'), true);
    assert.equal(f.service.setPenDoubleTap(true), true);
    const full = JSON.parse(f.saved[KEY]);
    assert.deepEqual(full, { version: 1, orientationMode: 'portrait', iconDefaultPixels: 40, penAntiTouch: 'strict', penSideKey: 'toggle', penDoubleTap: true });
    assert.equal(full.version, 1, 'schema version 必须保持 1');
    const reloaded = api.createService({ host: f.host });
    assert.deepEqual(plain(reloaded.getPenSettings()), { antiTouch: 'strict', sideKey: 'toggle', doubleTap: true }, '重建服务后三项必须保留');
    assert.equal(reloaded.getState().orientationMode, 'portrait');
    assert.equal(reloaded.getState().iconDefaultPixels, 40);
    cases.push('写入→重建服务：防误触/侧键/双击三项完整保留，version 恒为 1，方向与图标大小不受影响（新字段只在非默认值时出现）');
  }
  {
    const f = fixture();
    f.service.setPenAntiTouch('off');
    assert.equal(JSON.parse(f.saved[KEY]).penAntiTouch, 'off');
    f.service.setPenAntiTouch('standard');
    assert.equal(Object.prototype.hasOwnProperty.call(JSON.parse(f.saved[KEY]), 'penAntiTouch'), false, '回到默认值时必须删除该键');
    f.service.setPenSideKey('off');
    f.service.setPenSideKey('temporary');
    f.service.setPenDoubleTap(true);
    assert.equal(JSON.parse(f.saved[KEY]).penDoubleTap, true);
    f.service.setPenDoubleTap(false);
    assert.equal(f.saved[KEY], DEFAULT_RECORD, '全部回到默认后必须与 1.17.0 的记录逐字节相同');
    cases.push('任一字段回到默认值时会从记录里移除该键；三项全部为默认时序列化结果重新等于 1.17.0 的逐字节记录');
  }
  {
    const bad = fixture({ saved: { version: 1, orientationMode: 'portrait', iconDefaultPixels: 40, penAntiTouch: 'abc', penSideKey: 99, penDoubleTap: 'yes' } });
    assert.deepEqual(plain(bad.service.getPenSettings()), { antiTouch: 'standard', sideKey: 'temporary', doubleTap: false }, '非法笔字段各自回落默认');
    assert.equal(bad.service.getState().orientationMode, 'portrait', '损坏的笔字段不得连带重置方向');
    assert.equal(bad.service.getState().iconDefaultPixels, 40, '损坏的笔字段不得连带重置图标大小');
    assert.equal(bad.service.getState().error, '', '读取到非法可选字段不应报错');
    const partial = fixture({ saved: { version: 1, orientationMode: 'landscape', iconDefaultPixels: 30, penAntiTouch: 'strict' } });
    assert.deepEqual(plain(partial.service.getPenSettings()), { antiTouch: 'strict', sideKey: 'temporary', doubleTap: false });
    const oldVersion = fixture({ saved: { version: 2, orientationMode: 'portrait', iconDefaultPixels: 40, penAntiTouch: 'strict' } });
    assert.equal(oldVersion.service.getPenSettings().antiTouch, 'standard', 'version 不为 1 时整条记录不被采信');
    cases.push('非法值各自独立回落：penAntiTouch="abc"/penSideKey=99/penDoubleTap="yes" 三项都回到默认，而 orientationMode 与 iconDefaultPixels 原样保留（不连带重置）；缺字段取默认；version≠1 时整条记录不采信');
  }
  {
    const f = fixture({ saved: { version: 1, orientationMode: 'portrait', iconDefaultPixels: 40 } });
    for (const value of ['', null, 'abc', 'STANDARD', 0, true]) assert.equal(f.service.setPenAntiTouch(value), false, String(value));
    for (const value of ['', null, 'temporary ', 't', 1]) assert.equal(f.service.setPenSideKey(value), false, String(value));
    for (const value of ['on', 1, 0, null, undefined]) assert.equal(f.service.setPenDoubleTap(value), false, String(value));
    assert.deepEqual(plain(f.service.getPenSettings()), { antiTouch: 'standard', sideKey: 'temporary', doubleTap: false }, '被拒绝的值不得改变偏好');
    assert.equal(f.service.getState().orientationMode, 'portrait');
    assert.equal(f.service.getState().iconDefaultPixels, 40);
    assert.match(f.service.getState().error, /手写笔/);
    cases.push('非法入参全部被拒绝（返回 false 且保留原值、不写入、不重置方向/图标），错误信息走既有 error 通道而不是抛错');
  }
  {
    const f = fixture({ writeError: true });
    assert.equal(f.service.setPenAntiTouch('strict'), false);
    assert.equal(f.service.getPenSettings().antiTouch, 'standard');
    assert.match(f.service.getState().error, /保存失败/);
    f.storage.setItem = () => {};
    cases.push('存储写入失败时 setter 返回 false、偏好不被伪造成已保存，并复用既有 error 文案（/保存失败/）');
  }

  /* ---------------------------------------------------------------- 真实页面 */
  {
    const p = page();
    try {
      const ids = ['settings-pen-mode', 'settings-pen-anti-touch', 'settings-pen-double-tap'];
      for (const id of ids) {
        const node = p.byId(id);
        assert.ok(node, id + ' 必须存在');
        assert.equal(node.tagName, 'SELECT');
        assert.ok(node.getAttribute('aria-label'), id + ' 必须有 aria-label');
        assert.ok(node.getAttribute('aria-label').indexOf(api.PEN_COPY.sectionTitle) >= 0, id + ' 的 aria-label 必须使用统一术语');
        assert.ok(node.closest('#global-settings-dialog'), id + ' 必须在全局设置弹窗内');
        assert.ok(node.closest('.settings-pen'));
      }
      assert.deepEqual(Array.from(p.byId('settings-pen-anti-touch').options).map(option => option.value), ['standard', 'strict', 'off']);
      assert.deepEqual(Array.from(p.byId('settings-pen-anti-touch').options).map(option => option.textContent), api.PEN_COPY.antiTouchOptions.map(option => option.label));
      assert.deepEqual(Array.from(p.byId('settings-pen-mode').options).map(option => option.textContent), api.PEN_COPY.penModeOptions.map(option => option.label));
      assert.deepEqual(Array.from(p.byId('settings-pen-double-tap').options).map(option => option.textContent), api.PEN_COPY.doubleTapOptions.map(option => option.label));
      assert.equal(p.byId('settings-pen-mode').value, 'auto');
      assert.equal(p.byId('settings-pen-anti-touch').value, 'standard');
      assert.equal(p.byId('settings-pen-double-tap').value, 'off');
      assert.equal(p.win.document.querySelectorAll('#global-settings-dialog .settings-pen').length, 1, '只新增一个手写笔区块');
      cases.push('真实 index.html：三个控件都在 #global-settings-dialog 的同一个 .settings-pen 区块内、可聚焦、aria-label 非空且使用统一术语；选项文本与 PEN_COPY 完全一致；默认值分别为 auto / standard / off（侧键入口已按真机反馈移除）');
    } finally { p.close(); }
  }
  {
    const p = page();
    try {
      assert.equal(p.ui.open(), true);
      const dialog = p.byId('global-settings-dialog');
      const controls = Array.from(dialog.querySelectorAll('button,input,select,textarea,summary,[tabindex]'));
      const indexOf = id => controls.indexOf(p.byId(id));
      assert.ok(indexOf('settings-icon-size-number') < indexOf('settings-pen-mode'), '手写笔控件必须在“图标默认大小”之后');
      assert.ok(indexOf('settings-pen-double-tap') < indexOf('update-open'), '手写笔控件必须在“资料更新”之前');
      p.byId('settings-icon-size-number').focus();
      p.key('Tab');
      assert.equal(p.doc.activeElement, p.byId('settings-pen-mode'), 'Tab 顺序：图标默认大小 → 笔模式');
      p.key('Tab');
      assert.equal(p.doc.activeElement, p.byId('settings-pen-anti-touch'), 'Tab 顺序：笔模式 → 防误触');
      p.key('Tab');
      assert.equal(p.doc.activeElement, p.byId('settings-pen-double-tap'), 'Tab 顺序：防误触 → 笔尖双击');
      p.key('Tab');
      assert.equal(p.doc.activeElement, p.byId('update-open'), 'Tab 顺序：手写笔双击 → 资料更新，跳过已折叠诊断');
      p.key('Tab', true);
      assert.equal(p.doc.activeElement, p.byId('settings-pen-double-tap'), 'Shift+Tab 反向回到笔尖双击');
      p.key('Tab');
      p.key('Tab');
      assert.equal(p.doc.activeElement, p.byId('software-check'), 'Tab 顺序：资料更新 → 软件更新');
      p.key('Tab');
      assert.equal(p.doc.activeElement, p.byId('help-open'), 'Tab 顺序：软件更新 → 操作说明');
      p.key('Tab');
      assert.equal(p.doc.activeElement, p.byId('backup-entry'), 'Tab 顺序：操作说明 → 战术备份');
      p.key('Tab');
      assert.equal(p.doc.activeElement, p.byId('icon-label-editor').querySelector('summary'), '战术备份后可进入图标中文名');
      p.key('Tab');
      assert.equal(p.doc.activeElement, p.byId('map-center-advanced').querySelector('summary'));
      p.key('Tab');
      const diagnostics = p.byId('diagnostics-advanced'), summary = diagnostics.querySelector('summary');
      assert.equal(diagnostics.open, false); assert.equal(p.doc.activeElement, summary);
      diagnostics.open = true; p.key('Tab');
      assert.equal(p.doc.activeElement, p.byId('pen-test-open'), '展开诊断后 summary → 唯一诊断入口');
      p.key('Tab', true);
      assert.equal(p.doc.activeElement, summary, 'Shift+Tab 从诊断入口反向回到展开按钮');
      cases.push('键盘顺序：图标大小→三项手写笔→资料更新/帮助/备份→高级设置summary→默认折叠诊断summary；展开才Tab进入唯一诊断入口，反向一致且焦点陷阱保留');
    } finally { p.close(); }
  }
  {
    const p = page();
    try {
      p.ui.open();
      p.fire('settings-pen-anti-touch', 'change', 'strict');
      let record = JSON.parse(p.win.localStorage.getItem(KEY));
      assert.deepEqual(record, { version: 1, orientationMode: 'auto', iconDefaultPixels: 25, penAntiTouch: 'strict' });
      assert.equal(record.version, 1);
      assert.equal(p.service.getPenSettings().antiTouch, 'strict');
      p.fire('settings-pen-mode', 'change', 'off');
      p.fire('settings-pen-double-tap', 'change', 'on');
      record = JSON.parse(p.win.localStorage.getItem(KEY));
      assert.equal(record.orientationMode, 'auto', '改手写笔设置不得改变方向');
      assert.equal(record.iconDefaultPixels, 25, '改手写笔设置不得改变图标大小');
      assert.deepEqual(p.service.getPenSettings(), { antiTouch: 'strict', sideKey: 'temporary', doubleTap: true });
      assert.equal(p.service.getPenMode(), 'off');
      assert.equal(p.win.localStorage.length, 1, '不得新增任何 localStorage 键');
      assert.equal(p.win.localStorage.key(0), KEY, '键名恒为 r6calls.mobile.settings.v1');
      cases.push('改任一项立即写入同一个键 r6calls.mobile.settings.v1（version 仍为 1），方向/图标字段不变，且 localStorage 键数量始终为 1（无新增键）');
    } finally { p.close(); }
  }
  {
    const p = page({ saved: { version: 1, orientationMode: 'landscape', iconDefaultPixels: 42, penAntiTouch: 'off', penMode: 'on', penDoubleTap: true } });
    try {
      p.ui.open();
      assert.equal(p.byId('settings-pen-anti-touch').value, 'off');
      assert.equal(p.byId('settings-pen-mode').value, 'on');
      assert.equal(p.byId('settings-pen-double-tap').value, 'on');
      assert.equal(p.byId('settings-orientation').value, 'landscape');
      assert.equal(p.byId('settings-icon-size-number').value, '42');
      cases.push('重载页面（同一份存储）后：三项回到用户选择，方向与图标大小同时保留（打开面板即渲染出真实生效值）');
    } finally { p.close(); }
  }
  {
    const p = page();
    try {
      p.ui.open();
      const original = p.win.Storage.prototype.setItem;
      p.win.Storage.prototype.setItem = function (key, value) { if (key === KEY) throw Error('simulated quota'); return original.call(this, key, value); };
      p.fire('settings-pen-anti-touch', 'change', 'strict');
      p.win.Storage.prototype.setItem = original;
      assert.equal(p.service.getPenSettings().antiTouch, 'standard', '写失败必须回退到实际生效值');
      assert.equal(p.byId('settings-pen-anti-touch').value, 'standard', '界面必须回退到实际生效值');
      assert.match(p.text('settings-status'), /保存失败/, '失败必须走既有 #settings-status 通道');
      assert.ok(p.byId('settings-status').classList.contains('has-error'));
      assert.equal(p.doc.querySelectorAll('[role="alert"]').length, 0, '不得新增 alert 节点');
      assert.equal(p.doc.querySelectorAll('.updates-backdrop:not([hidden])').length, 1, '不得弹新浮层');
      assert.equal(p.win.localStorage.getItem(KEY), null, '失败时不得写入半条记录');
      cases.push('存储写入失败：界面回退到实际生效值、走既有 #settings-status（/保存失败/、has-error），不新增 role=alert 节点也不弹新浮层，且不写入半条记录');
    } finally { p.close(); }
  }
  {
    const p = page();
    try {
      p.ui.open();
      const section = p.doc.querySelector('.settings-pen');
      const shown = section.textContent.replace(/\s/g, '');
      assert.ok(shown.indexOf(api.PEN_COPY.sectionTitle) >= 0, '区块标题');
      assert.ok(shown.indexOf(api.PEN_COPY.antiTouchLabel) >= 0);
      assert.ok(shown.indexOf(api.PEN_COPY.penModeLabel) >= 0);
      assert.ok(shown.indexOf(api.PEN_COPY.doubleTapLabel) >= 0);
      const advanced = p.byId('diagnostics-advanced');
      const note = p.doc.querySelector('[data-pen-copy="sectionNote"]');
      assert.equal(advanced.open, false);
      assert(advanced.contains(note));
      assert(!section.contains(note));
      assert.equal(note.textContent, api.PEN_COPY.sectionNote);
      advanced.querySelector('summary').click();
      assert.equal(advanced.open, true);
      const help = p.text('help-pen-note');
      assert.ok(help.indexOf(api.PEN_COPY.sectionTitle) >= 0, '帮助页必须使用同一术语“手写笔”');
      for (const term of ['防误触', '笔']) assert.ok(help.indexOf(term) >= 0, term);
      assert.equal(help, api.PEN_COPY.helpText.replace(/\s/g, ''), '帮助页文案必须由 PEN_COPY 单一常量渲染');
      assert.ok(api.PEN_COPY.sectionNote.indexOf('阈值未经真机标定') >= 0, '必须写明阈值未经真机标定');
      assert.ok(api.PEN_COPY.sectionNote.indexOf('可能忽略正常手指操作') >= 0, '严格档必须写明可能忽略正常手指');
      assert.ok(api.PEN_COPY.sectionNote.indexOf('若与系统手势冲突，请关闭笔尖双击') >= 0, '冲突时应能关闭笔尖双击，不能宣称普遍无法接收系统手势');
      assert.ok(api.PEN_COPY.sectionNote.indexOf('握笔悬停时单指拖不动地图是正常的') >= 0, '标准档必须写明悬停期单指拖不动');
      const copy = JSON.stringify(api.PEN_COPY);
      for (const banned of ['流畅', '丝滑', '肉眼', '顺滑']) assert.equal(copy.indexOf(banned), -1, banned + ' 属主观断言词');
      cases.push('设置页与帮助页文案同源于 PEN_COPY：术语一致，折叠的诊断区说明阈值、悬停、防误触与手势冲突；不作主观性能承诺');
    } finally { p.close(); }
  }
  {
    const p = page();
    try {
      const penNote = p.byId('help-pen-note');
      const content = p.doc.querySelector('.help-content'), basics = content.querySelector('.help-basics');
      assert.ok(penNote, '#help-pen-note 必须存在');
      assert.equal(penNote.previousElementSibling, basics, '手写笔说明必须是 .help-basics 之后的同级 <p>');
      assert.equal(basics.querySelectorAll('dl>div').length, 10, '含报点搜索在内的十项常用操作独立于手写笔说明');
      assert.equal(content.querySelectorAll('details').length, 4, '折叠条目不得变化');
      assert.equal(penNote.closest('dl'), null, '不得写入 dl');
      assert.equal(penNote.tagName, 'P');
      const baselineFile = [
        path.join(__dirname, 'v16-help-baseline', 'index.html'),
        path.join(__dirname, '..', 'fixtures', 'work', 'v16-help-baseline', 'index.html')
      ].filter(file => fs.existsSync(file))[0];
      assert.ok(baselineFile, '缺少 v16 帮助页基线夹具');
      const dom = new JSDOM(fs.readFileSync(baselineFile, 'utf8'));
      try {
        const strip = value => value.replace(/\s/g, '').length;
        const previous = strip(dom.window.document.querySelector('.help-content').textContent);
        assert.ok(strip(content.textContent) < previous, '帮助正文必须仍短于 v16 基线');
        assert.ok(strip(basics.textContent) < previous * .4, '常用操作必须仍少于 v16 基线的 40%');
      } finally { dom.window.close(); }
    } finally { p.close(); }
  }
  {
    const p = page({ saved: { version: 1, orientationMode: 'auto', iconDefaultPixels: 25, penAntiTouch: 'strict' } });
    try {
      p.ui.open();
      assert.equal(p.doc.activeElement, p.byId('global-settings-close'));
      p.key('Escape');
      assert.equal(p.ui.isOpen(), false, 'Escape 仍然只关闭设置弹窗');
      assert.equal(p.byId('global-settings-dialog').hidden, true);
      assert.equal(p.ui.handleBack(), false);
      assert.equal(p.win.localStorage.getItem(KEY), JSON.stringify({ version: 1, orientationMode: 'auto', iconDefaultPixels: 25, penAntiTouch: 'strict' }), '只读打开不得改写记录');
      cases.push('只读打开手写笔设置后 Escape 关闭弹窗，handleBack 在已关闭时返回 false，且记录未被改写（打开面板不会顺手写盘）');
    } finally { p.close(); }
  }

  /* ------------------------------------------------ 端到端：设置 → 引擎下发 */
  {
    const { fixture: appFixture } = require('./mobile-v18-layout-integration-regression.cjs');
    const r = await appFixture();
    try {
      await r.settle();
      assert.deepEqual(plain(r.engine.getPenPolicy()), { antiTouch: 'standard', sideKey: 'temporary', doubleTap: false }, '启动即下发默认策略');
      r.click('global-settings-open'); await r.settle();
      const antiTouch = r.byId('settings-pen-anti-touch'), doubleTap = r.byId('settings-pen-double-tap'), penMode = r.byId('settings-pen-mode');
      antiTouch.value = 'strict'; antiTouch.dispatchEvent(new r.win.Event('change', { bubbles: true }));
      doubleTap.value = 'on'; doubleTap.dispatchEvent(new r.win.Event('change', { bubbles: true }));
      penMode.value = 'off'; penMode.dispatchEvent(new r.win.Event('change', { bubbles: true }));
      await r.settle();
      assert.deepEqual(plain(r.engine.getPenPolicy()), { antiTouch: 'strict', sideKey: 'temporary', doubleTap: true }, '改面板必须真实下发到引擎');
      assert.equal(r.engine.getPenMode(), 'off', '笔模式必须下发到引擎');
      const record = JSON.parse(r.win.localStorage.getItem(KEY));
      assert.deepEqual(record, { version: 1, orientationMode: 'auto', iconDefaultPixels: 25, penAntiTouch: 'strict', penDoubleTap: true, penMode: 'off' });
      assert.deepEqual(plain(r.engine._gesture.stats().policy), { antiTouch: 'strict', sideKey: 'temporary', doubleTap: true }, '引擎每帧向 gestures 取的策略必须是新值');
      assert.deepEqual(r.errors, []);
      // The record panel must open with real content, not an empty sheet.
      r.byId('diagnostics-advanced').open = true; r.byId('pen-test-open').click(); await r.settle();
      const dialog = r.byId('pen-test-dialog');
      assert.equal(dialog.hidden, false, '笔测试面板必须打开');
      assert.ok(r.byId('pen-test-summary').textContent.length > 5, '面板摘要不得为空');
      assert.ok(r.byId('pen-test-log').textContent.length > 0, '面板日志不得为空');
      assert.equal(r.byId('pen-test-record').getAttribute('aria-pressed'), 'false', '打开诊断不自动开始记录');
      r.byId('pen-test-close').click(); await r.settle();
      assert.equal(dialog.hidden, true, '关闭后必须隐藏');
      // One shared button toggles pen / finger mode and flips its own state.
      const toggle = r.byId('pen-mode-toggle');
      assert.ok(toggle, '画笔工具栏必须有笔/手指模式切换按钮');
      assert.equal(toggle.closest('#drawing-tools-scroll'), r.byId('drawing-tools-scroll'));
      r.byId('global-settings-close').click(); r.byId('drawing-button').click(); await r.settle();
      const modeBefore = r.engine.getPenMode();
      toggle.click(); await r.settle();
      assert.equal(r.engine.getPenMode(), modeBefore === 'on' ? 'off' : 'on', '按钮必须切换引擎模式');
      assert.equal(toggle.getAttribute('aria-pressed'), r.engine.isPenModeActive() ? 'true' : 'false', '图标状态必须跟随当前模式');
      cases.push('端到端：启动即下发默认策略；设置同时下发策略与笔模式；展开诊断可打开摘要与日志且默认不记录、关闭即隐藏；画笔工具栏原按钮切换笔/手模式且 aria-pressed 跟随');
    } finally { await r.close(); }
  }

  /* The diagnostic entry is opt-in under a closed advanced disclosure. */
  {
    const p = page();
    try {
      const entry = p.byId('pen-test-open'), dialog = p.byId('pen-test-dialog');
      assert.ok(entry && dialog, '笔测试入口与对话框必须存在');
      const advanced = p.byId('diagnostics-advanced');
      assert.ok(advanced && advanced.contains(entry), '入口必须归入诊断与测试折叠区');
      assert.equal(advanced.open, false, '诊断区默认折叠');
      assert.equal(p.doc.querySelectorAll('#pen-test-open').length, 1, '诊断只保留一个入口');
      assert.equal(p.byId('pen-test-open-link'), null, '重复诊断入口已移除');
      assert.equal(dialog.hidden, true, '对话框默认关闭');
      assert.equal(entry.getAttribute('aria-haspopup'), 'dialog');
      assert.equal(entry.getAttribute('aria-controls'), 'pen-test-dialog');
      assert.ok(p.byId('pen-test-copy').textContent.indexOf('复制') >= 0, '复制按钮文案');
      assert.ok(p.byId('pen-test-log').getAttribute('aria-label'), '日志必须有可读标签');
      cases.push('诊断入口唯一并位于默认折叠的高级区，带 aria-haspopup/controls；对话框默认关闭且复制按钮与日志标签齐备');
    } finally { p.close(); }
  }

  harness.report('mobile-pen-settings.json', {
    cases: cases,
    scope: 'Shipped global-settings.js service and UI against the real shipped index.html in JSDOM, with a storage double and a simulated quota failure. Proves the optional-field schema (version stays 1, default record byte-identical), per-field fallback, immediate save, tab order, failure channel and shared PEN_COPY terms on settings and help. No browser layout, no real keyboard, no device storage; weak-light legibility and 44dp pen targets stay device steps.'
  });
}

main().catch(function (error) { console.error(error); process.exitCode = 1; });
