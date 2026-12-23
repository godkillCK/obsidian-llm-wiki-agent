# LLM Wiki Agent for Obsidian
## 按平台自动摄入 Inbox（v0.4.0）

1. 在设置初始化 Wiki，配置模型和 API Key。每台设备单独开启「本机自动摄入」，默认关闭。开启即允许发送本平台 Inbox 里的 Markdown 和相关 Wiki 上下文到配置的模型，自动直接修改 wiki/，无需确认。升级后原来已开启的设备也会直接写入。
2. 用命令「新建本平台 Inbox 笔记」，或直接把写好的 Markdown 放进设置显示的目录。平台取值为 iphone、ipad、android、macos、windows、linux。无需设备 ID。公共目录及其他平台的文件不会触发本机任务。不支持的平台不开启队列。
3. 例如 iPhone 处理 raw/inbox/iphone/，Mac 处理 raw/inbox/macos/。默认只处理非空 .md 文件，可另开原件直传。网页链接不会自动抓取。笔记静置约 5 秒以上后可能开始处理，长文建议写完再移入。
4. 启动、回前台和每 10 秒补扫，按平台串行调用 wiki-ingest。队列记录保存在 .agents/queue/平台/SHA256.json。同平台同内容完成后跳过，原文保留在原路径以维持引用。正文改变产生新任务。已开始写入的任务中断或被拒绝会保留 review 状态，需要人工复核。写入前失败最多自动重试 3 次，间隔 10、30、120 秒。复核后打开原文执行「复核后重试当前 Inbox 笔记」。没有后台常驻或跨端锁。
5. 换机时停用旧机自动摄入，确认原文和隐藏队列已同步，配置新机密钥并开启本机开关。每个平台只在一个实例启用。转移待处理任务时先暂停原平台，等正在执行的任务结束并核对是否有部分写入，再用 Obsidian 将原文件移到目标平台 Inbox。两端队列独立，转移完成过的资料可能重复摄入。不同平台编辑相同的 Wiki 文件仍可能出现 iCloud 冲突。


面向 iOS / Android / Desktop 的轻量型知识库 Agent。以 Pi Agent Core 驱动真实工具调用循环，用 Obsidian Vault API 在本地读写 Markdown，iCloud 仅负责同步；除模型 API 外，不需要部署远程服务、MCP、Node Runtime 或 CLI。

> v0.8.0。已用模拟 Vault 和模拟模型 API 验证 Agent loop；尚未在 iPhone / iPad 真机或真实第三方模型端点测试。

## 安装

要求 Obsidian >= 1.11.4（使用 SecretStorage）。开发环境 Node.js >= 22.19，npm。

```sh
git clone https://github.com/godkillCK/obsidian-llm-wiki-agent.git
cd obsidian-llm-wiki-agent
npm ci
npm run check
npm run package
```

复制 `dist/llm-wiki-agent/` 整个目录到 Vault 的 `.obsidian/plugins/` 下。无需构建时，也可直接下载仓库根目录中已构建的 `main.js`、`manifest.json`、`styles.css`，放入同一插件目录。

在桌面用 iCloud Drive 的同一 Vault 安装后，等待同步到 iPhone，然后在 Obsidian 设置 → 第三方插件中开启 LLM Wiki Agent。注意确认 Vault 的隐藏配置目录确实同步；未同步时需手动导入插件文件。无需保持 Mac 在线。插件还未上架社区市场。

1. 设置 → LLM Wiki Agent：填入 Base URL（以 /v1 结尾或等效路径）、API Key、支持工具调用的模型 ID 和对应上下文窗口。
2. 点击「初始化」；只创建缺失的目录、Wiki 文档与 .agents/skills 内置工作流，不覆盖已有文件。
3. 打开「LLM Wiki Agent」聊天标签，选择 Skill（或自动选择/只读），开始任务。

API 使用 OpenAI **Chat Completions** 兼容协议、非流式 HTTP，通过 Obsidian requestUrl 直连。适合支持标准 function calling 的 API / 网关。Base URL 例如 `https://api.openai.com/v1`；不要附加 `/chat/completions`。API Key 存在 Obsidian SecretStorage，不保存在插件 data.json。非 HTTPS 端点只允许本机环回地址。API Key 不会提交至仓库；所读资料会发送至已配置的模型服务。

