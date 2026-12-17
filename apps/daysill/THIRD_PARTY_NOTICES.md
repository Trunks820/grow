# Daysill · Third-party notices

Daysill's original code is offered under the [MIT License](LICENSE). The components below retain their own terms. Their names identify compatible software and do not imply endorsement.

| Component | Use and attribution |
| --- | --- |
| grow-loop / agent-core | Copyright (c) 2026 grow-loop contributors. [Shared CLI code](../../packages/agent-core) handles executable discovery, argument quoting, output, timeouts and cancellation. Includes the [MIT license](vendor/grow-loop/LICENSE). |
| Microsoft.Web.WebView2 1.0.3650.58 | Copyright (c) Microsoft Corporation. The Windows packages contain the Core and WinForms assemblies and the x64 loader. They include `WebView2-LICENSE.txt` and `WebView2-NOTICE.txt` from the [SDK package](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3650.58/License). The [WebView2 Runtime](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution) is installed separately. |
| Node.js 24 | Windows x64 includes `runtime/node.exe` and `runtime/LICENSE`. The Apple Silicon and Intel apps include `Contents/MacOS/node` and `Contents/Resources/runtime/LICENSE`. These files retain the [Node.js 24.19.0 license and bundled notices](https://github.com/nodejs/node/blob/v24.19.0/LICENSE). Offline build kits include the original Node.js archives and their licenses. |
| NSIS 3.12 | Copyright (C) 1999–2026 Contributors. The Windows installer uses the NSIS stub with zlib compression under the [zlib/libpng license](https://nsis.sourceforge.io/License). The compiler is a build tool. |

The Mac build uses system frameworks including AppKit and WebKit. Git, Codex CLI, Claude Code and other supported assistants are optional, separately installed tools. Daysill distributes no AI models, assistant CLI binaries or accounts. Provider agreements continue to apply.

## CLI integration and redistribution

- [Codex non-interactive mode](https://developers.openai.com/codex/noninteractive/) supports scripted execution. Review the [OpenAI terms of use](https://openai.com/policies/terms-of-use/), [service terms](https://openai.com/policies/service-terms/) and the agreement applicable to the account. Each user supplies their own access and remains subject to usage limits.
- [Anthropic's product integration requirements](https://code.claude.com/docs/en/legal-and-compliance) require agreement to its commercial terms for running Claude Code in a product unless otherwise agreed. Distributors must confirm those terms apply and are met before offering this integration. Users install the official unmodified CLI, authenticate through it and pay the provider directly. Daysill does not manage, resell or relay CLI credentials.
- Additional optional integrations call the user's own unmodified tools. See [Antigravity headless mode](https://antigravity.google/docs/cli/headless/), [Antigravity terms](https://antigravity.google/terms/), [Gemini CLI terms and privacy notices](https://geminicli.com/docs/resources/tos-privacy/), [Gemini tool policies](https://geminicli.com/docs/reference/policy-engine/), [DeepSeek Harness headless mode](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/README.md) and [Grok Build headless mode](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/14-headless-mode.md).
- Confirm that you have the rights to redistribute your contributions and bundled components, preserve all required notices and recheck provider terms before publishing a build. The MIT license does not grant authorization to use a provider's service.
