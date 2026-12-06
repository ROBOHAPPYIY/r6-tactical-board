# 第三方素材与依赖

本项目作者编写的安卓宿主、网页交互、更新逻辑、构建脚本、原创测试和开发文档采用 [MIT 许可证](LICENSE)。复制或分发这些代码时请保留版权和许可声明。仓库中也含有从其他来源取得的内容，其权利及使用条件见下表。

| 内容 | 仓库位置或使用场景 | 来源与许可 |
| --- | --- | --- |
| 楼层底图、地图封面、报点、译名、干员、技能与装备图像和目录 | `mobile-app/web/img/maps/`、`img/thumbnails/`（相对于 `mobile-app/web/`）、`map-data.js`、`annotation-catalog.js`、随包 JSON、来源清单及测试快照 | 地图与资料整理来自 [R6Calls](https://www.r6calls.com/) 及其贡献者，项目沿用 R6Maps 的工作。上游仓库附有 [Jon Capa 的 MIT 声明](licenses/R6Calls-MIT.txt)。对地图美术、游戏图标和翻译尚未逐件核实独立再授权。提取、商用或另行分发素材前，请按具体素材核对上游条款或联系权利人。 |
| 游戏名称、标识、游戏内图像 | 界面内的游戏资料、带有这些画面的截图、介绍视频及测试样本 | Rainbow Six Siege 相关商标及游戏素材的权利归 Ubisoft 或相应权利人。仓库中展示或嵌入这些内容并不授予独立使用其商标或素材的权利。[游戏官网](https://www.ubisoft.com/game/rainbow-six/siege) |
| 中文界面字体、英文字体 | `mobile-app/web/fonts/` | LXGW 975 Yuan SC 的离线子集已更名为 R6TacticalRounded。Barlow Condensed 用于英文展示。两者适用 SIL Open Font License 1.1。随包保留[中文字体许可](mobile-app/web/fonts/OFL.txt)、[Barlow 许可](mobile-app/web/fonts/OFL-Barlow.txt)及[来源与文件摘要](mobile-app/web/fonts/source.json)。 |
| Android 平台 JSON 对照实现 | `mobile-app/tests/third-party/aosp-json/` 中的六份 Java 文件 | Copyright (C) 2010 The Android Open Source Project，Apache License 2.0。用于 JVM 测试，已保留文件头与[完整许可](mobile-app/tests/third-party/aosp-json/LICENSE)。[固定版本源码](https://android.googlesource.com/platform/libcore/+/android-7.0.0_r1/json/src/main/java/org/json/) |
| 外部测试依赖 | 由 npm 或 Maven 下载 | jsdom、fake-indexeddb、sharp 及其依赖按各自发行包的许可证使用。Node 依赖版本记录在[锁文件](mobile-app/tests/package-lock.json)。另行下载的 JSON-java 使用[对应版本的上游许可](https://github.com/stleary/JSON-java/blob/20240303/LICENSE)。 |

R6Calls 的版权声明原文见[上游仓库](https://github.com/DudeKiller82/r6calls/blob/master/LICENSE)。测试用的官网响应、PNG、SVG 和从这些资料导出的数据遵循各自原有的使用条件。若需就某个文件补充署名或更正来源，可在[项目 Issues](https://github.com/ROBOHAPPYIY/r6-tactical-board/issues) 提供文件路径和原始出处。
