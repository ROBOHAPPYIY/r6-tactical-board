# R6 战术台

**[下载安卓版 2.0.0（APK）](https://github.com/ROBOHAPPYIY/r6-tactical-board/releases/download/v2.0.0/R6-Tactical-2.0.0.apk)**　·　**[下载中文介绍视频（MP4，1 分 13 秒）](https://github.com/ROBOHAPPYIY/r6-tactical-board/releases/download/v2.0.0/R6-Tactical-2.0.0-intro-zh.mp4)**　·　[版本说明与文件校验](https://github.com/ROBOHAPPYIY/r6-tactical-board/releases/tag/v2.0.0)

给《彩虹六号：围攻》玩家用的离线地图和战术板。在安卓手机或平板上搜房间、对照上下层、画路线，再把标好干员和道具的方案发给队友。

**首次使用**　在 Android 7.0 或更高版本的设备上打开下载的 APK，按系统提示安装。首次打开就有 29 张内置地图，可以直接离线使用。

## 跟着做一遍：给银行金库画一条路线

以下截图均来自 Android 15 模拟器上运行的 2.0.0 正式版。点图可放大查看。

### 1. 选中银行

点左上角地图名打开选图页，输入「银行」或 `Bank`。也可以用「排位」「标准」「全部」筛选，点地图名称旁的星标可收藏常用图。

![选图页中的图池筛选、银行地图卡片和收藏星标](docs/screenshots/2.0.0/map-picker.webp)

### 2. 找到地下金库

点右上角放大镜，搜「金库」或 `Vault`。在结果中点「金库」，地图会自动切到 B1 并高亮位置。「金库入口」和「金库门厅」是另外两个可以单独定位的报点。

![银行地图中输入 Vault，结果列出金库、金库入口和金库门厅](docs/screenshots/2.0.0/callout-search.webp)

### 3. 对照楼层

点「对照」，给两个视窗分别选楼层。打开「联动」后，拖动或缩放一边，另一边会一起移动。关掉联动，就能分别查看两处位置。

![银行 B1 和 2F 并排显示，左下方有楼层选择、交换与视角联动开关](docs/screenshots/2.0.0/floor-comparison.webp)

### 4. 画路线、放干员

回到单层地图，点「画笔」，选颜色和箭头，在图上画出路线，再点「完成」。接着点「标注」，在图标库选大锤（Sledge），点地图放下标记。

![金库旁的红色路线箭头和已放置的大锤图标](docs/screenshots/2.0.0/annotated-route.webp)

### 5. 把方案发给队友

点「方案」，在当前方案右侧点「⋯ → 分享」。队友用战术台打开收到的 `.r6plan.json`，可以先切层预览，再另存为独立方案。想为同一张图准备另一套打法，可在这里点「新建方案」，也可以复制现有方案后再改。

![战术方案列表展开更多菜单，显示复制、分享和导出入口](docs/screenshots/2.0.0/plan-sharing.webp)

## 更新与换机

- **更新软件**　在「全局设置 → 软件更新」检查 GitHub 正式版。发现新版或同版本较新的构建后，点结果中的链接下载 APK 并覆盖安装。最早的 2.0.0（构建 133）请先用本页顶部的 APK 手动覆盖一次。

- **更新游戏资料**　联网打开「全局设置 → 资料更新 → 检查更新」，勾选需要的地图、图标或报点资料后下载。已下载的资料可以离线使用。
- **迁移玩家资料**　在「全局设置 → 战术备份与恢复」选择地图并保存文件。新设备打开同一个文件，可预览并恢复所选地图的方案、笔迹、标注和本机补的图标中文名。

## 开发、测试与授权

- [1.0 开发总结](mobile-app/CHANGELOG.md)按玩家任务汇总交付内容。[项目架构](mobile-app/ARCHITECTURE.md)与[开发指南](mobile-app/DEVELOPMENT-GUIDE.md)说明各模块如何协作。
- [测试指南](mobile-app/tests/README.md)包含 Windows 上从干净检出运行网页、原生及全量回归的命令。[构建指南](mobile-app/android/BUILDING.md)说明如何使用自己的签名生成 APK。
- 原创代码、测试和开发文档采用 [MIT 许可证](LICENSE)。地图、干员图标、字体、截图中的游戏素材以及第三方测试源码的来源与许可见[第三方声明](THIRD_PARTY_NOTICES.md)。

## 源码与构建

| 路径 | 内容 |
| --- | --- |
| `mobile-app/web/` | 地图引擎、移动界面、战术编辑器及内置离线资源 |
| `mobile-app/android/src/` | Android WebView 宿主、资料更新、备份与系统分享 |
| `mobile-app/android/res/`、`AndroidManifest.xml` | Android 资源、权限与版本声明 |
| `mobile-app/tools/`、`mobile-app/build-android.ps1` | Windows SDK 准备与 APK 构建脚本 |

在 Windows 上安装 JDK（含 javac 和 keytool），令 `JAVA_HOME` 指向该 JDK，然后在仓库根目录运行：

```powershell
.\mobile-app\tools\prepare-sdk.ps1
.\mobile-app\build-android.ps1 -JdkPath $env:JAVA_HOME
```

产物位于 `mobile-app/android/build/R6-Maps-Mobile-v134.apk`。首次构建会为开发者生成本机签名，安装自编译版请使用独立测试设备或模拟器。正式包和自编译包使用不同签名，若要迁移已有资料，请先在应用内导出战术备份。

本次同版本更新的源码见 [2.0.0 构建 134](https://github.com/ROBOHAPPYIY/r6-tactical-board/tree/v2.0.0-build.134)。后续发布正式 APK 时沿用资源名 `R6-Tactical-X.Y.Z.apk`，将 GitHub 附件标签写为 `Android APK (build N)`，其中 N 为 Manifest 的 versionCode。

地图与资料来自 [R6Calls](https://www.r6calls.com/)。本项目是独立玩家工具。游戏标识、地图和第三方字体等素材的权利归各自权利人，随包字体声明保存在资源目录中。