## 聊天入口和移动端编辑（v0.2.1）

### PC / Mac

启用插件后，打开聊天有四种方式：

- 左侧 Ribbon 的书本图标「打开 LLM Wiki Agent」。
- 底部状态栏的「LLM Wiki」。
- 命令面板（Windows/Linux: Ctrl+P，macOS: Cmd+P），搜索 LLM Wiki Agent。
- 设置 → LLM Wiki Agent →「打开 LLM Wiki」，关闭设置后查看聊天。

首次打开会创建主工作区标签，不覆盖已有笔记；已有聊天则直接聚焦，保留当前会话。如果桌面上完全看不到插件设置或命令，确认桌面 Obsidian 版本至少为 1.11.4、打开的是同一个 Vault，且 `.obsidian/plugins/llm-wiki-agent/` 中有三个插件文件并已在第三方插件中启用。iCloud 同步文件并不保证每个设备的插件启用状态相同。

### iOS / Android

点击聊天底部输入框进入全屏消息编辑器。编辑器监听 VisualViewport 的 resize/scroll（不支持时使用窗口尺寸），键盘弹出后按实际可见高度重新布局。上方的「完成」及「发送」按钮不占用键盘下方空间；完成、系统返回或关闭都会保留草稿，只有点击发送才提交。桌面端仍保留普通行内输入。新打开的聊天位于主工作区标签。

全屏编辑、键盘导致的视口高度及偏移变化、桌面入口注册和会话复用已通过模拟 DOM / Workspace 自动化测试。实际 iOS、Android 和 Electron 客户端需要进一步真机验证。

## Wiki 结构

```text
Vault/
├── AGENTS.md           # 人维护的 Schema
├── CLAUDE.md           # 可选的 AGENTS.md 桥接文件
├── .agents/skills/     # 唯一 Skill 源：Codex 与移动端共享
│   ├── wiki-query/SKILL.md
│   ├── wiki-ingest/SKILL.md
│   ├── wiki-synthesize/SKILL.md
│   ├── wiki-lint/SKILL.md
│   └── wiki-index/      # SKILL.md 和独立 scripts/index.mjs
├── .agents/indexes/     # 跨端共享的派生数据
├── raw/                # 原始证据，只读
│   ├── articles/
│   ├── documents/
│   ├── conversations/
│   ├── notes/
│   └── assets/
└── wiki/
    ├── index.md
    ├── overview.md
    ├── log.md          # 仅追加
    ├── concepts/
    ├── entities/
    ├── topics/
    ├── sources/
    └── syntheses/
```

知识页以 YAML Frontmatter（type、status、aliases、created、updated、sources）和 Obsidian 双链组织。原始来源不可覆盖，未知结论用 draft。AGENTS.md 可以由人自定义，不能越过插件硬编码权限。初始化不会从空白创建虚假的知识页。

| 模式 | 示例任务 | 权限 |
|---|---|---|
| Query | 根据现有知识，解释 Pi Agent 和 Agent Harness 的区别 | 只读 |
| Ingest | 摄入 raw/articles/ 下新文章，去重、关联、更新索引和日志 | 直接写入 |
| Synthesize | 综合已有知识，沉淀多 Agent 编排架构设计 | 直接写入 |
| Lint | 检查断链、孤立、缺失来源和语义冲突，提供修复计划 | 只读 |

每次切换 Skill、刷新 Skills 或点击「新会话」都开启新会话；旧会话自动保存在 Vault，点击「历史会话」重新打开。可以引用当前笔记；笔记引用点击后在 Obsidian 打开。单次任务默认最多 24 个工具调用；达到上限停止，不保证继续生成最终总结。编辑通过 Vault.process 比对读取时的完整内容；审核期间文件被修改则拒绝。不会调用删除、移动、Shell 或开放式网络工具。不同设备并发修改同一文件仍可能产生 iCloud 冲突，建议避免并发编辑，定期独立备份。

## 本地会话（v0.3.0）

