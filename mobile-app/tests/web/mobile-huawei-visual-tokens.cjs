/* C1 (+C2/C3/C4 by-products): visual token layer and dark-theme contrast.
 *
 * Everything here is static analysis of the shipped stylesheets plus WCAG
 * contrast maths, so it is fully automatable. Geometry is guarded from both
 * sides: tokens may never appear in a size/spacing declaration, and the frozen
 * literals that other suites assert must still be present. */
'use strict';
const assert = require('node:assert/strict');
const harness = require('./mobile-huawei-harness.cjs');
const cases = [];

/* Declaration scan of a stylesheet, including nested @media/@supports bodies.
   Written by hand so custom properties and var() chains are never normalised. */
function declarations(css) {
  const text = String(css).replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let index = 0, header = '';
  while (index < text.length) {
    const ch = text[index];
    if (ch === '{') {
      const selector = header.trim();
      header = '';
      let depth = 1, cursor = index + 1, body = '';
      while (cursor < text.length && depth > 0) {
        const current = text[cursor];
        if (current === '{') depth++;
        else if (current === '}') { depth--; if (!depth) break; }
        body += current;
        cursor++;
      }
      if (/^@(media|supports)/i.test(selector)) out.push(...declarations(body));
      else if (selector.charAt(0) !== '@') {
        for (const raw of body.split(';')) {
          const colon = raw.indexOf(':');
          if (colon < 0) continue;
          const property = raw.slice(0, colon).trim().toLowerCase(), value = raw.slice(colon + 1).trim();
          if (property) out.push({ selector: selector, property: property, value: value });
        }
      }
      index = cursor + 1;
    } else { header += ch; index++; }
  }
  return out;
}

const FORBIDDEN = ['width', 'min-width', 'max-width', 'height', 'min-height', 'max-height',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'padding-inline', 'padding-block',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'gap', 'row-gap', 'column-gap', 'top', 'left', 'right', 'bottom', 'inset',
  'font-size', 'line-height', 'flex-basis'];

function forbidden(property) {
  return FORBIDDEN.includes(property) || /^grid-template/.test(property) || /^grid-(row|column)/.test(property);
}

/* The shipped tokens use leading px lengths (unitless zero is valid CSS).
   Parse numbers before dropping units; Number('14px') is NaN. Split only
   top-level commas, so rgba() and multiple shadows cannot hide a large blur.
   Unsupported token syntax fails explicitly instead of falling back to zero. */
function shadowBlurs(value) {
  const shadows = []; let depth = 0, start = 0;
  for (let i = 0; i <= value.length; i++) {
    if (value[i] === '(') depth++;
    else if (value[i] === ')') depth--;
    if (i === value.length || value[i] === ',' && depth === 0) { shadows.push(value.slice(start, i).trim()); start = i + 1; }
    assert.ok(depth >= 0, '阴影括号不匹配：' + value);
  }
  assert.equal(depth, 0, '阴影括号不匹配：' + value);
  return shadows.map(function (shadow) {
    let rest = shadow.replace(/^inset\s+/, ''), lengths = [], match;
    while ((match = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(px)?(?=\s|$)/.exec(rest))) {
      const number = Number(match[1]);
      assert.ok(Number.isFinite(number) && (match[2] || number === 0), '阴影仅支持 px 长度或无单位零：' + shadow);
      lengths.push(number); rest = rest.slice(match[0].length).trim();
    }
    assert.ok(lengths.length >= 2 && lengths.length <= 4, '阴影需要 2–4 个前置长度：' + shadow);
    assert.match(rest, /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([^)]*\)|transparent|currentcolor)(?:\s+inset)?$/i, '阴影颜色或格式不受支持：' + shadow);
    const blur = lengths.length >= 3 ? lengths[2] : 0;
    assert.ok(blur >= 0, '阴影模糊半径不得为负：' + shadow);
    return blur;
  });
}
function assertShadowBudget(value, name) {
  for (const blur of shadowBlurs(value)) assert.ok(blur <= 24, '阴影 ' + name + ' 模糊半径 ' + blur + 'px 超过 24px 上限');
}

