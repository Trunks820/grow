# Daysill · 隐私说明

首次启动不选来源、不读项目、不调用模型。你可以一直只用本机整理。选择记录来源和允许模型整理是两个独立决定。

## 读取与保存

- 打开「项目与来源」或「AI 整理」时，晓暮会检查已适配的记录目录、索引文件和命令位置。重新检测不会自动勾选、读取对话正文或启动编程助手。桌面端与 CLI 共用历史时，选择该来源会包含两端写入的匹配记录。
- Cursor、ZCode 和 OpenCode 的数据库用只读连接访问。查找项目时核对本机目录与时间，采集时按会话选择公开文字，复核时重新检查所属项目和消息。不会复制整库或导入工具调用、推理片段和数据库中的附件。项目归属不明的记录会被跳过。

- 点击发现项目后，Daysill 从勾选工具的本机索引、会话头或目录元数据查找近 30 天有活动的本机目录。选择项目并保存后，才会采集匹配工作目录的用户提问、助手公开回复、来源、时间和分支。新项目首次读取默认覆盖近 15 个自然日（含今天），可改为仅今天、近 3 天或近 7 天。已有项目的采集起点保持不变。可在设置中停用来源或项目。
- 扫描 Git 仓库只查所选本机目录和两层子目录中的仓库标记、HEAD 日志时间等元数据，跳过目录链接。候选不会自动接入，未勾选的新目录不会保存为项目。
- 跨仓库关联使用已选来源中的修改路径与成功标记，或用公开回复中的改动路径核对本机 Git 快照。关联只保存本地项目编号、路径哈希和证据类型，不另存补丁或工具输出。停用目标项目后不再展示关联。关联信息不会加入 AI 请求，不会给其他项目授权或复制对话。
- Git 查漏读取本机状态、工作树、分支和提交信息。提交标题、文件修改时间、暂存栈数量及增删行数仅用于本机展示。收起提醒只在本机 ui.json 保存仓库及改动的摘要哈希。点击复制路径会把目录写入系统剪贴板。程序不会自动提交、推送或拉取。是否已经验收始终由你决定。
- Windows 默认使用 `%LOCALAPPDATA%\Daysill`，EXE 旁有 `portable` 文件时使用同目录的 `data`。macOS 默认使用 `~/Library/Application Support/Daysill`。环境变量 `DAYSILL_DATA_DIR` 优先，请使用绝对路径。不同目录独立保存设置、规则、草稿、本机依据、回顾和发送记录。Windows 的 WebView2 缓存保存在本机，Mac 使用非持久化 WebKit 会话。
- HTTP 密钥加密后存入 `runtime/ai.json`。Windows 使用[当前用户的数据保护机制](https://learn.microsoft.com/dotnet/api/system.security.cryptography.dataprotectionscope)。Mac 使用 AES-GCM 加密，每个数据目录的保护密钥单独存放在用户钥匙串中。移动数据、换电脑或换账户后可能需要重填。清理数据目录不会移除钥匙串里的保护密钥。其他本机文件为明文，可能包含路径、原始提问、代码、备注等，请保存在自己有权使用的私密目录。不要把数据目录提交到仓库或随程序分发。
- 取消授权即停止后续整理，停用项目即停止采集。确认部分项目的预览后，被跳过的项目不保留 AI 授权，需再次勾选并确认才能整理。若全部跳过，原授权和设置保持不变。
- 卸载保留已有数据。清除全部本机记录前，请从托盘退出，确认实际数据目录并按需要备份，再自行清理该目录。不会清理助手自身的原始记录。

## 模型与剪贴板

1. 只有主动选择通道、勾选项目并确认预览后，Daysill 才会将该项目的摘要交给模型。变更目标、模型、来源范围或敏感词表会要求重新确认。首次预览表示今后的范围，新记录会改变实际内容。
2. 默认 09:00 和 18:00 各检查一次。当天错过时在启动或唤醒时补最近一个时段。手动整理也会跳过与上次成功整理相同的项目。每 5 分钟的本机采集不调用模型。
3. 每个获准项目只整理有新增活动的会话，默认取最近 3 个自然日与最近 3 个活跃日的并集，最远 15 天。可选仅今天、近 3 天、近 7 天或近 15 天。更改范围需要重新核对预览；全选只勾选可用项目，不会直接发送。每次最多 16 段，超出时取最近 12 段，另外 4 段优先保留有后续的主线。摘要含序号、项目、分支、相对子目录、首问和本轮诉求日期、最近活动日期、今日提问轮数、本轮诉求、最近实质提问、末轮指示和助手结论摘录。跨天续问可带上本轮新增记录中、授权时段内的近期主题。首问日期按整理范围计算。范围外的原始主题仅可在本机用于辨认事项，不随本轮发出。每个分支附带一次当前 Git 统计（含未设上游时仅本机可见的提交数）及最多 12 条相对路径。会过滤常见的代码块、堆栈、绝对路径、附件清单和凭据，并应用敏感词替换表。完整会话、备注、草稿与原文定位信息不作为请求字段。旧版授权需重新确认。
4. 规则可能漏掉普通文字里的专有名词、行内代码或隐私。请先核对预览，为项目、分支和路径配置敏感词。保密项目建议保持仅本地。复制 Prompt 只写到系统剪贴板，可能受系统剪贴板同步设置影响，粘贴前请检查。
5. 在**更多选项 → AI 整理 → 查看发送记录**可检查最近 30 次尝试，也可在 `runtime/outgoing.json` 查看。保存时间、目标、通道与实际请求正文或 CLI 输入，包括连接失败的尝试。不会保存鉴权头、密钥或原文映射。模型输出、每段会话的处理位置和事项依据保存在本机。
6. 今日汇报和接续上下文仅在本机生成，不会额外调用模型。接续草稿只包含选中事项的脱敏摘要，不带手动备注或会话 ID。编辑内容按原样复制，不再执行脱敏，关闭预览后不保存修改。续聊命令包含工具的会话 ID，可带本机完整工作目录，仅供本人使用。复制会写入系统剪贴板，Daysill 不会替你执行命令。
7. HTTP 请求发往你选择的服务，远程地址需要 HTTPS，回环地址可以使用 HTTP。不要把密钥写在地址、模型名称或替换表里。CLI 由你安装并登录，可能额外读取自身配置和发送服务所需信息。这里的日志只能显示 Daysill 交给 CLI 的输入，不能代表 CLI 的完整网络通信。请遵守所在组织和服务提供方的规则。
8. 核对路径后点检查并保存，才会对选中的新通道做版本、命令参数或登录检查。确认授权后，整理内容经标准输入交给所选 CLI。部分 CLI 会保留自己的运行记录，使用个人登录、环境凭据或网络服务。DSH 的隔离配置和 Gemini 的工具限制保存在数据目录的 `runtime/internal-review` 内。工具不可用时不会自行换服务。

## 本地服务与更新

Windows 托盘提示会显示经过替换和过滤的重点标题与收工提醒数。标题可能包含项目名或业务信息，共享屏幕时请留意。托盘不会展示手写备注、草稿或原始对话段落，不为提示另行请求模型。

项目配置成功保存后，晓暮会在同一数据目录保留 `settings.last-good.json`，含项目路径和来源选择。启动时若配置损坏，采集和 AI 整理会暂停。请退出后先备份，再核对目录与授权范围并手动恢复。`runtime/diagnostics.json` 最多保存最近 30 组故障，记录类型、固定原因、次数和时间，不记录命令输出和对话。

窗口后台只监听 `127.0.0.1` 的动态端口。每次启动使用独立令牌，桌面进程通过 WebView2 或 WKWebView 消息交给当前窗口，业务接口读写均需验证。这不能防御已经控制本机账户的程序。

绑定了公开仓库的 Windows 发行版默认每天向 [GitHub Releases](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) 检查一次版本，可在托盘菜单关闭。检查请求不包含工作记录、项目、账户或设备标识。建立网络连接时 GitHub 可见来源 IP 和通用客户端信息。是否打开发布页、下载安装由你决定。未绑定仓库的本地预览版不发起更新请求。

## 对话依据和收尾状态

打开依据时，晓暮按已接入的工作目录、已启用来源、会话文件校验值和消息行号核对原记录。只从对应的用户消息中提取支持的图片和文件引用。附件预览不会额外保存一份原文件，不加入 AI 整理、接续上下文或汇报。对话正文里自行输入的文件名仍可能出现在摘录中。

支持的内嵌图片可在本机查看。文件引用只允许访问已接入目录范围内的普通文件和符合命名规则的 Codex 临时剪贴板图片。文件预览读取当前本机副本，可能与当时版本不同。单张图片上限 6 MiB，文本文件上限 1 MiB，文本最多显示前 64000 个字符。文件内容可能含有隐私，请注意共享屏幕的范围。外部链接不会自动加载。点击「定位」只在资源管理器或 Finder 中选中文件。

「对话已收尾」是根据本机记录和已授权的回顾得出的展示状态。不会替用户写入验收结论，不会修改原会话、仓库或文件。

新的 AI 接续建议会在本机核对其引用是否来自当次脱敏摘要。核对只保留线索编号和字段名，不保存模型返回的引文。缺少本人验收依据的旧建议只作参考，无需补发历史。Codex 选择题的回答在本机提取，内部问题编号不作为工作诉求。

跨会话比对只使用当前项目已勾选来源的本机记录。编号关联和剩余事项在显示时计算，不改写已保存的回顾、验收和暂停状态。关联不会扩展模型请求范围或触发历史补发。停用相关来源后，刷新时将不再使用它的记录做关联。

## English summary

The Windows tray tooltip can display the filtered priority title and a reminder count across projects. The title may still contain business details. Be mindful of screen sharing. No extra model request is made.

Project settings are backed up in `settings.last-good.json` in the same private directory. On a configuration error, collection and model reviews pause until the settings are repaired. A bounded diagnostics file holds up to 30 groups of error categories, counts and timestamps without raw command output.

Resume commands can include an absolute local path and a session ID. Use them only in your own terminal. Changes you make to a handoff or report are copied as typed without another redaction pass.

Opening evidence may re-read the matching local conversation to show user attachments. Preview data, filenames from the attachment list and embedded images are not added to AI requests. File previews use the current local copy. They may contain private details. Remote links and conversation markup do not load external resources.

No sources or models are enabled on first launch. Discovery reads metadata from selected tools. Saving a project enables local collection for that directory. Local records, drafts and logs may contain sensitive material in plain text and remain on disk after removal or uninstall. The HTTP key uses Windows user-scoped encryption or AES-GCM with a separate Keychain key for each macOS data directory. Removing that directory leaves the Keychain item intact.

Workspace discovery checks local Git metadata up to two levels below the chosen folder. Only confirmed repositories are enrolled. Cross-repository links use edit metadata or changed paths. Project IDs, path hashes and evidence types for these links stay local.

AI requires a separate project grant and a preview. It receives short filtered excerpts, project and branch names, relative paths and Git counts. Redaction can miss sensitive information. Review the preview and substitution rules before enabling a provider. Daysill keeps the last 30 submission attempts, including failures. CLI tools have their own settings and network behavior. Copying a prompt uses the system clipboard.

Windows release builds may check GitHub once daily. Disable this in the tray menu. Local previews without a configured repository skip update checks. No update installs automatically. Exit Daysill before backing up or removing the active data directory.
