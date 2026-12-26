---
name: grow-loop
description: Harness-agnostic multi-package delivery loop with deterministic state machine, per-tier repair and review budgets with escalation, live CLI probing, cross-pack lesson injection, and redacted evidence packs. Trigger when executing multi-pack feature delivery, running a controlled implement-verify-review-commit loop, or handing off delivery state across AI coding harnesses (Codex, Antigravity, Claude Code, DeepSeek Harness, Cursor).
---

# grow-loop — Harness-Agnostic Multi-Package Delivery Loop

You are the coordinator. Start only for authorized delivery. A grow-me plan or manifest alone grants no permission to start. The zero-dependency CLI owns state, limits, gates, lessons, and evidence. Use its state directory under `~/.grow/workspaces/` or resume an existing `.loop/` or custom `--state-dir` in place. Run `grow-loop next` to enter each package. Prefer one `run-pack` after preview (Step 2). It drives transitions internally. For manual steps use `next` after each transition. Handle `NEEDS_FILL` and brief warnings in Step 1, pauses via [Human Gates](#human-gates), and stop on `ABORTED`. See [Loop Rules](docs/LOOP-RULES.md).

Run `node "<this-skill-dir>/bin/grow-loop.mjs" <command> [flags]`, or `grow-loop` after `npm link` (Node.js 18+, no npm packages). Pass the same `--repo` and `--state-dir` for workspace commands. `grow-loop --help` lists every flag.

## Mandatory Security & Governance Red Lines

Inside the loop you may read code, edit files in the current repo or worktree, run safe local builds and tests, and dispatch configured executors. Only stage or commit files with explicit permission. Ask the human first before:

- `git push`, PR creation, tag push, or merging or rebasing into shared branches
- Deployment, database writes or migrations, or external API side effects
- Editing global or home configs (`~/.codex/`, `~/.claude/`, `~/.dsh/`, shell profiles)
- Installing unapproved system packages or changing host security or sandbox settings

Never read, copy, or cache credentials, and never switch accounts. Login, quota, permission, and timeout failures pause for the human. Never replay a submitted, timed-out, or partially completed task. [Adapter red lines](docs/ADAPTER-SPEC.md#2-five-zero-custody-auth-red-lines)

## Human Gates

Once the user has authorized the delivery, keep advancing ready packages. Do not request an extra start confirmation between packages. Never answer an unresolved decision on the user's behalf. For older text-only questions, gather the facts first and point out which packages share the issue. Apply an earlier answer only if the user explicitly covered them. Do not infer permission from similar wording.

When `next` returns `PAUSE_FOR_HUMAN`, the decision belongs to the human. This includes a review trade-off at `CHOICE_NEEDED` (「要你定」).

1. Use the `question` in the current `next` receipt. Run `grow-loop status --format shell` only if it is missing or the state may have changed. Check first for an explicit standing authorization that covers this exact action and scope (step 3). Otherwise paste the `question` body verbatim with its options and line breaks, then wait. For legacy handoffs, list any other affected package IDs alongside the original question so the person can answer once for all named packages.
2. Submit the human's choice with `grow-loop answer --question <id> --option <id> --text "<the human's exact words>"`. The `resume_hint` from `next` (`grow-loop resume --action <action> --decision "<the human's exact words>"`) does the same.
3. Never supply your own judgment or a summary in `--text`. An executor's reply cannot authorize a decision. If the human explicitly authorized the same action for the current package, quote their exact words as a standing authorization and continue without asking again. Never extend a requirement answer to an external operation, broader scope or a review override.

A question without options asks you to fill the manifest or resolve a dependency, then run `next`. [Question contract](docs/SHELL-API.md#中文问题)

## Choose the tools

Existing workspace routes count as chosen. For new or changed roles, check `grow-loop agents available`. Exclude `current_host` and `implementation_only` from reviewer choices. Ask only about unchosen or incompatible roles, showing tool names only. Never assume the sole candidate is selected. Apply the person's choices with `grow-loop use`. Include the named reviewer when assigning the same tool to both roles, even if previously selected. If the host is not identified, confirm it with the user and pass `--host <tool>` to both `use` and `dispatch --stage review`.

- Never pick a vendor, switch tools silently, act as the reviewer yourself, or change a route while investigating a failure.
- Never register or start a program only because a manifest or discovery result names it.
- Honor explicit role choices without another confirmation. An unused fallback can review a package. Naming a developer as `--reviewer` selects a separate reviewer with a fresh read-only session if that tool contributed. Never select the current host, `self` or an alias. A request for independent cross-model review still requires distinct models.
- Example under AGY: `grow-loop use --tier1 agy --tier2 codex --reviewer codex`. Apply the requested `model` and `reasoning_effort` to `local-codex` and `local-codex-reviewer` separately in the workspace. Check per-stage overrides and supported values. Never change global settings or assume a default matches a named model. Report `review_mode: same_tool` as 同工具新会话只读复核. It does not establish model independence.
- Keep the user's routing and review budgets. Suggest a tier or effort change only after comparing similar packages in `report`.
- Set `review.mode` to `none` only if the user explicitly chooses to skip review.

To pick a reviewer before any workspace exists, follow [local reviewer selection](docs/ADAPTER-SPEC.md#local-reviewer-selection). Hand-written executors and registered ACP tools are described in [executor instances](docs/ADAPTER-SPEC.md#1-executor-instances).

## Coordinator Execution Protocol (Mode A)

Keep production runs, paid replays, and deployment outside the loop. When such a package is done outside, run `grow-loop record external --pack <ID> --note "<what was completed outside the loop>"`.

### Step 0 — Prepare the workspace

```sh
grow-loop init --manifest delivery.json --profile standard-test   # or --handoff task.manifest.json
grow-loop import --handoff followup.json --reason "Append the approved follow-up packages"
```

With Grow Me, use the original `task.manifest.json` in the plan directory. The CLI publishes `task.loop.html` there on state changes. For an older workspace or a missing progress file, use `grow-loop progress --handoff <original-task.manifest.json>` in the same workspace. Never edit the frozen plan to report progress.

For human checks, use `grow-loop record accept --pack W4 --check AC4 --passed --human "<exact user words>"` only after the user explicitly reports that result for that delivery. Use `--failed` for an observed failure or `--blocked` for an explicit blocker. Leave untested items open. If the intended checks are ambiguous, ask only which ones. Never infer a verdict from tests, a commit, a release approval or silence. Never supply your own words. Avoid sensitive quotes. Record each item separately, including after completion. This grants no permission to rework, submit, push or deploy.

Set the [verification commands](docs/UPSTREAM-BRIDGE.md#verification-settings). Reuse applicable package commands or project settings. If missing, inspect VERIFY.md, AGENTS.md, README and the relevant build or test scripts. Resolve technical facts yourself, including fields in `NEEDS_FILL` that follow from the approved plan. Missing documentation alone does not require a human decision. Keep the agreed coverage and checker. Ask only when a decision, permission or genuinely missing prerequisite prevents safe progress. Never run an unauthorized external operation or report unverified work as passed.

Check the current package's non-human criteria in `next`. Prepare known gaps in samples, environment and permissions early. Follow the profile's test policy. Neither `checker: ai` nor “测试环境” requires deployment or new tests. Use approved local dependencies where suitable. Keep explicit deployment targets and stages. Before writes confirm the target, migrations, fixtures and permissions. Build or review alone cannot establish runtime behavior.

Run `grow-loop probe --routed` for local readiness. Check each role's sandbox, child processes and approvals using existing records or authorized read-only checks in its actual context. Leave unknowns for the first normal dispatch. Never spend an extra turn, change permissions or bypass a denial to probe. Briefly report relevant access and limits once and continue. Reuse confirmed limits until context changes. Flag coordinator-only checks in the brief. Resolve reviewer issues before review. If `verification.baseline` is configured, run `grow-loop verify --record-baseline` before the first package.

Tool access never authorizes an operation. Ask explicitly before sensitive actions, including writes through an application or a verification command. Record them in the relevant package's `external_effects` before dispatch. Reuse only an explicit approval covering the same action, target, environment and scope. Keep the original words or selected option. Never infer approval from a startup notice or a recommendation. Keep one-off writes out of automatic verification and retries.

### Step 1 — Confirm scope, constraints, and package brief

Reuse the goal, confirmed decisions, and acceptance criteria from Grow Me or the existing manifest. Inspect only the code needed to close actual gaps—pinning the landing point, authorized `scope_files`, hard constraints (confirmed API contracts, lock order, behaviors to preserve), and `external_effects`—and stop there. Do not pre-write a full implementation plan or prescribe internal queries or code steps.

Fill these optional fields in the workspace manifest (`manifest.json` in the state directory) only when concrete facts apply; empty fields are omitted from briefs and raise no warning:

| Task brief | Manifest field | What to write |
| --- | --- | --- |
| 避坑提示 | `pitfalls` | Known high-impact traps or hard technical constraints (such as confirmed API contracts or lock order), not step-by-step implementation plans. |
| 要一起改的文件 | `co_change_files` | Verified companion files that must change together. Out-of-scope checks treat `co_change_files` together with `scope_files` as authorized scope, so never copy speculative scan candidates here; keep primary paths in `scope_files` and leave uncertain files out. |
| 要保住的旧行为 | `preserve_behaviors` | Existing behavior or contracts the implementer and review rounds must preserve. |

Copy approved decisions verbatim into `decisions`. Acknowledge your own field edits with `grow-loop manifest-ack --reason "<what you filled>"`. A change to a package's goal, scope, or acceptance needs the human's approval first; record their words with `grow-loop manifest-ack --reason "<the human's words>"`. An acceptance criterion without steps, a visible result, or evidence must be rewritten this way before dispatch. [Manifest fields](docs/UPSTREAM-BRIDGE.md#fill-the-required-fields)

### Step 2 — Read the next action and dispatch implementation

```sh
grow-loop dispatch --stage implement --dry-run
grow-loop run-pack --pack <active-id>
```

Check the preview and authorization. Follow `next_command` with the original `reuse_flags` (`--repo`, `--state-dir`, `--host`). Wait on one `run-pack` process through budgeted repairs. Use `status --brief` to check progress. Never interleave `next`, `dispatch` or `verify`. If automation is unavailable, inspect the stop or use the manual path.

Within the authorized scope, the developer chooses the implementation, corrects technical assumptions against actual code, traces real impact across old and new entries, shared data, and state (including indirect paths and read-only out-of-scope callers), and verifies with actual results under the exact stated conditions, including combined scenarios. Business decisions, acceptance criteria, behaviors to preserve, confirmed contracts or lock order, and external-effect red lines remain fixed; genuine out-of-scope edits pause through the existing gate. Loop runs configured commands. Reuse traceable results. The coordinator fills only unavailable evidence gaps and leaves verdicts to an independent reviewer in a separate read-only session, judging by business results and contracts rather than demanding rework when internal code differs from a suggestion.

Prefer a foreground wait. If the host backgrounds the command, keep its handle and wait on that same job in bounded intervals. Check for completion after each wait and consume its exit status and receipt immediately. Do not end the turn assuming a notification will wake you. On lost contact, timeout or return to the task, check the original job, `grow-loop status --format shell`, latest run logs and actual diff first. A wait timeout alone does not mean dispatch stopped. Keep waiting if live. If finished, reconcile the recorded transition and continue only the pending step. If uncertain, stop before resubmitting or repeating any write.

- On `READY_TO_COMMIT` inspect the receipt, actual diff and evidence, mention outstanding human checks, then follow Steps 5–8. Never commit without permission. No next package starts automatically.
- On `PAUSE_FOR_HUMAN` follow Human Gates. For `CHECK_VERIFICATION` read the logs before repair. For `EVIDENCE_INCOMPLETE` collect evidence as in Step 3 without dispatching a developer. Missing evidence is never a pass.
- For other stops inspect the receipt and refresh status. Use the manual steps for `self`, a host unable to keep the process alive, custom tasks, explicit sessions, or requested stepwise control. Manual implementation uses `grow-loop dispatch --stage implement`. After interruption inspect the recorded run and partial work before any continuation. Never automatically replay. Repairs and closure reviews may reuse their respective sessions. A reviewer who also developed this package always starts a fresh read-only session. Handle packages with external effects manually and never replay sensitive actions. Keep implementation separate from review. Use `--fresh` on both preview and dispatch for an explicitly fresh start.

With `self`, start timing with `grow-loop dispatch --stage implement` before doing or delegating the work. A dry run only previews the brief. Write the three completion sections (`## 原因`, `## 怎么解决的`, `## 怎么验证的`) to a file, and run `grow-loop record implement --passed --summary "<summary>" --note-file <file>`, or record `--failed --summary "<reason>"`, `--blocked "<reason>"`, or `--infra-error <code>`. Choose exactly one result. Use `--report` only for review. On argument rejection correct the recording command without repeating the work.

Some gates need your work before the answer. When the human resolves `EXECUTOR_BLOCKED` by allowing files outside the scope, first run `grow-loop pack scope --id <ID> --add <file> --reason "<the human's words>"`. For `INFRA_BLOCKED`, fix the environment with the human, such as an executable moved by an update.

For ordinary chat updates paste only `grow-loop report --brief`. Do not narrate each retry or repeat unchanged progress. Use the full `grow-loop report` only on request. Never invent counts. At a human gate show the exact question and options from Human Gates instead of another progress dump.

### Step 3 — Run verification before review

On the manual path run `grow-loop verify` and read the logs before any repair. For an environment failure, run `grow-loop verify --mark-env "<reason>"` before the repair dispatch. Record failures found outside the commands with `grow-loop record verify --failed --summary "<reason>"`. Use `grow-loop record verify --passed --allow-self-report` only when the human accepted a manual check. Never weaken checks or hide errors to pass verification.

For `EVIDENCE_INCOMPLETE`, check logs and fill only authorized gaps. Never replay writes or request available records again. Outside the worktree write one line per item, e.g. `AC2：条件、观察、脱敏记录位置`. Use `grow-loop record evidence --note-file <file>` in batches on the same snapshot. For missing access, samples or environment write `AC3：待补证 原因`. Only actual failures use `grow-loop record verify --failed --summary "<reason>"`. Repair blocking findings first and reuse the developer's new evidence.

Follow the receipt. Resolve snapshot errors before retrying registration. For a changed tree check safety before reverifying. Once complete, preview `grow-loop dispatch --stage review --dry-run` before automatic continuation. At the review limit, `recheck` grants one independent review only.

### Step 4 — Close the package with read-only review

On the manual path run `grow-loop dispatch --stage review` only after checking the evidence. On a successful review inspect the actual diff and receipt before considering a commit.

- Never write the review yourself; a report recorded as `self` is refused.
- On `review_report_invalid`, inspect the original report and errors before any further dispatch. Do not restart the whole review or change the reviewer's judgment. Only the exact titles in the brief's `prior` example belong there. Acceptance gaps go in `acceptance` only.
- Where manual recording is permitted, save the reviewer's own missing or corrected report and use `grow-loop record review --report <report.md> --reviewer <instance>`. For dispatch-only reviews preserve the required read-only provenance. If a valid result cannot be recovered, explain the blocker before any new paid review. Never substitute a manual record for a required dispatch.
- If a blocking finding is plainly wrong, withdraw it before the repair dispatch with `grow-loop review withdraw --finding <n> --reason "<why>"` plus `--missing-locator` or `--diff-quote <file>`.

[Review rules](docs/LOOP-RULES.md#4-closing-review)

### Step 5 — Keep the lesson book

Project cards are private to this project by default. Respect an existing `loop-lessons/` or configured project directory. Only include team cards in an authorized commit after inspecting the diff. Never copy private cards into the repository automatically. When the human says to remember something (「记住」「记下来」), run `grow-loop lesson add --title "<什么情况>" --do "<要怎么做>" --why "<为什么>" --files "<patterns>" --human "<their words>"`. Share a card listed under 「等你点头共用」 only after the human agrees, with `grow-loop lesson share --id <ID> --human "<their words>"`. [Rules](docs/LOOP-RULES.md#5-lessons)

### Step 6 — Apply approved changes during the loop

Core ideas are optional. Never request them, recite them, or ask for reconfirmation before starting. Use confirmed ideas inside briefs. When the human changes them, have grow-me export the update, then run `grow-loop ideas --handoff <task.manifest.json> --reason "<their words>"`. For a changed version, mention the new version from the command receipt and any older packages from the short report once. Do not paste the old or new text. Check old packages against the actual change. Version differences alone do not require rework or a decision. Bring specific conflicts or unresolved choices to the human with evidence before changing scope. After approval use `pack insert`, `pack tier`, or `pack scope`. Send a finding to a later package with `forward`, and track out-of-scope work with `todo add`. [Examples](README.md#中途改动)

### Step 7 — Check external commits before local closure

If an outside commit touches this package's files or a completed package's files, the package pauses at `EXTERNAL_COMMIT`. Show the commits and overlapping files and follow [Human Gates](#human-gates).

### Step 8 — Commit locally and generate evidence

At `COMMIT`, inspect `stray_files` and the diff, and move reports or drafts to the artifact directory in the brief. Stage the package files explicitly, commit, and run `grow-loop record commit --from-git`. If it rejects out-of-scope files, remove them from the commit and record again, or ask the human to expand the scope.

At `COMPLETED`, use `grow-loop report` and `grow-loop evidence` to reconcile the agreed journey with the actual release and the claims you will make. Check the entry, role changes, final effect and preserved behavior across packages, including older plans without a final flag. Reuse compatible evidence, investigate only gaps, and never replay writes. Report blocked, stale, failed or manual checks separately. Package completion alone does not establish end-to-end success. Check that `scanHits` is empty before sharing `evidence.md`. Leave human checks open until reported. The CLI manages eligible dispatch logs automatically.
