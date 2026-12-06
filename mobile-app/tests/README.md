# 运行回归测试

从仓库根目录进入 `mobile-app/tests`。网页测试在 JSDOM 和模拟 IndexedDB 中运行；原生组用 JDK 编译生产类及 Android、网络和文件替身，另有 Android JSON 与 JSON-java 的目录摘要对照。运行测试无需正式签名或 Android SDK。

## 准备依赖

使用 Windows、PowerShell、Node.js 20 或更高版本及 JDK。设置 `JAVA_HOME` 后执行：

```powershell
cd mobile-app/tests
npm ci --ignore-scripts --no-audit --no-fund
```

只运行网页用例：

```powershell
node run.cjs --group web --out results/web
```

## 完整测试

首次下载固定版本的 JSON-java 依赖后即可离线运行。以下命令会验证下载文件的 SHA-256。

```powershell
$jar = Join-Path $env:TEMP 'json-20240303.jar'
Invoke-WebRequest 'https://repo.maven.apache.org/maven2/org/json/json/20240303/json-20240303.jar' -OutFile $jar
if ((Get-FileHash $jar).Hash -ne '3CF6CD6892E32E2B4C1C39E0F52F5248A2F5B37646FDFBB79A66B46B618414ED') { throw 'JSON-java 文件校验失败' }
node run.cjs --group all --jdk "$env:JAVA_HOME" --json-jar "$jar" --out results/all
```

只运行原生组可把 `--group all` 改为 `--group native`。每次执行在系统临时目录创建隔离环境。成功时清理该临时目录，失败时保留现场。输出目录内的 `execution.json` 记录结果、实际用例数、各报告哈希和生产源文件摘要。

| 测试内容 | 样本与判断 |
| --- | --- |
| 地图、手势和编辑 | 使用随包地图验证切层、坐标、双窗联动和绘制；用模拟存储检查取消、重开与旧资料。 |
| 上游资源导入 | 固定地图、干员及翻译快照配合 HTTP 替身，验证换图、重做、退役、下载中断与数据异常。 |
| 战术方案与备份 | 检查跨方案隔离、导入预览、合并与覆盖恢复、系统选择器中断及恢复记录。 |
| 软件更新 | 模拟 GitHub 返回的新版本、同版本新构建、无附件、限流与断网，核对提示和下载入口。 |

当前基线含 **1,779 项检查、164 份报告**。用例以 `suites.json` 的顺序运行，个别复核会读取同次执行的前置报告。固定输入在 `fixtures/work/`，平台 JSON 对照源码在 `third-party/aosp-json/`。其中的测试编号用于复现。实体设备的笔输入、渲染与系统文件行为需另行实测。