# Daysill

[简体中文](README.md) · [Privacy](PRIVACY.md#english-summary) · [Third-party notices](THIRD_PARTY_NOTICES.md)

**Pick up where you left off in the morning. Catch loose ends before you sign off.**

Daysill lives in the Windows tray or the Mac menu bar. It brings together your local AI coding sessions, shows what you last asked for and highlights uncommitted work and commits that might need a push. You can use Git checks alone. AI summaries are off by default.

<p>
  <img src="docs/morning-preview.jpg" width="48%" alt="Morning priority from two coding assistants and the next two tasks">
  <img src="docs/evening-preview.jpg" width="48%" alt="Evening Git checks, today's progress and the next task">
</p>

The interface is currently in Simplified Chinese. The Windows screenshots show fictional projects and sample reviews.

The experimental [macOS preview](macos/README.md) targets macOS 14 or later on Apple Silicon (arm64) and Intel (x64). Extract the matching ZIP, copy `Daysill.app` to Applications and look for the horizon icon. This build uses an ad hoc signature and has no Apple notarization. Interactive testing on a Mac is pending.

## Get started

Local mode suggests a priority from your recent conversations and matching Git changes. It separates waiting and finished work from active items. The daily report groups enrolled worktrees by repository, keeps the original goal for follow-ups and labels assistant feedback separately from personal acceptance. Suggestions and reports work without a model.

Codex and Claude Code JSONL sessions can exceed 64 MiB. Daysill skips unchanged files and verifies existing bytes before resuming from the last user turn. The limit for one record is 32 MiB. Other formats retain the 64 MiB file limit. If project settings are unreadable, collection stops. Back up your data and inspect `settings.last-good.json` before manually restoring it.

1. On Windows 10 or 11 x64, run the per-user installer or extract the entire ZIP and open `Daysill.exe`. Node.js is bundled. You need .NET Framework 4.8 and the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/#download-section). Git is optional.
2. On either system, open **项目与来源**, select the assistants whose history you want to read and click **查找会话项目**. For a pasted path, click **添加** to select it. Only checked directories are enrolled when you save. You can also use Git alone.
3. Local mode shows activity in both home views and **全部事项**. Open a card for evidence or progress updates. Manual choices take precedence. Mornings favor important work and personal verification. Evenings favor today's unfinished work and Git changes directly linked to it. Conversation depth and recency help break ties. Editing a merged item preserves its title and references.
4. Click the tray or menu bar icon to toggle the window. Use `Ctrl + Alt + W` on Windows or `⌃⌥W` on Mac. If the shortcut is taken, add `Shift`. Escape dismisses an open dialog or hides the main window. After 60 seconds, Daysill releases the web view if drafts were saved and no unfinished form needs it. Collection continues. Right-click the icon to enable login startup or quit completely.

On Windows, hover over the tray icon for the day's priority and closing reminder count across all projects. Dismissed and older changes are excluded. Right-click for the app version, active shortcut, login startup switch and reconnect action.

An AI preview lists projects it had to skip and the reason. Confirming leaves skipped projects local until you explicitly authorize them again. If all projects are skipped, your previous settings stay in effect.

Confirming a focus or order saves it immediately. Dragging to reorder also saves the change. Daily notes stay in draft until you explicitly save them. In the project and AI permission lists, bulk selection applies to search matches when a filter is active.

After Git identifies enrolled worktrees, their checkboxes are grouped by repository. Each directory keeps its own permission. **全部事项 → 对话已收尾** lists answered questions and work the assistant reports delivering. These items leave the active queue without requiring a second confirmation. A later request can change the assessment. **已验收完成** always means personal acceptance. You can correct an assessment under **更新进展**.

New AI suggestions must cite a matching excerpt from the redacted input. A personal review requires evidence that you intend to do it. Older unsupported review suggestions remain under **全部事项 → 其他记录** without automatically taking the top spot or resending history. Explicitly requested tests that remain unfinished can still appear as work to do.

Within an enrolled project, Daysill compares ticket IDs and named checklist items across selected local histories. **查看依据** shows the relevant later turns. Clear delivery evidence can remove an item from recommendations or narrow it to the remaining IDs. Ambiguous matches are labelled **可能已处理**. Matches do not mark work as personally accepted. Older suggestions without evidence can move to **其他记录** after 72 quiet hours without related Git activity or an unresolved signal.

Evidence displays formatted conversations, expandable messages and supported local attachments. Embedded images and local file previews stay on this computer. An unavailable attachment may appear by name only.

Local collection runs every five minutes. **查找会话项目** finds activity in the last 30 days. **扫描 Git 仓库** checks a chosen folder and two levels of subfolders, stopping at each repository. Both directory enrollment and AI permissions support bulk selection and undo before confirmation. New projects default to 15 days of local history. You can choose 1, 3 or 7 days instead. Existing enrollment dates stay unchanged.

Reviews select up to 16 changed sessions per project. Smart mode combines three calendar days and three active days within the past 15 days. Fixed windows of 1, 3, 7 or 15 calendar days include today. Pick one project to review it on demand. Scheduled reviews still cover all approved projects. The closing view puts Git reminders first. **今日汇报** and **接续上下文** prepare editable, redacted drafts locally. Check your edits before copying. Use **暂不推荐** to dismiss a suggestion. Undo within five seconds or restore it later. **复制续聊** copies a PowerShell (Windows) or zsh (Mac) command with the local session ID and working directory when available. Daysill never runs it.

Selecting a Git root includes its subdirectories, excluding nested repositories, other checkouts and separately configured projects. Work spanning selected repositories can appear under both filters when supported by a successful edit or a reported file path matching a local change. Progress belongs to the original project and review permissions stay separate. **更多选项 → 本机记录** shows each conversation's initial goal and recent substantive request. After upgrading from 0.5.3, use **AI · 确认范围** to preview the expanded scope before resuming AI reviews.

**Git 详情** groups selected worktrees by repository. Refresh all, open a directory or copy its path. Expanded panels show stash counts, commit subjects and tracked line changes relative to HEAD. Closing checks cover conflicts, detached HEAD, changed files and commits ahead of the local upstream snapshot. For branches without an upstream, Daysill checks whether any local remote-tracking branch contains the commits. It never fetches, commits or pushes. Older changes are folded by modification time. Dismissals survive restarts until the changes differ or you restore reminders. Data collection and AI permissions remain separate for each directory.

Core sources are Codex and Claude Code, including desktop sessions in shared local history. Experimental readers cover separate Claude Code desktop transcripts, Antigravity App, IDE and CLI, Cursor, ZCode, OpenCode, Qoder, DeepSeek Harness, Grok Build and Gemini CLI. Check **更多选项 → 项目与来源** and use **检测记录来源** to find new local histories without losing your selection. New sources start unchecked. Changes to the source set require a fresh review preview and authorization.

Desktop history can be used without a CLI. Select independent Antigravity directories separately. Shared ZCode and OpenCode databases are read by project and session. Cursor requires local workspace metadata, composer headers and timestamped messages. Qoder uses IDE transcripts with explicit project paths. A detected directory does not guarantee a compatible history. Unrecognized formats and remote-only sessions may be unavailable. New history readers do not automatically add model providers, attachment previews or resume commands.

## Optional AI summaries

AI is off by default. **复制脱敏 Prompt** copies a filtered prompt for you to review and paste elsewhere. Choose **AI 设置** in the status bar, select projects and confirm the preview. Use **立即整理** to run now. A model request has a 300-second timeout per project. Switching providers preserves local reviews with evidence in the authorized scope. Git changes alone do not trigger another request. Daysill disables automatic updates only for the Antigravity CLI processes it starts. After an external update, choose **核对 CLI** and verify the executable before resuming.

- The [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) channel uses `baseUrl`, `model` and an optional `apiKey`. For [local Ollama](https://docs.ollama.com/api/openai-compatibility), use `http://127.0.0.1:11434/v1`, a locally installed model and an empty key. Remote URLs require HTTPS.
- Open AI settings to discover compatible CLI tools on the application's PATH. **检测整理工具** refreshes the list. Check the executable path before starting a probe. Supported protocols include Codex, Claude Code, Antigravity CLI, Grok Build, DeepSeek Harness and Gemini CLI. Discovery does not test access to a model. DeepSeek Harness uses an isolated headless profile and requires `DEEPSEEK_API_KEY` in the launch environment. Review the [provider conditions](THIRD_PARTY_NOTICES.md#cli-integration-and-redistribution) and account limits. CLI tools can use remote inference. Choosing a history source does not enable inference.
- The default times are 09:00 and 18:00 local time. You can change both. On startup or resume, only the latest missed window of the current day is eligible. Manual and scheduled runs skip unchanged projects. Failures keep previous results and never switch providers automatically.
- Enter one sensitive term or `term=alias` per line in **敏感词替换**. **查看发送记录** shows the last 30 attempts. Review the preview carefully. Keep sensitive projects local if filtering is insufficient.

## Data and updates

An absolute `DAYSILL_DATA_DIR` takes precedence. The default is `%LOCALAPPDATA%\Daysill` on Windows and `~/Library/Application Support/Daysill` on macOS. On Windows only, an empty `portable` file beside the executable selects the adjacent `data` directory. Only one instance can write to a given directory. Close the app before backing up the directory. Uninstalling preserves local records.

`settings.json` stores project choices. An optional `rules.json` maps project IDs to local filters such as `modules`, `topics` and `release_targets`. Do not share your private data directory.

Windows builds linked to a public repository can check GitHub Releases daily. Disable this in the tray menu. You decide whether to download and install an update. Preview builds have no release repository. Check the package origin and SHA-256 before use.

## Build from source

On macOS with Apple Command Line Tools, run `/bin/bash macos/build.sh`. This builds the current architecture into `dist/`. On Windows x64 with PowerShell 7, run `.\desktop\build-preview.ps1 -WorkDir .\build\windows -OutDir .\dist`. Use empty directories. Each script verifies its downloads.

The [GitHub Actions workflow](.github/workflows/build.yml) builds both Mac architectures and Windows x64 on manual dispatch or a `v*` tag. It stores artifacts on the run and does not publish a release.

### Windows with an existing toolchain

Use Windows x64, PowerShell 7, .NET Framework 4.8, an official signed Node.js 24 x64 installation and the matching Node.js LICENSE file. Extract the [WebView2 SDK 1.0.3650.58 NuGet package](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3650.58) with its LICENSE.txt and NOTICE.txt. Packaging also requires [NSIS 3](https://nsis.sourceforge.io/Download). No npm install or other local project is required.

From the source root, substitute the paths to your tools and use empty output directories. Each command works independently.

```powershell
$sdk = 'C:\tools\webview2-1.0.3650.58'
$license = 'C:\tools\node24\LICENSE'
.\desktop\publish-desktop.ps1 -SdkPath $sdk -NodeLicense $license -OutDir .\build\app
.\desktop\package.ps1 -SdkPath $sdk -NodeLicense $license -MakeNSIS 'C:\tools\NSIS\makensis.exe' -WorkDir .\build\package -OutDir .\dist
```

The first script builds a runnable directory. The second creates an installer, ZIP and checksum list from the same payload. Use a separate `DAYSILL_DATA_DIR` for development.

For release builds, `-ReleaseRepo owner/repository` enables update checks and generates [WinGet manifests](https://learn.microsoft.com/windows/package-manager/package/manifest). Tags follow `v` plus the version in `VERSION`. Regenerate hashes and manifests after signing. No script submits or publishes anything. Review [SignPath Foundation eligibility](https://signpath.org/terms) after public distribution.

Original code is licensed under [MIT](LICENSE). See [Contributing](CONTRIBUTING.md). Bundled third-party components retain their own notices.