```text
Vault/
├── .agents/
│   ├── skills/
│   └── sessions/
│       ├── <session-id>.jsonl
│       └── <session-id>.jsonl
└── raw/
    └── conversations/       # 仅在用户明确导出时写入
```

- 首次发送时创建会话，自动记录用户消息、模型回复、工具调用参数、工具结果及任务结束状态。不需要数据库、桌面常驻进程或自建服务。
- 点击「历史会话」查看、打开、继续、重命名、删除（可恢复归档）或导出 Markdown。管理当前会话前先点击「新会话」。导出不覆盖已有原文；完整工具结果保留在 JSONL，Markdown 导出包含对话文本和工具执行状态。
- 重启插件后可手动恢复历史。突然退出、停止或达到工具步数/输出限制会被识别为未完成任务；恢复时只加载合法的历史 tool-call/result 批次，不自动执行未完成的工具调用。点击「继续中断任务」才发起新的模型请求，可写工作流直接写入。
- 历史按用户轮次提取问题、回答和路径摘要，超限再按整轮裁剪，不修改磁盘日志，也不额外调用 LLM 生成摘要。当前轮本身超过预算时仍需缩小任务范围。
- 日志以追加记录形式保存，通过 Obsidian adapter.process 检查本地文件内容变化。日志写入失败则停止后续工具执行。每个会话独立文件，列表现场派生，不维护易冲突的共享索引。单会话字符上限为 8 Mi；达到上限请开启新会话。
- 如果 Vault 位于 iCloud Drive，且隐藏目录已实际同步，可在 Mac/iPhone/iPad 的同一 Vault 打开记录。iCloud 不提供全局事务锁，**不要同时在不同设备继续同一个会话**；先停止原设备，等待同步完成后再恢复。未进行真机 iCloud 同步验证。
- **隐私**：日志为明文，可能包含笔记摘录、工具参数及聊天中的敏感资料。配置的 API Key 仍在 SecretStorage；日志对已知 API Key 的文本值脱敏，但无法识别任意密码或其他密钥。归档并非物理删除。不要把实际 Vault 会话提交到公共代码仓库。

## Skills：同一份文件，移动端和 Coding Agent 共用

采用标准 Agent Skills 格式，**唯一源目录为 Vault 根目录的 `.agents/skills/`（复数）**。这是 Codex 官方项目级目录，不使用 `.agent/` 或 `.codex/skills/`，也不维护多份副本。

### 从 v0.1.0 升级

替换插件目录中的 main.js、manifest.json 与 styles.css，再重新启用插件。到设置点击「安装 Skills」，只补齐缺失的五个 Skill；若需要生成 CLAUDE.md，可点击「初始化」。现有 AGENTS.md、CLAUDE.md、raw、wiki 和已编辑过的 SKILL.md 保留不变。

### Obsidian 移动端

- 通过 Vault adapter 读取普通 Vault 索引看不到的隐藏目录；只扫描 `.agents/skills/<name>/SKILL.md`。
- 在下拉列表显式选中 Skill，加载其正文；没有安装的内置 Skill 可在内存中回退，安装后优先使用 Vault 文件。
- 「自动选择」仅提供名称和描述（渐进披露），模型调用 `load_skill` 按需读取正文，始终只读。需要摄入或综合写入时，显式选择相应可写 Skill。
- 选择「刷新 Skills」重新读取 Markdown 文件并开始新会话；每次发送重新读取当前 Skill；历史只读会话不会因 Skill 文件变化而自动升级为可写权限。
- 支持从已加载/选择的 Skill 按需读取 `references/**/*.md`。只读文本，不执行 scripts、shell、hooks、MCP、插件安装或其他 Agent 的专有扩展。
- 无效 YAML、目录名不匹配、超长 Skill 会在 UI 显示提示并跳过。最多扫描 100 个额外 Skill 以及五个内置名称。

自定义 Skill 示例（保存为 `.agents/skills/wiki-review/SKILL.md`）：

```markdown
---
name: wiki-review
description: 检查我最近沉淀的知识及其来源，输出审核意见。
metadata:
  wiki-access: read
---

# Wiki Review

1. 阅读 AGENTS.md 和 wiki/index.md。
2. 检查近期更新的知识及证据链接。
3. 生成带笔记路径的审核意见，不修改文件。
```

