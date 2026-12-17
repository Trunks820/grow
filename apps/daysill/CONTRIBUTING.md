# 参与晓暮

晓暮围绕两个时刻设计。早上快速找回上次的主线，收工前发现遗漏。其余时间尽量保持安静。

## 反馈

请说明系统与芯片、应用版本、复现步骤、预期与实际结果。涉及会话时请用虚构示例。不要公开真实路径、访问密钥、原始对话、发送记录或数据目录。涉及隐私或安全的问题请通过维护者的私密渠道报告。

## 修改

- 先阅读 [隐私说明](PRIVACY.md)。项目接入和模型整理分开授权，默认本机处理。Git 操作保持只读，复制续聊命令需要用户自行执行。
- 共享界面和本机服务在 `app/`，会话适配器在 `sources/`。Windows 外壳在 `desktop/`，Mac 外壳在 `macos/`。新增运行时文件时检查两个平台的打包清单。
- 按 [构建说明](README.md#从源码构建) 生成预览版。用独立的 `DAYSILL_DATA_DIR` 和虚构项目进行验证。不要把日常使用的数据目录随源码打包。
- 请说明改动目的、影响的平台、已验证的步骤和未验证的部分。界面改动可以附脱敏截图。引入第三方代码前请核实使用条件并保留许可。
- 提交的原创贡献应允许按项目的 [MIT 许可](LICENSE) 分发。

## English

Include the app version, OS, architecture, reproduction steps and expected behavior. Use fictional examples and report sensitive issues privately. Keep local collection and model access separate, leave Git read-only and check both packaging lists when shared files change. Use an isolated `DAYSILL_DATA_DIR`, describe what you verified and preserve third-party notices. Original contributions should be available under the project's MIT license.
