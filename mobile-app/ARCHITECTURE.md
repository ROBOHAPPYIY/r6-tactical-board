# 项目架构

战术台是一个原生 Android 宿主和一套随包加载的 WebView 应用。断网打开地图时，入口 HTML、地图、图标目录和字体从 APK 读取。玩家操作先进入网页端的地图引擎；需要访问系统文件、分享或检查网络资料时再交给安卓。

| 范围 | 代码入口 | 负责的行为 |
| --- | --- | --- |
| 安卓宿主 | `android/src/local/r6calls/maps/MainActivity.java` | 加载本地页面，处理生命周期、系统返回、安全边界和同源请求。 |
| 地图与编辑 | `web/app.js`、`map-engine.js`、`map-annotations.js`、`map-drawings.js`（均在 web 下） | 楼层、视窗、画布坐标、触摸命中、笔迹与图标。 |
| 战术文件 | `web/tactical-backup.js`、`TacticalBackupBridge.java`、`PlanShareProvider.java` | 网页组织方案与恢复预览，安卓调用系统文件选择器与分享入口。 |
| 资料更新 | `MapUpdateService.java`、`CatalogUpdateService.java`、`web/resource-updates.js` | 检查源站目录、比较地图或图标，校验下载后发布本地候选。 |
| 软件更新 | `SoftwareRelease.java`、`web/software-updates.js` | 读取 GitHub 正式发布信息，比较安装版本；用户点链接后由浏览器处理。 |

**存储边界。** 笔迹与标注按地图、楼层和方案隔离。界面偏好与视角独立保存；安卓还负责已安装资料、下载缓存和系统文件交互。修改视图缩放或适配屏幕时要保留原始地图坐标。更新图标目录时需保留稳定标识，供旧方案读回。

**一条典型调用链。** 玩家在网页端发起地图更新，宿主拦截同源接口并让原生服务读取固定来源。校验完成后，网页刷新目录与地图列表；玩家在地图上的战术数据继续使用原来的关联标识。