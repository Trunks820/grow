# 本机 AI 接入

工具目录、宿主识别、受限子进程调用和本机审查候选探测从这里维护，使用 Node.js 内置模块。产品安装目录中的生成文件可独立运行。

## 发现未登记的工具

[discovery.mjs](discovery.mjs) 每次重新读取安装线索，不修改系统配置，不联网，不运行发现的新命令。

- 检查 `~/.jetbrains/acp.json` 和 Zed 用户设置中的 `agent_servers`。Zed 在 Windows 上使用 `%APPDATA%/Zed/settings.json`，其他平台优先使用 `$XDG_CONFIG_HOME/zed/settings.json`，默认 `~/.config/zed/settings.json`。只接受能在本机定位的直接命令。跳过失效条目、关闭的条目和通用启动器。不转发参数、环境变量或密钥。
- 检查 PATH 和常用用户命令目录对应的全局 npm 安装位置，读取包说明、关键词和命令入口。只有入口存在且本机能定位命令时才展示。
- 查找带有 ACP、AI 或编程助手命名特征的程序和部分桌面应用。名称线索可能误报，未声明用途的程序也可能漏报。目录数量、单次文件数和配置大小均设有上限。
- 同一工具多次出现时优先采用明确的配置和包信息，已登记的适配器维持原有权限边界。未知工具只返回标识和来源，可以是宿主，不会自动成为审查员或收到任务。读到 ACP 配置也不代表已完成协议握手。

## 显式登记与 ACP

[registry.mjs](registry.mjs) 读取用户明确登记的工具。[agents.mjs](agents.mjs) 提供增删和检查入口。[统一调用](run-agent.mjs) 区分只读文本、读项目和写项目。只有内置的固定调用方式或用户明确登记的命令可由 [ACP 客户端](acp.mjs) 启动。Loop 通过[自动选择执行器](adapters/auto.mjs)或原有的专用执行器收回结果，Me 在用户确认后创建独立查漏会话。Daysill 可以在预览授权后调用内置工具或已授权只读的登记程序。

## 维护


| 改动 | 源文件 | 影响范围 |
| --- | --- | --- |
| 按角色选择入口、单次回答及失败提示 | [run-agent.mjs](run-agent.mjs)、[text-drivers.mjs](text-drivers.mjs) | 三个产品 |
| 工具标识、别名、显示名、仅发现模式 | [catalog.mjs](catalog.mjs) | 两个 Skill 的识别与选择、Daysill 的整理通道元数据 |
| PATH 查找、Windows 参数、超时、取消 | [cli.mjs](cli.mjs) | 三个产品 |
| 宿主与审查候选、执行器适配、脱敏 | [host.mjs](host.mjs)、[local-probe.mjs](local-probe.mjs)、[adapters](adapters)、[reviewer.mjs](reviewer.mjs) | 两个 Skill |

在根目录运行 `npm run sync` 后，`npm run check` 必须通过。安装工具可能只复制一个 Skill 文件夹，因此不能依赖仓库外的软链接、父目录或运行时在线下载。

识别到可执行文件只说明它在可检查的路径中。新工具可先设置 `detectOnly`，只做路径检查。允许执行、识别登录、只读查漏、读取历史分别需要能验证的接入方式。新增工具不会自动获得任一产品的授权。Daysill 保留来源读取、发送预览和单次调用策略，Me 保留查漏材料边界，Loop 保留整包的历史参与者排除和人工决策。

基础实现源自 grow-loop，见 [MIT 许可](LICENSE)。