`name` 必须与目录名一致（小写字母、数字、连字符，最长 64 字符），`description` 必填。自定义 Skill 默认为只读；只有配置 `metadata.wiki-access: write` 且在插件 UI **显式选择**该 Skill 时才开放 wiki/ 写工具。wiki-query / wiki-lint / wiki-index 在插件对话中只读。原始资料、规则文件和 Skill 文件不能通过 Agent Vault 工具修改。该 metadata 是本插件扩展，并不是 Codex / Claude Code 权限配置。

### Mac：Codex

在 iCloud 同步后的 Vault 根目录打开终端，直接运行：

```sh
codex
```

输入 `$wiki-ingest` 或 `$wiki-query`，也可以自然语言指定 Skill。Codex 会发现项目级 `.agents/skills`；如未出现，确保 iCloud 已同步并重新启动会话。不要将 Vault 的原始资料擅自上传到 Git 仓库。

### Mac：Claude Code

初始化只创建缺失的 CLAUDE.md（包含 `@AGENTS.md` 和共享目录说明）。Claude Code 原生项目 Skill 目录仍是 `.claude/skills/`。如果希望直接使用 `/wiki-ingest` 等命令，在 Vault 根目录执行一次下面命令，为每个共享 Skill 建立相对链接；不要复制正文，不会覆盖已有文件或链接：

```sh
mkdir -p .claude/skills
for skill in .agents/skills/*; do
  [ -f "$skill/SKILL.md" ] || continue
  name="${skill##*/}"
  target=".claude/skills/$name"
  if [ ! -e "$target" ] && [ ! -L "$target" ]; then
    ln -s "../../.agents/skills/$name" "$target"
  else
    printf '保留已有路径：%s\n' "$target"
  fi
done
claude
```

新增 Skill 时可以重复执行命令。链接仅是 Mac 端可选兼容层；插件不创建也不读取 .claude/skills，不依赖链接在 iCloud 上同步。也可以不建立链接，直接告诉 Claude Code 读取 `.agents/skills/wiki-ingest/SKILL.md`。若 CLAUDE.md 已存在，请手动合并 AGENTS.md 引用与共享目录说明。

桌面 Codex / Claude Code 的实际文件读写取决于各自沙箱、工具和审批规则，Obsidian 插件的硬编码权限不会传递到其他客户端。

### 官方规范

