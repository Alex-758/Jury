# Jury

**一次提问，多模型并行回答，再综合、互审与仲裁。**

Jury 是一个本地运行的多模型聊天工作台，适合对比观点、核对信息和整理结论。支持 Windows 和 Android，自行配置模型服务地址与 API Key。

![平台](https://img.shields.io/badge/platform-Windows%20%7C%20Android-blue)
![版本](https://img.shields.io/badge/version-1.5.8-green)

## 下载与开始

[前往 GitHub Releases 下载](https://github.com/Alex-758/Jury/releases)

| 平台 | 下载文件 | 说明 |
| --- | --- | --- |
| Windows x64 | `Jury-Setup-*.exe` / `Jury-Portable-*.exe` | 安装版 / 便携版，使用 Electron |
| Android 测试版 | `Jury-Android-*.apk` | Android 10+，Android System WebView 102+，使用 Capacitor |

1. 打开「设置 → 模型配置」，填写服务商 API Key；自定义服务商还需填写接口地址与模型名称。
2. 在聊天页选择一个或多个模型，输入问题或添加附件后发送。
3. 按需开启综合回答、交叉审查或联网搜索。模型与搜索服务的费用由所用服务商收取。

安卓版先点左上角「会话」进入设置。安装、附件支持范围和构建细节见 [安卓说明](mobile/README.md)。

## 核心功能

- **多模型对话**：并行流式输出，展示服务端返回的思考过程、来源和用量；支持编辑重发、单模型重试。
- **综合与审查**：本地合并或指定模型综合多个回答，保留来源标记；支持模型互审及仲裁，整理分歧与待核实内容。
- **图片与文档**：图片 OCR，以及文本、PDF、Word、Excel、PPT 等文档内容提取；具体格式支持因平台而异。
- **联网搜索**：支持必应、Tavily、博查，以及部分模型服务的原生联网能力。
- **模型与提示词**：预置服务商，兼容 OpenAI Chat Completions / Anthropic Messages；内置通用、研究、编程、写作、总结和翻译模板，可编辑并按会话覆盖。
- **会话与数据**：搜索、置顶、重命名、删除，本地保存与备份、JSON 导入导出；生成中保存检查点，中断后保留已保存内容。
- **用量与外观**：输入、输出和缓存 token 统计，费用估算、请求流水与 CSV 导出；支持亮色和暗色主题。

## 平台差异

- **安卓后台生成**：使用前台服务与持续通知，支持切换应用或锁屏后继续生成。已在 Android 10、15、16 模拟器验证；各品牌省电策略、Huawei WebView 和长时间后台运行尚需真机验证。进程被强制结束后只能恢复已保存内容。
- **更新入口**：Windows 支持检查 GitHub 新版本；安卓可从「设置 → 数据管理 → 关于与更新」进入 GitHub Releases 手动下载，应用内版本检测尚未接通。
- **跨设备使用**：两端数据分别保存，可通过 JSON 备份迁移，暂不支持自动同步。

## 数据与隐私

- 会话与附件保存在本机：Windows 默认位于 `%APPDATA%\Jury\`，安卓位于应用私有目录。调用模型或搜索时，请求内容会发送到配置的服务商。
- 内部存储的 API Key 使用 Windows DPAPI / Electron `safeStorage` 或 Android Keystore 加密，聊天界面只读取密钥是否已配置的标记。
- **完整备份 JSON 包含明文 API Key**，请妥善保管；自行配置的 HTTP 接口传输不加密。

## 开发与构建

使用 Node.js 22+，在项目根目录运行：

```bash
npm ci
npm start          # 启动 Windows 开发版
npm test           # 语法、CSS 与 Node 快速检查
npm run test:full  # 完整 Electron、端到端与性能测试
npm run dist       # 构建 Windows 安装版和便携版，输出到 dist/
```

安卓另需 Java 21、Android SDK 36 和 build-tools 36.0.0，见 [安卓构建说明](mobile/README.md#构建)。主要目录：`src/main/` 为桌面主进程，`src/renderer/` 为共享界面，`mobile/` 为安卓适配，`scripts/` 为桌面测试与构建脚本。

## License

MIT