async function main() {
  const sheets = harness.stylesheetNames();
  assert.ok(sheets.length >= 5, 'index.html 应引用多份样式表，实际 ' + sheets.length);
  const all = sheets.map(function (name) { return { name: name, css: harness.stylesheet(name) }; });

  /* 1: token whitelist — no visual token may carry a geometric value. */
  {
    const violations = [];
    let total = 0;
    for (const sheet of all) {
      for (const declaration of declarations(sheet.css)) {
        if (!declaration.value.includes('var(--v-')) continue;
        total++;
        if (forbidden(declaration.property)) violations.push(sheet.name + ':' + declaration.selector + ':' + declaration.property + ':' + declaration.value);
      }
    }
    assert.deepEqual(violations, [], '几何属性不得引用视觉令牌：\n' + violations.join('\n'));
    assert.ok(total >= 10, '令牌至少应被实际使用 10 处，实际 ' + total);
    cases.push('令牌白名单：' + sheets.length + ' 份样式表共 ' + total + ' 处 var(--v-*) 引用，全部落在颜色／圆角／阴影／描边／字重／过渡；width/height/padding/margin/gap/inset/font-size/line-height/grid-template* 中零引用');
  }

  /* 2: contrast matrix. */
  {
    const tokens = Object.assign({}, harness.readTokens(all.find(function (sheet) { return sheet.name === 'mobile.css'; }).css));
    const pairs = [
      { foreground: '--v-ink-1', background: '--v-panel-1', minimum: 4.5, label: '正文 / 地图底' },
      { foreground: '--v-ink-1', background: '--v-panel-2', minimum: 4.5, label: '正文 / 面板' },
      { foreground: '--v-ink-2', background: '--v-panel-3', minimum: 4.5, label: '次要文字 / 浮层' },
      { foreground: '--v-ink-3', background: '--v-panel-3', minimum: 3, label: '禁用文字 / 浮层' },
      { foreground: '--v-accent', background: '--v-panel-2', minimum: 3, label: '强调图标 / 面板' },
      { foreground: '--v-accent-ink', background: '--v-accent', minimum: 4.5, label: 'accent 底上文字' },
      { foreground: '--v-accent-edge', background: '--v-panel-2', minimum: 3, label: '焦点／图形边界 / 面板' }
    ];
    const measured = [];
    for (const pair of pairs) {
      const foreground = harness.resolveToken(tokens, pair.foreground), background = harness.resolveToken(tokens, pair.background);
      const ratio = harness.contrast(foreground, background);
      measured.push({ pair: pair.foreground + ' / ' + pair.background, label: pair.label, foreground: foreground, background: background, ratio: Number(ratio.toFixed(2)), minimum: pair.minimum });
      assert.ok(ratio >= pair.minimum, pair.label + '：' + foreground + ' on ' + background + ' = ' + ratio.toFixed(2) + ':1，低于 ' + pair.minimum + ':1');
    }
    /* --v-accent must stay the brand value: only derivatives may be added. */
    assert.equal(harness.resolveToken(tokens, '--v-accent'), harness.resolveToken(tokens, '--accent'));
    assert.equal(harness.resolveToken(tokens, '--accent'), '#d45d68');
    cases.push('暗色对比度矩阵 7 组全部达标（正文 ≥4.5:1、大字／图标／禁用 ≥3:1）：' + measured.map(function (row) { return row.pair + '=' + row.ratio + ':1'; }).join('，') + '；--accent 主值未改动');
    global.__MEASURED_CONTRAST__ = measured;
  }

  /* 3: motion restraint. */
  {
    for (const sheet of all) assert.equal(/transition\s*:\s*all/i.test(sheet.css), false, sheet.name + ' 不得出现 transition: all');
    const allowed = ['color', 'background-color', 'border-color', 'box-shadow', 'opacity', 'filter'];
    const tokenTransitions = [];
    for (const sheet of all) {
      for (const declaration of declarations(sheet.css)) {
        if (declaration.property !== 'transition' && declaration.property !== 'transition-property') continue;
        if (!declaration.value.includes('var(--v-motion')) continue;
        tokenTransitions.push(sheet.name + ' ' + declaration.selector + ': ' + declaration.value);
        const properties = declaration.value.split(',').map(function (part) { return part.trim().split(/\s+/)[0]; });
        for (const property of properties) assert.ok(allowed.includes(property), '令牌化过渡只能作用于颜色／透明度／阴影，实际 ' + property + '（' + sheet.name + ' ' + declaration.selector + '）');
      }
    }
    assert.ok(tokenTransitions.length >= 1, '至少应存在一条使用 --v-motion 令牌的过渡');
    const mobile = all.find(function (sheet) { return sheet.name === 'mobile.css'; }).css;
    assert.match(mobile, /@media\(prefers-reduced-motion:reduce\)\{[\s\S]*?transition:none!important/, 'reduced-motion 分支必须覆盖全部过渡');
    /* The pre-existing loading spinner (turn .85s linear infinite) and the startup
       track are untouched; only the looping edit-focus pulse must stay removed. */
    assert.equal(/animation:[^;}]*r6-edit-focus[^;}]*infinite/.test(mobile), false, '编辑高亮不得回归循环脉冲（现为一次性 260ms）');
    cases.push('动效克制：全量 CSS 无 transition: all；' + tokenTransitions.length + ' 条令牌化过渡的属性名都在 {color,background-color,border-color,box-shadow,opacity,filter} 内；prefers-reduced-motion 的 * { transition:none!important } 覆盖全部过渡');
  }

  /* 4: shadow budget (shadows compete with the A1 frame budget). */
  {
    const tokens = harness.readTokens(all.find(function (sheet) { return sheet.name === 'mobile.css'; }).css);
    const shadows = Object.keys(tokens).filter(function (name) { return /^--v-shadow/.test(name); });
    assert.ok(shadows.length >= 3, '至少应有三级阴影令牌');
    for (const name of shadows) assertShadowBudget(tokens[name], name);
    assert.deepEqual(shadowBlurs('0 -5px 18px #0004'), [18], '无单位零及负偏移必须仍按第三长度取模糊半径');
    assert.doesNotThrow(function () { assertShadowBudget('0 -5px 24px #0004', 'boundary'); });
    for (const excessive of ['0 5px 99px #0004', '1px 2px 99px #0004', '0 1px 4px rgba(0,0,0,.4), 0 5px 99px #0004']) {
      assert.throws(function () { assertShadowBudget(excessive, 'counterexample'); }, /99px 超过 24px/, '超限反例必须失败，不能被零回退或 NaN 放过');
    }
    assert.throws(function () { assertShadowBudget('0 5px calc(99px) #0004', 'unsupported'); }, /不受支持/, '不支持的长度表达式不能默认为零');
    let uses = 0;
    for (const sheet of all) uses += (sheet.css.match(/var\(--v-shadow-/g) || []).length;
    assert.ok(uses <= 12, '阴影令牌使用点 ' + uses + ' 超过 12 处上限');
    cases.push('阴影预算：' + shadows.length + ' 条 --v-shadow 令牌真实第三长度 ≤24px，零偏移／负偏移与 24px 边界通过，三个 99px 超限反例和不支持表达式均被拒绝；全量样式表中阴影令牌使用 ' + uses + ' 处（≤12）');
  }

  /* 5: frozen geometry must still be literal. */
  {
    const dock = all.find(function (sheet) { return sheet.name === 'annotation-dock.css'; }).css;
    const mobile = all.find(function (sheet) { return sheet.name === 'mobile.css'; }).css;
    assert.match(mobile, /\.map-stage\{\s*position:absolute;\s*inset:0;/);
    assert.match(dock, /grid-template-columns:minmax\(0,1fr\) auto auto/);
    assert.match(dock, /\.top-actions,\.system-actions,\.zoom-controls\)\{\s*display:flex/);
    assert.match(dock, /\.topbar::after\{display:none\}/);
    assert.match(dock, /--annotation-dock-height:112px/);
    assert.match(dock, /--annotation-dock-height:170px/);
    assert.match(dock, /--annotation-dock-height:46px/);
    assert.match(mobile, /filter:brightness\(1\.12\)/, '编辑高亮的 brightness(1.12) 必须保持原字面值');
    const engine = harness.source('map-engine.js');
    assert.match(engine, /width:10px;height:10px/, '红点尺寸必须仍为 10px');
    assert.match(engine, /border:2px solid white/, '红点描边必须仍为 2px');
    assert.match(engine, /width:44px;height:44px/, '图标命中区必须仍为 44px');
    /* The token layer must not introduce a second stylesheet. */
    assert.deepEqual(sheets, ['mobile.css', 'portrait.css', 'global-settings.css', 'map-center-ui.css', 'brand.css', 'usability-ui.css', 'map-library.css', 'task-guide.css', 'product-clarity.css', 'annotation-dock.css'], '样式表数量与顺序不得改变');
    cases.push('悬浮布局守门：地图 inset:0、顶栏标题与两组工具胶囊、112/170/46px 面板高度、红点 10px 与 2px 描边、44px 命中区、filter:brightness(1.12) 均保持原字面值；样式表仍是原 10 份且顺序不变（未新建 css 文件）');
  }

  {
    const css = harness.stylesheet('portrait.css');
    const tokens = Object.assign(harness.readTokens(harness.stylesheet('mobile.css')), harness.readTokens(css.replace('#app.portrait-ui{', ':root{')));
    const token = name => harness.resolveToken(tokens, '--portrait-' + name);
    const smoke = token('surface').match(/rgba\((\d+),(\d+),(\d+),([\d.]+)\)/);
    assert.ok(smoke);assert.equal(Number(smoke[4]),0.80);
    const on = value => '#' + smoke.slice(1,4).map(c => Math.round(Number(c)*.80+value*.20).toString(16).padStart(2,'0')).join('');
    for (const field of ['ink', 'secondary']) {
      for (const background of [on(0),on(255),tokens['--hud-frame']]) assert.ok(harness.contrast(token(field), background) >= 4.5);
    }
    assert.match(css, /\.portrait-ui \.map-stage\{\s*inset:0;background-color:transparent/);
    assert.match(css, /@media \(prefers-reduced-transparency:reduce\)/);
    assert.match(css, /\.map-stage:not\(\.split\)\{\s*box-sizing:border-box;\s*padding-bottom:calc\(var\(--portrait-nav-height\) \+ var\(--portrait-footer-height/, '放大底图后的竖屏拇指区也要保留黑边');
    assert.match(css, /--portrait-nav-size:64px/);
    cases.push('竖屏独立守门：全屏底图、底部安全区、实色回退及正文和辅助文字在黑白衬底上的烟熏材质与实色回退的六组对比度均达 4.5:1');
  }

  /* 6: the token names really resolve (no dangling reference in the layer). */
  {
    const tokens = harness.readTokens(all.find(function (sheet) { return sheet.name === 'mobile.css'; }).css);
    const names = Object.keys(tokens).filter(function (name) { return /^--v-/.test(name); });
    assert.ok(names.length >= 20, '视觉令牌数量 ' + names.length + ' 少于 20');
    for (const name of names) {
      const value = harness.resolveToken(tokens, name);
      assert.ok(typeof value === 'string' && value.length > 0, name + ' 无法解析');
    }
    for (const sheet of all) {
      for (const declaration of declarations(sheet.css)) {
        const references = declaration.value.match(/var\(\s*(--v-[a-z0-9-]+)/gi) || [];
        for (const reference of references) {
          const name = /var\(\s*(--v-[a-z0-9-]+)/i.exec(reference)[1];
          assert.ok(Object.prototype.hasOwnProperty.call(tokens, name), sheet.name + ' 引用了不存在的令牌 ' + name);
        }
      }
    }
    cases.push('令牌层自洽：' + names.length + ' 个 --v-* 令牌全部可递归解析到字面值，全量样式表里没有任何指向未定义令牌的引用');
  }

  harness.report('mobile-huawei-visual-tokens.json', {
    cases: cases,
    contrast: global.__MEASURED_CONTRAST__,
    scope: 'Static analysis of the shipped CSS plus WCAG 2.1 contrast maths. Proves tokens carry visual values only, the dark-theme contrast matrix passes, motion stays inside the allowed property list and the frozen geometry literals are intact. No browser layout, real pixel rendering, night-mode walkthrough or device measurement.'
  });
}

main().catch(function (error) { console.error(error); process.exitCode = 1; });
