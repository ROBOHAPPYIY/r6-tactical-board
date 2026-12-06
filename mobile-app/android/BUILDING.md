# 在 Windows 上构建 APK

安装 JDK 并将 `JAVA_HOME` 指向其根目录，确保存在 `bin/javac.exe` 和 `bin/keytool.exe`。从仓库根目录在 PowerShell 执行：

```powershell
.\mobile-app\tools\prepare-sdk.ps1
.\mobile-app\build-android.ps1 -JdkPath $env:JAVA_HOME
```

SDK 清单在 `mobile-app/tools/sdk-manifest.json`。构建脚本读取 Manifest 编译安卓资源和 Java，将网页资源打入 APK，然后对齐、签名并输出验证结果。产物在 `mobile-app/android/build/`。

首次构建会为开发者生成本机签名。安装到干净设备或模拟器即可体验。正式版的覆盖安装要求相同签名；在已有玩家数据的设备上切换签名之前，请先导出备份。签名目录和密码文件只保存在开发者本机。