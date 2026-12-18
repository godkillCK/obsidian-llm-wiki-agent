# LLM Wiki Agent for Obsidian

面向 iOS / Android / Desktop 的轻量型知识库 Agent。以 Pi Agent Core 驱动真实工具调用循环，用 Obsidian Vault API 在本地读写 Markdown，iCloud 仅负责同步；除模型 API 外，不需要部署远程服务、MCP、Node Runtime 或 CLI。

> v0.1.0 MVP。已用模拟 Vault 和模拟模型 API 验证 Agent loop；尚未在 iPhone / iPad 真机或真实第三方模型端点测试。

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
2. 点击「初始化」；仅创建缺失目录与文件，不覆盖既有资料。
3. 打开侧栏「LLM Wiki Agent」，选择工作流，开始任务。

API 使用 OpenAI **Chat Completions** 兼容协议、非流式 HTTP，通过 Obsidian requestUrl 直连。适合支持标准 function calling 的 API / 网关。Base URL 例如 `https://api.openai.com/v1`；不要附加 `/chat/completions`。API Key 存在 Obsidian SecretStorage，不保存在插件 data.json。非 HTTPS 端点只允许本机环回地址。API Key 不会提交至仓库；所读资料会发送至已配置的模型服务。

## Wiki 结构

```text
Vault/
├── AGENTS.md           # 人维护的 Schema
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
| Ingest | 摄入 raw/articles/ 下新文章，去重、关联、更新索引和日志 | 每次写入审批 |
| Synthesize | 综合已有知识，沉淀多 Agent 编排架构设计 | 每次写入审批 |
| Lint | 检查断链、孤立、缺失来源和语义冲突，提供修复计划 | 只读 |

每次模式切换开启新会话；当前会话仅保存在内存，不跨重启恢复。可以引用当前笔记；笔记引用点击后在 Obsidian 打开。单次任务默认最多 24 个工具调用；达到上限停止，不保证继续生成最终总结。每次编辑在审核弹窗中显示前后全文，并通过 Vault.process 比对审核时的完整内容；审核期间文件被修改则拒绝。不会调用删除、移动、Shell 或开放式网络工具。不同设备并发修改同一文件仍可能产生 iCloud 冲突，建议避免并发编辑，定期独立备份。

## 实现架构

```mermaid
flowchart TD
    UI[Obsidian ItemView] --> A[Pi Agent Core]
    MODE[Wiki Workflow + AGENTS.md] --> A
    A --> P[OpenAI-compatible transport via requestUrl]
    P --> LLM[配置的 LLM API]
    A --> T[Typed Vault tools]
    T --> G[Path and approval guards]
    G --> V[Vault API / iCloud Drive]
```

- `src/wiki-policy.ts`: 三层结构、初始化模板、工作流及 system prompt。
- `src/agent.ts`: Pi Core Agent、真实 tool loop、步数限制、事件处理、取消。
- `src/provider.ts`: 自定义 OpenAI Chat Completions transport，保留 Pi transcript / tool-result 语义。
- `src/vault.ts`: 纯领域文件端口、白名单、审批、CAS 精确编辑和确定性 lint。
- `src/obsidian-vault.ts`: Vault API 适配器。
- `src/tools.ts`: TypeBox 工具 Schema，读写权限因模式变化。
- `src/view.ts`: 聊天 UI、执行状态、确认弹窗。
- `src/pi-browser.ts`: 仅在 esbuild 时暴露 Pi AI 的真实浏览器安全模块，剔除 Node SDK / CLI / catalog；不是重写 Pi loop。
- `tests/wiki.test.ts`: 无 Obsidian 环境的单元和真实 Pi Agent 集成测试。

## 工具

| 工具 | 功能 |
|---|---|
| list_notes | 分页列出 raw/wiki Markdown |
| read_note | 按路径及行范围读取 |
| search_notes | 有界文本/路径搜索 |
| wiki_lint | 断链、同名、缺失来源、过时标记、索引与孤立候选 |
| create_note | 创建 Wiki 页面（需审批） |
| edit_note | 精确唯一匹配替换（需审批） |
| append_log | 追加知识变更日志（需审批） |

## 已知限制

- 无真机测试、真实 API 联调，未上架 Obsidian 社区插件；初次使用前请在测试 Vault 验证。
- MVP 仅支持 Markdown，PDF、Word、图片原文须先转为 Markdown。搜索/检查有 500 文件、内容及返回条数限制；未覆盖全库时不得将结果视为完整。Lint 仅启发式判断缺失属性和链接，不自动认定语义冲突。
- 暂不支持 Anthropic Messages 原生协议、OpenAI Responses、SSE/token streaming、OAuth、外部 Skills 自动加载、跨设备会话持久化、后台持续执行、多 Agent。模型须兼容标准非流式 Chat Completions function calling。
- 停止会迅速放弃当前模型结果、拒绝等待审批的写入、停止后续操作；Obsidian requestUrl 本身没有 AbortSignal，已经发出的 HTTP 请求可能仍会执行。已经完成的写入不会回滚。
- 不记录 token 价格；使用受限上下文字符预算，具体模型实际 token 消耗以 API 为准。
- 所有写入逐文件审核；多文件任务可能部分完成，需要用户复查实际更新和索引。每次更改模型设置后点击新会话使新配置生效。

## 参考

- [Pi Agent Core](https://github.com/earendil-works/pi/tree/main/packages/agent)
- [LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)
- [Obsidian Plugin API](https://docs.obsidian.md/Plugins/Getting+started/Build+a+plugin)
