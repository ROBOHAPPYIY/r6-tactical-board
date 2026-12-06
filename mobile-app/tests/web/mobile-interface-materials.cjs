'use strict';
const assert = require('node:assert/strict');
const harness = require('./mobile-huawei-harness.cjs');
const mobile = harness.stylesheet('mobile.css'), library = harness.stylesheet('map-library.css');
const cases = [], contrast = {};

function rule(css, selector) {
  const start = css.indexOf(selector + '{');
  assert(start >= 0, selector);
  return css.slice(start + selector.length + 1, css.indexOf('}', start));
}
function onWhite(hex) {
  const value = hex.slice(1);
  const alpha = value.length === 8 ? parseInt(value.slice(6), 16) / 255 : 1;
  const channels = [0,2,4].map(offset => Math.round(parseInt(value.slice(offset, offset+2),16)*alpha+255*(1-alpha)));
  return '#' + channels.map(n=>n.toString(16).padStart(2,'0')).join('');
}
for (const [css,selector] of [[mobile,'.map-card-availability'],[mobile,'.map-card-availability.is-downloaded'],
                              [mobile,'.map-card-current']]) {
  const body = rule(css,selector);
  let foreground = /(?:^|;)\s*color:\s*(#[\da-f]+)/i.exec(body)[1];
  if(foreground.length===4)foreground='#'+[...foreground.slice(1)].map(x=>x+x).join('');
  const paint = /background:\s*linear-gradient\(([^;]+)\)/.exec(body)[1];
  const stops = paint.match(/#[\da-f]{6,8}/ig);
  assert(stops.length >= 2,selector);
  const ratios = stops.map(c=>harness.contrast(foreground,onWhite(c)));
  contrast[selector] = Number(Math.min(...ratios).toFixed(2));
  assert(Math.min(...ratios)>=4.5,selector+' lower-bound contrast '+ratios);
}
const titleRow = /background:(#[\da-f]{6})/.exec(rule(library,'#map-picker .map-card'))[1];
for (const selector of ['.map-favorite-button','.map-favorite-button[aria-pressed="true"]']) {
  const foreground = /color:(#[\da-f]{6})/.exec(rule(library,selector))[1];
  contrast[selector] = Number(harness.contrast(foreground,titleRow).toFixed(2));
  assert(contrast[selector]>=4.5,selector);
}
cases.push('Update, downloaded, current and both favorite states have at least 4.5:1 contrast over their own surfaces.');

const stage = rule(mobile,'.map-stage');
assert.match(stage,/inset:0/); assert.match(stage,/background:transparent/); assert.equal(harness.readTokens(mobile)['--bg'],'#0a1018'); assert.doesNotMatch(stage,/gradient/);
const sheets=harness.stylesheetNames().map(harness.stylesheet);
for(const css of sheets)for(const match of css.matchAll(/([^{}]+)\{[^{}]*?(?:backdrop-filter|filter):\s*blur\(/g))
  assert(['.updates-backdrop>.updates-sheet','#app:not(.android-webview) :is(.floating-panel,#portrait-more-panel,.updates-sheet)'].includes(match[1].trim()),'live map content must not sample its backdrop: '+match[1]);
assert(mobile.includes('(prefers-reduced-transparency:reduce)'));
cases.push('The stage uses a near-black base with static paint layers. Only purpose-built static modal sheets can sample a backdrop.');

const portrait = harness.stylesheet('portrait.css');
const portraitTokens = harness.readTokens(':root{' + rule(portrait, '#app.portrait-ui') + '}');
const tokens = Object.assign(harness.readTokens(mobile), portraitTokens);
assert.match(rule(portrait, '.portrait-ui .map-stage'), /background-color:transparent/);
assert.match(rule(mobile,'#app::before'),/background-image:var\(--hud-grain\),var\(--hud-ember\),var\(--hud-blue\)/);
let maxBlur=0;
for(const css of sheets)for(const match of css.matchAll(/(?:^|[;{])\s*box-shadow:\s*([^;}]+)/g)){
  let value=match[1].replace(/\s*!important\s*$/,'').replace(/var\((--[\w-]+)\)/g,(_,key)=>harness.resolveToken(tokens,key)||'');
  value=value.replace(/(?:rgb|hsl)a?\([^)]*\)/g,'color');
  for(const shadow of value.split(',')){
    if(shadow.trim()==='none')continue;
    const lengths=shadow.trim().replace(/^inset\s+/,'').match(/^-?[\d.]+(?:px)?\s+-?[\d.]+(?:px)?(?:\s+(-?[\d.]+)(?:px)?)?/);
    assert(lengths,'unrecognised shadow '+shadow);
    const blur=Number(lengths[1]||0);maxBlur=Math.max(maxBlur,blur);
    assert(blur>=0 && blur<=24,'blur budget '+shadow);
  }
}
cases.push('All component box shadows, including literal shadows outside the token palette, stay within 24 CSS pixels.');
const dock=harness.stylesheet('annotation-dock.css');
const rail=rule(mobile,':root');
assert.match(rail,/--map-popover-gap:7px/);
assert.match(rail,/--hud-popover:rgba\(13,20,30,\.92\)/);
assert.match(rail,/--hud-selected-rail:[^;]+left bottom\/100% 2px/);
assert.match(rule(mobile,'.layer-options label>input'),/width:44px;\s*height:44px/);
assert.match(rule(dock,'#app :is(.layers-panel,.annotation-quick-row) .switch'),/width:32px;height:14px/);
assert.match(rule(dock,'#app :is(.layers-panel,.annotation-quick-row) input:checked+.switch'),/border-color:var\(--hud-signal\)/);
assert.match(rule(dock,'#app :is(.layers-panel,.annotation-quick-row) input:checked+.switch::after'),/translateX\(18px\)/);
cases.push('Compact layer control paint keeps a 44px native target; map popovers use the 7px rail gap, 92% paint and flush 2px selection rail.');
harness.report('mobile-interface-materials.json',{cases,contrast,maxBlur,scope:'CSS declarations and relative luminance. See the release browser comparison for touch and measured geometry.'});
