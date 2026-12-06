/* A manual software check is independent of map and icon downloads. */
(function () {
  'use strict';
  var button = document.getElementById('software-check');
  var status = document.getElementById('software-status');
  var page = document.getElementById('software-release');
  var releases = 'https://github.com/ROBOHAPPYIY/r6-tactical-board/releases/';
  var version = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
  function compare(a, b) {
    var left = a.split('.'), right = b.split('.');
    for (var i = 0; i < 3; i++) {
      var diff = Number(left[i]) - Number(right[i]);
      if (diff) return diff;
    }
    return 0;
  }
  button.addEventListener('click', async function () {
    if (button.disabled) return;
    button.disabled = true;
    status.hidden = false;
    status.textContent = '正在连接 GitHub，检查软件版本…';
    page.hidden = true;
    page.href = releases + 'latest';
    page.textContent = '打开 GitHub 发布页';
    try {
      var response = await fetch('/api/software/latest', { cache: 'no-store' });
      if (!response.ok) {
        if (response.status === 429 || response.status === 403) throw new Error('GitHub 暂时限制访问，请稍后重试。');
        if (response.status === 404) throw new Error('暂时找不到公开正式版，请查看发布页。');
        if (response.status === 422) throw new Error('发布页暂未提供可用的正式安装包。');
        throw new Error();
      }
      var data = await response.json();
      var latest = typeof data.tag === 'string' && data.tag.charAt(0) === 'v' && data.tag.slice(1);
      if (!latest || !version.test(latest) || typeof data.installed !== 'string' || !version.test(data.installed)) throw new Error();
      var order = compare(latest, data.installed);
      var knownBuild = Number.isInteger(data.latestCode) && data.latestCode > 0 && Number.isInteger(data.installedCode);
      var rebuild = order === 0 && knownBuild && data.latestCode > data.installedCode;
      if (order > 0 || rebuild) {
        status.textContent = '发现新版 ' + latest + '，当前为 ' + data.installed + '。';
        if (rebuild) status.textContent = '发现同版本更新：' + latest + ' 构建 ' + data.latestCode + '，当前构建 ' + data.installedCode + '。';
        page.href = releases + 'tag/' + data.tag;
        page.textContent = '前往 GitHub 下载 ' + latest + ' 安装包';
        page.hidden = false;
      } else if (order === 0 && !knownBuild) {
        status.textContent = '同为 ' + latest + '，发布页未注明构建号。';
        page.hidden = false;
      } else if (order === 0 && data.latestCode < data.installedCode) {
        status.textContent = '当前构建 ' + data.installedCode + ' 高于 GitHub 同版本构建 ' + data.latestCode + '。';
      } else if (order === 0) {
        status.textContent = '已是最新正式版 ' + data.installed + '。';
      } else {
        status.textContent = '当前版本 ' + data.installed + ' 高于 GitHub 正式版 ' + latest + '。';
      }
    } catch (error) {
      status.textContent = error && /^(GitHub 暂时限制访问|暂时找不到公开正式版|发布页暂未提供)/.test(error.message) ? error.message : '未能完成检查，请确认网络可以访问 GitHub 后重试。';
      page.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
}());

