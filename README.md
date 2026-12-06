# R6 战术台

在手机或平板上准备一套《彩虹六号：围攻》战术。先找到房间，再对照上下层、画出路线、摆放干员与道具，最后把方案发给队友。

**[下载 Android 2.0.0](https://github.com/ROBOHAPPYIY/r6-tactical-board/releases/download/v2.0.0/R6-Tactical-2.0.0.apk)** · [中文视频介绍](https://github.com/ROBOHAPPYIY/r6-tactical-board/releases/download/v2.0.0/R6-Tactical-2.0.0-intro-zh.mp4) · [版本记录与 SHA-256](https://github.com/ROBOHAPPYIY/r6-tactical-board/releases/tag/v2.0.0)

## 使用

- **查图与报点**　内置 29 张离线地图。用放大镜搜索中文或英文报点，点击结果自动切层并高亮位置。
- **对照与绘制**　开启双层对照后可联动平移和缩放。画笔支持自由线、直线和箭头，图标库可放置干员、技能和道具。
- **整理与分享**　同一地图可按点位建立多套方案，独立导出或通过安卓分享。整份战术备份也能携带手工补的中文名。
- **更新资料**　通过「设置 → 资料更新」检查地图、图池、封面、报点词表与干员图标，已下载的资料可离线使用。

适用于 Android 7.0（API 24）及以上。正式包名为 `local.r6calls.maps`，版本为 2.0.0（versionCode 133）。已在 Android 15 模拟器验证从 v132 原签名覆盖升级，已有图层选择保留。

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

产物位于 `mobile-app/android/build/R6-Maps-Mobile-v133.apk`。首次构建会为开发者生成本机签名，安装自编译版请使用独立测试设备或模拟器。正式包和自编译包使用不同签名，若要迁移已有资料，请先在应用内导出战术备份。

2.0.0 的生产源码已独立构建；APK 内 118 个非签名条目与正式包逐字节一致，包括原生字节码及 112 份网页资源。该版本的完整回归通过 1,767 项检查。

地图与资料来自 [R6Calls](https://www.r6calls.com/)。本项目是独立玩家工具。游戏标识、地图和第三方字体等素材的权利归各自权利人，随包字体声明保存在资源目录中。