# 本机 AI 接入

工具目录、宿主识别、受限子进程调用和本机审查候选探测从这里维护，使用 Node.js 内置模块。产品安装目录中的生成文件可独立运行。

| 改动 | 源文件 | 影响范围 |
| --- | --- | --- |
| 工具标识、别名、显示名、仅发现模式 | [catalog.mjs](catalog.mjs) | 两个 Skill 的识别与选择、Daysill 的整理通道元数据 |
| PATH 查找、Windows 参数、超时、取消 | [cli.mjs](cli.mjs) | 三个产品 |
| 宿主与审查候选、执行器适配、脱敏 | [host.mjs](host.mjs)、[local-probe.mjs](local-probe.mjs)、[adapters](adapters)、[reviewer.mjs](reviewer.mjs) | 两个 Skill |

在根目录运行 `npm run sync` 后，`npm run check` 必须通过。安装工具可能只复制一个 Skill 文件夹，因此不能依赖仓库外的软链接、父目录或运行时在线下载。

识别到可执行文件只说明它在可检查的路径中。新工具可先设置 `detectOnly`，只做路径检查。允许执行、识别登录、只读查漏、读取历史分别需要能验证的接入方式。新增工具不会自动获得任一产品的授权。Daysill 保留来源读取、发送预览和单次调用策略，Me 保留查漏材料边界，Loop 保留整包的历史参与者排除和人工决策。

基础实现源自 grow-loop，见 [MIT 许可](LICENSE)。