- [Codex Skills](https://developers.openai.com/codex/skills)
- [Claude Code Skills](https://code.claude.com/docs/en/skills)

## 实现架构

```mermaid
flowchart TD
    UI[Obsidian ItemView] --> A[Pi Agent Core]
    MODE[Wiki Workflow + AGENTS.md] --> A
    A --> P[OpenAI-compatible transport via requestUrl]
    P --> LLM[配置的 LLM API]
    A --> T[Typed Vault tools]
    T --> G[Path and write guards]
    G --> V[Vault API / iCloud Drive]
```

- `src/wiki-policy.ts`: 三层结构、初始化模板、全局 system prompt。
- `templates/vault/.agents/skills/`: 五个可移植的 Skill Markdown 源文件。
- `src/skills.ts`: YAML 元数据、发现、安全路径、安装、引用。
- `src/skill-tools.ts`: 渐进披露、按需加载 Skill 与引用。
- `src/obsidian-skills.ts`: 隐藏目录的受限 Vault adapter。
- `src/agent.ts`: Pi Core Agent、真实 tool loop、步数限制、事件处理、取消。
- `src/provider.ts`: 自定义 OpenAI Chat Completions transport，保留 Pi transcript / tool-result 语义。
- `src/vault.ts`: 纯领域文件端口、白名单、写入条件、CAS 精确编辑和确定性 lint。
- `src/obsidian-vault.ts`: Vault API 适配器。
- `src/tools.ts`: TypeBox 工具 Schema，读写权限因模式变化。
- `src/view.ts`: 聊天 UI、执行状态、确认弹窗。
- `src/session.ts` / `src/obsidian-sessions.ts`: JSONL 会话日志、快照比较、历史恢复与独立受限存储。
- `src/session-modal.ts`: 历史会话及导出管理。
- `tests/session.test.ts`: 日志恢复、工具安全、冲突与上下文裁剪测试。
- `src/composer-modal.ts` / `src/viewport.ts`: 移动端全屏消息编辑与可视视口适配。
- `src/entry.ts`: 主工作区聊天入口及已有会话复用。
- `src/pi-browser.ts`: 仅在 esbuild 时暴露 Pi AI 的真实浏览器安全模块，剔除 Node SDK / CLI / catalog；不是重写 Pi loop。
- `tests/wiki.test.ts`: 无 Obsidian 环境的单元和真实 Pi Agent 集成测试。
- `tests/ui.test.ts`: 模拟 Obsidian DOM 和 Workspace 的全屏编辑、入口与视口回归测试。

## 工具

| 工具 | 功能 |
|---|---|
| load_skill | 自动模式读取选中 Skill 的 Markdown 指令 |
| read_skill_reference | 读取已选中/加载的 Skill 的 references Markdown |
| list_notes | 分页列出 raw/wiki Markdown |
| read_note | 按路径及行范围读取 |
| search_notes | 有界文本/路径搜索 |
| wiki_lint | 断链、同名、缺失来源、过时标记、索引与孤立候选 |
| create_note | 创建 Wiki 页面（直接写入） |
| edit_note | 精确唯一匹配替换（直接写入） |
| append_log | 追加知识变更日志（直接写入） |

## 已知限制

- 无真机测试、真实 API 联调，未上架 Obsidian 社区插件；初次使用前请在测试 Vault 验证。iCloud 隐藏目录同步、Mac CLI 原生 Skill 发现与链接尚未真机验证。
- 全文搜索只覆盖 Markdown。原件可直接附在模型请求中，Word 暂不支持。搜索/检查有 500 文件、内容及返回条数限制；未覆盖全库时不得将结果视为完整。Lint 仅启发式判断缺失属性和链接，不自动认定语义冲突。
- 暂不支持 Anthropic Messages 原生协议、OpenAI Responses、SSE/token streaming、OAuth、后台持续执行、多 Agent。模型须兼容标准非流式 Chat Completions function calling。
- 停止会迅速放弃当前模型结果、停止后续操作；Obsidian requestUrl 本身没有 AbortSignal，已经发出的 HTTP 请求可能仍会执行。已经完成的写入不会回滚。
- 不记录 token 价格；使用受限上下文字符预算，具体模型实际 token 消耗以 API 为准。
- 可写工作流直接写入；多文件任务可能部分完成，需要用户复查实际更新和索引。新任务按当前模型配置及 Skill 创建 Agent，恢复时不会自动提升原有只读权限。

## 参考

- [Pi Agent Core](https://github.com/earendil-works/pi/tree/main/packages/agent)
- [LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)
- [Obsidian Plugin API](https://docs.obsidian.md/Plugins/Getting+started/Build+a+plugin)

## 在线升级（v0.5.0 起）

首次手动覆盖插件目录内的 main.js、styles.css 和 manifest.json，保留 data.json，重启 Obsidian。以后打开设置 → LLM Wiki Agent → 检查更新，确认提交并点击安装。私有仓库需输入仅授权本仓库 Contents 只读的 GitHub 令牌，检查后清空输入框，插件不保存令牌。公开仓库可留空。

仅手动访问 GitHub API，信任 godkillCK/obsidian-llm-wiki-agent 的 main 分支。发布时必须提升三段数字版本并一起提交根目录的三个构建文件（每个小于 1 MB）。固定提交并核对 Git blob SHA，未验证作者签名。更新可执行代码前请确认信任该仓库。

等待会话结束和同步完成，只在一台设备安装，保持前台，成功后完全退出并重启 Obsidian。安装前在插件目录下备份三个文件至 backup-版本-时间戳，写入报错会尝试回滚。突然退出、断电及跨设备同步冲突无法保证自动恢复，必要时从备份目录复制这三个文件覆盖并重启。备份可在确认运行正常后手动清理。

## v0.6.0 原件直传

在插件设置中打开「原件直传」（本机默认关闭）。如需自动处理，再开启「本机自动摄入」。两项同时开启时，本平台 Inbox 已有和新增的支持文件都会发送到配置的模型端点，可能产生费用。iPhone 快捷指令只需接收 PDF、图像和文件，直接将快捷指令输入存储在当前库 raw/inbox/iphone/，关闭询问保存位置和覆盖。保持原文件名和扩展名，同名原件请另存。回到 Obsidian 前台等待处理。原件保留原位，不生成中间 Markdown，不做本地解析、OCR 或格式转换。

聊天可在当前消息显式引用一个原件，例如「总结 [[raw/inbox/iphone/报告.pdf]]」。后续需要重新查看原件时再次引用。聊天记录保存路径及模型回答，不保存附件 Base64。不要在聊天中引用不希望发送的文件。图片支持 JPG/JPEG、PNG、WebP、GIF、HEIC、HEIF 后缀，模型能否识别取决于服务商。除下述 DeepSeek 官方接口外，PDF 用 Chat Completions 的 file.file_data，图片用 image_url.url，均为内联 data URL。服务需同时支持对应输入及工具调用。接口可能忽略不支持的附件，请检查结果。单件上限 10 MiB，服务商可能有更低限制。多步 Agent 每次请求会重发原件，写入前的失败也可能自动重试。

## DeepSeek 官方 PDF（v0.6.2）

Base URL 为 https://api.deepseek.com 或 https://api.deepseek.com/v1 时，需另开本机「DeepSeek PDF 解析」。使用支持文件的模型，例如 deepseek-flash。插件保留 10 MiB 限制。PDF 原件上传到 DeepSeek Files，按页收费。默认开启「识别 PDF 中的图片」，rich_layout_recognition 将检测到的图表、照片和示意图结合正文传给模型，可能漏图，图片占用额外输入 Token 和图片数量额度。关闭后下次任务使用 text_recognition 只提取文字。已完成的文档不会自动重新摄入，可在 wiki-ingest 聊天中引用 [[raw/inbox/iphone/报告.pdf]] 要求补充图示信息。文档对话关闭思考模式，同一任务复用 file_id，输入 Token 另计。任务结束尝试删除本次上传，断网或退出可能导致服务端留存，上传超时也可能已计费。原文件不动。第三方网关继续使用原有内联格式。

DeepSeek PDF 任务失败或接口拒绝参数时暂停自动重试。开启自动摄入后打开失败的 PDF，命令面板执行「复核后重试当前 Inbox 笔记」。重跑会重新上传和计费。

## 摄入任务管理（v0.6.3）

设置 → LLM Wiki Agent → 摄入任务管理 → 查看任务，或在命令面板搜索「摄入任务管理」。按本机 Inbox 现有文件显示，点刷新获取新状态。面板在本地读取文件计算内容哈希以匹配任务，打开面板不会调用模型。失败记录新增错误摘要和更新时间，旧记录没有历史错误详情。同内容文件共用一个任务。

可按文件名搜索、按状态筛选、打开原件或单独重试。再次点击确认后才提交。批量重试仅包含当前筛选出的失败任务，按内容去重并复查状态。待复核项可能已经写入部分内容，检查后单独重试。重试可能重新上传和计费。已完成的任务不会重复处理。手动重试清除失败缓存，直接重新校验文件并执行。

## v0.7.0 本地检索、压缩与 Token 用量

- 新工具 wiki_index 在本地按需读取 wiki/ 的 Markdown 知识页，排除根目录下的 index、overview 和 log。首次检索可能触发 iCloud 下载，后续复用内存中的摘要，按修改事件和文件时间、大小更新。重启后按需重建，也可在命令面板使用「重建本地 Wiki 索引」。不会改写已有笔记、导航或 Skill。
- 无参数返回目录及代表性标题，query 按标题、路径、属性和章节摘录匹配中英文关键词，每批最多 6 篇。path 可查目录或指定页面章节，返回起止行号，配合 read_note 精读。摘要取自属性和段落开头，可能漏掉正文深处的内容，可用 search_notes 补查。默认提示优先使用索引，模型决定具体工具调用。
- 单次请求最多保留前 8 轮历史。最近一轮较短且预算充足时完整保留，否则提取问答首尾和访问路径。超限按整轮移除历史，再压缩本轮较早的只读检索结果，保留最新工具批次和调用关系。只处理请求副本，完整记录留在本地，不另调模型。字符预算为 min(300000, 2 × (上下文窗口 − 最大输出))，不含服务端文件解析与图片实际占用。
- 聊天显示本轮输入、输出、缓存命中及会话累计。摄入面板显示任务累计（含重试）。设置 → Token 用量 → 查看用量，或命令面板「查看 Token 用量」汇总已同步会话和队列。依赖模型返回的 usage，缓存命中属于输入，不重复相加。旧摄入、未上报、异常退出或记录缺失可能漏计，PDF 按页费用另算。
- 保留现有参数。需要更长任务时在设置点击「应用预设」切换为 131072 / 8192 / 40。上下文越长，实际费用仍可能越高。

## 会话 Markdown（v0.7.1）

用户消息、模型回复和重新打开的历史会话使用 Obsidian MarkdownRenderer.render 渲染，点击「源码」查看原文。桌面输入栏、移动端全屏编辑器可在「编辑」和「预览」间切换，发送与保存使用原始 Markdown。编辑区是文本框，不提供所见即所得编辑。工具状态保持纯文本。宽表格和代码可横向滚动，内部链接以 wiki/index.md 为相对路径基准。预览将常见图片嵌入转为链接，带语言的围栏代码按纯代码显示，避免自动执行第三方代码块。渲染异常时显示原文。

## v0.8.0 共享索引与 Codex

新库点「初始化」。旧库升级后在设置 → LLM Wiki Agent → Codex 共享索引点「启用共享索引」。只需在一台设备执行一次，等 iCloud 同步隐藏目录后，从 Vault 根目录新开 Codex 会话。安装会补齐缺失文件，并向 AGENTS.md 和四个原有工作流末尾追加带标记的维护约定，保留已有正文。已存在的同名自定义脚本不会被覆盖。普通「安装缺失 Wiki Skills」只补文件，不向旧规则追加。遇到脚本冲突请先备份并核对自定义版本。

Mac / Linux / Windows 需 Node.js 22+，无需在库中安装依赖。插件自身不会执行磁盘脚本。桌面端仅运行自己信任的脚本。

```sh
node .agents/skills/wiki-index/scripts/index.mjs build
node .agents/skills/wiki-index/scripts/index.mjs search "微前端 路由"
node .agents/skills/wiki-index/scripts/index.mjs catalog
node .agents/skills/wiki-index/scripts/index.mjs sections "wiki/concepts/微前端.md"
node .agents/skills/wiki-index/scripts/index.mjs update
node .agents/skills/wiki-index/scripts/index.mjs check
```

向 Codex 发送「用 $wiki-synthesize 整理这次排障，维护知识页、导航和日志，完成后更新并检查索引」。写入通过 Codex 的文件能力执行，wiki-index 维护派生数据。Skill 提供工作流约定，Codex 本身没有安装文件监听钩子。查询和检查不写文件，索引过期时按原文检索。检查返回 0 表示一致，1 表示存在差异，2 表示运行失败。

插件就绪后及 wiki/ 变更静置 1.2 秒后自动维护。命令面板可执行「重建本地 Wiki 索引」或「检查共享 Wiki 索引」。代码共用 src/knowledge-index.ts，npm run build 会生成包含同一套实现的独立 CLI。文件名为路径 SHA-256，.agents/indexes/pages/ 下每篇一份 JSON，含内容哈希、标题、摘要、属性节选和章节行号，manifest.json 仅记录路径与哈希。索引含明文，请与原文同等保护。排除根导航、概览和日志，raw/ 不参与。冷启动及 CLI 查询会读取 Markdown 校验内容哈希，未变更的页面复用摘要。更新只重写变化记录并清理能确认归属的失效页面。云同步不是跨设备锁，避免多端同时批量修改，冲突时先核对 Markdown 再重建。
