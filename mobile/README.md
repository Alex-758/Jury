# Jury 安卓本地测试版

桌面端继续使用原来的 Electron 工程。`mobile/` 使用 Capacitor 包装共享的聊天界面、模型协议与搜索实现，并通过 Java 提供 Android 网络、后台服务、存储、文件选择、离线中文 OCR 和剪贴板能力。

当前版本：`1.5.7-android.1`（versionCode `1050701`），包名 `com.local.jury`。

## 安装与使用

本地签名 APK 输出到 `dist/android/Jury-Android-1.5.7-android.1.apk`，支持 Android 10 及以上。Android System WebView 需要 Chromium 102 或更新版本；老系统如无法启动，应先更新系统 WebView。Huawei WebView 使用独立版本号，其兼容性需要真机补测。

安装后打开「会话 → 设置 → 模型配置」填写自己的服务地址和 API Key。支持 OpenAI 兼容和 Anthropic 接口、多模型并发、流式输出、综合回答与交叉审查。密钥由 Android Keystore 加密保存在应用私有目录中，界面只读取是否已填写的标记。

生成期间使用前台服务和持续通知，可切换应用或锁屏；通知中的「停止生成」可停止当前任务。首次生成时建议允许通知权限。系统强行结束进程、手动强制停止以及部分厂商的省电策略可能中断任务，重新打开时保留已保存的部分回答。真机上如果发生中断，可在系统设置中允许 Jury 后台运行。

附件使用系统文件选择器，图片文字识别随 APK 内置，不要求 Google Play 服务。支持文本、PDF、DOCX、XLSX、PPTX、EPUB、HTML；旧版 DOC/XLS/PPT 和 RTF 暂需另存为支持格式。扫描 PDF 应先作为图片识别。

「设置 → 数据与关于」可导入电脑版导出的 Jury JSON 备份，也可导出含图片的备份。导入前自动保留应用私有的原数据备份。与电脑版一致，可迁移的导出文件包含明文 API Key，请自行保管。安卓和电脑的数据分别存储，当前没有自动同步。

## 构建

需要 Node.js 22+、Java 21、Android SDK platform 36 和 build-tools 36.0.0。先安装根项目依赖，再安装移动端依赖：

```powershell
npm ci
npm --prefix mobile ci
$env:JAVA_HOME = 'C:\Program Files\Microsoft\jdk-21.0.8.9-hotspot'
$env:ANDROID_SDK_ROOT = '你的 Android SDK 路径'
npm --prefix mobile run apk
```

脚本也会自动发现本项目 `.codex/data/android-sdk` 中的 SDK。Android SDK、Gradle 缓存、签名材料和测试报告默认放在 `.codex/`，不属于运行时资源，也不进入 Git 或 APK。

首次构建会在 `.codex/data/android-signing/` 创建本地签名证书及密码。请保存整个目录，后续同签名 APK 才能覆盖升级。它用于本地安装测试，不代表应用商店发布。

调试包与同步资源：

```powershell
npm --prefix mobile run sync
node mobile/scripts/apk.js --debug
```

调试包使用不同的调试签名，不能直接覆盖正式签名包。

## 验证

原生单元检查、静态检查和设备测试只针对应用模块运行：

```powershell
mobile/android/gradlew.bat -p mobile/android :app:testDebugUnitTest :app:lintDebug :app:connectedDebugAndroidTest
```

在安装调试包的安卓模拟器中运行聊天端到端测试：

```powershell
node mobile/scripts/test-android.js
node mobile/scripts/test-android-io.js
```

测试默认只连接 `emulator-5554`，可以用 `JURY_ANDROID_DEVICE` 指定其他模拟器。测试使用本机假模型接口及假密钥，并替换测试设备中的 Jury 数据。后台测试会断开 WebView 调试连接、切回桌面并锁屏，再在唤醒前检查应用存储。报告与截图保存在 `.codex/reports/`。

本版本未配置在线更新或安卓应用商店发布。
