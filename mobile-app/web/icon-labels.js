/* Local display names. Catalog descriptors and tactical records keep their original IDs. */
(function (host) {
  'use strict';
  var key = 'r6calls.mobile.iconLabels.v1';
  var labels = Object.create(null);
  function stableId(entry) {
    if (!entry || !entry.id) return '';
    if (entry.kind === 'operator' && entry.operatorId) return entry.operatorId;
    return entry.id.replace(/^operator-/, 'op-');
  }
  function validName(value) {
    return typeof value === 'string' && value.trim() && value.length <= 80 && !/[\u0000-\u001f\u007f]/.test(value);
  }
  function read() {
    var raw = host.localStorage.getItem(key);
    if (raw === null) return Object.create(null);
    var saved = JSON.parse(raw);
    if (!saved || saved.version !== 1) throw new Error('图标译名版本无效');
    return checked(saved.labels);
  }
  function checked(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('图标译名格式无效');
    var result = Object.create(null);
    Object.keys(value).sort().forEach(function (id) {
      if (!/^[a-z0-9][a-z0-9_-]{0,99}$/.test(id) || !validName(value[id])) throw new Error('图标译名编号或名称无效');
      result[id] = value[id];
    });
    return result;
  }
  function reload() {
    try { labels = read(); return true; } catch (error) { return false; }
  }
  function localName(entry) { return labels[stableId(entry)] || ''; }
  function sourceName(entry) {
    return host.MobileAnnotationsUI && host.MobileAnnotationsUI.sourceName ? host.MobileAnnotationsUI.sourceName(entry) : entry.nameZh || entry.name || entry.id;
  }
  function announce() { host.dispatchEvent(new host.CustomEvent('r6-icon-label-change')); }
  function save(entry, value) {
    var id = stableId(entry), next;
    if (!/^[a-z0-9][a-z0-9_-]{0,99}$/.test(id)) throw new Error('当前图标已变化，请重新选择。');
    if (value !== null && !validName(value)) throw new Error('请输入 1 至 80 个字符的名称。');
    next = snapshot();
    if (value === null) delete next[id]; else next[id] = value;
    replace(next);
  }
  function snapshot() {
    try { return read(); }
    catch (error) { throw new Error('无法读取已保存的图标名称，请检查本机存储后重试。'); }
  }
  function replace(value) {
    var next = checked(value);
    try { host.localStorage.setItem(key, JSON.stringify({ version: 1, labels: next })); }
    catch (error) { throw new Error('图标名称保存失败，请检查可用存储后重试。'); }
    labels = next; announce();
  }
  reload();
  host.addEventListener('storage', function (event) {
    if ((event.key === key || event.key === null) && reload()) announce();
  });

  function attach(doc) {
    var editor = doc.getElementById('icon-label-editor');
    if (!editor) return null;
    function node(suffix) { return doc.getElementById('icon-label-' + suffix); }
    var filter = node('filter'), untranslated = node('untranslated'), select = node('select');
    var name = node('name'), saveButton = node('save'), reset = node('reset'), source = node('source'), status = node('status');
    var visible = new Map(), removes = [];
    function listen(target, type, fn) {
      target.addEventListener(type, fn);
      removes.push(function () { target.removeEventListener(type, fn); });
    }
    function group(entry) {
      if (entry.id.startsWith('op-') || entry.kind === 'operator') return '干员';
      if (entry.kind === 'ability') return entry.subAbility ? '副技能' : '主技能';
      if (entry.id.startsWith('environment-')) return '场景物件';
      if (entry.kind === 'structure') return '工事';
      return '装备';
    }
    function selected() { return visible.get(select.value); }
    function showSelection(preserveDraft) {
      var entry = selected();
      select.disabled = name.disabled = saveButton.disabled = !entry;
      reset.disabled = !entry || !localName(entry);
      if (!preserveDraft) name.value = entry ? localName(entry) : '';
      if (!entry) { source.textContent = '没有匹配的图标'; return; }
      var label = sourceName(entry);
      source.textContent = '来源名称 · ' + label + (entry.name && label !== entry.name ? ' / ' + entry.name : '');
    }
    function render(preserveDraft) {
      var current = select.value, query = filter.value.trim().toLowerCase();
      var catalog = host.MobileAnnotationCatalog || {}, owners = new Map(), groups = new Map(), entries = new Map();
      (catalog.operators || []).forEach(function (entry) { owners.set(entry.id, entry); entries.set(stableId(entry), entry); });
      (catalog.items || []).forEach(function (entry) { if (!entries.has(stableId(entry))) entries.set(stableId(entry), entry); });
      visible = new Map();
      select.textContent = '';
      entries.forEach(function (entry, id) {
        var translated = sourceName(entry), label = localName(entry) || translated, family = group(entry);
        var owner = entry.kind === 'ability' ? owners.get(entry.operatorId) : null;
        var ownerName = owner ? localName(owner) || sourceName(owner) : '';
        if (untranslated.checked && /[\u3400-\u9fff]/.test(label)) return;
        var search = [entry.name, entry.nameZh, translated, label, ownerName, owner && owner.name, owner && owner.nameZh].join(' ').toLowerCase();
        if (query && !search.includes(query)) return;
        var section = groups.get(family);
        if (!section) {
          section = doc.createElement('optgroup'); section.label = family; groups.set(family, section); select.appendChild(section);
        }
        var option = doc.createElement('option'); option.value = id;
        option.textContent = label + (entry.name && entry.name !== label ? ' · ' + entry.name : '')
          + (ownerName ? ' · ' + ownerName : '') + (entry.kind === 'equipment' && entry.side ? (entry.side === 'attack' ? ' · 攻' : ' · 守') : '')
          + (entry.retired ? '（历史）' : '');
        section.appendChild(option); visible.set(id, entry);
      });
      if (visible.has(current)) select.value = current;
      else if (visible.size) select.value = visible.keys().next().value;
      showSelection(preserveDraft && current === select.value);
    }
    function refresh() { if (editor.open) render(true); }
    function changed() { status.textContent = ''; render(false); }
    function commit(value) {
      var entry = selected();
      if (!entry) return;
      try { save(entry, value); }
      catch (error) { status.textContent = error.message; return; }
      render(false);
      status.textContent = value === null ? '已恢复来源名称 · ' + sourceName(entry) : '已保存本机名称 · ' + value;
    }
    listen(editor, 'toggle', function () {
      if (editor.open) {
        status.textContent = reload() ? '' : '无法读取已保存的图标名称，请检查本机存储后重试。';
        render(false);
      }
    });
    listen(filter, 'input', changed);
    listen(untranslated, 'change', changed);
    listen(select, 'change', function () { status.textContent = ''; showSelection(false); });
    listen(saveButton, 'click', function () { commit(name.value.trim()); });
    listen(reset, 'click', function () { commit(null); });
    listen(host, 'r6-annotation-catalog-change', refresh);
    listen(host, 'r6-icon-label-change', refresh);
    return {
      back: function () {
        if (!editor.open) return false;
        editor.open = false; editor.querySelector('summary').focus(); return true;
      },
      close: function () { editor.open = false; },
      destroy: function () { removes.forEach(function (remove) { remove(); }); }
    };
  }
  host.MobileIconLabels = { localName: localName, save: save, attach: attach, checked: checked, snapshot: snapshot, replace: replace };
})(window);

