---
name: wiki-query
description: 查询 LLM Wiki，检索已有知识、关联笔记并回溯原始证据；用于回答问题、解释概念和检索实践经验。
metadata:
  wiki-access: read
---

# Wiki Query

## 目标

只读查询知识库，给出可追溯、区分事实和推断的答案。

## 工作流

1. 阅读 Vault 根目录 AGENTS.md，优先读取 wiki/index.md 和 wiki/overview.md。
2. 使用实际可用的文件检索工具，按需查找相关主题、概念、实体与综合分析。不要一次加载整个 Vault。
3. 阅读相关页面，必要时沿 sources、raw 引用回溯原文；如果附件无法解析，明确说明。
4. 综合证据，用 `[[完整笔记路径]]` 引用关键结论。注明事实、推断、建议和不确定性。
5. 若发现值得长期保存的新知识，建议使用 wiki-synthesize；不在本次查询中写入文件。

## 完成条件

答案回答用户问题、有具体来源且没有修改 Vault。

<!-- llm-wiki-index-v1 -->
查询优先使用 wiki-index 分层检索，再核对原文。只读查询不写索引。
## 共享索引维护
在 Codex 或 Claude Code 中优先使用 wiki-index Skill。查询先运行 node .agents/skills/wiki-index/scripts/index.mjs search "关键词"，再用 sections 定位并核对原文。每次修改 wiki/ 后运行 node .agents/skills/wiki-index/scripts/index.mjs update，再执行 node .agents/skills/wiki-index/scripts/index.mjs check。只读巡检仅运行 check。禁止手动修改索引 JSON。脚本不可用时直接检索 Markdown，并报告未完成的索引维护。Obsidian 内改用 wiki_index 工具及插件自动维护，不运行脚本。
