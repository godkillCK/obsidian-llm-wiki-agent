---
name: wiki-lint
description: 只读审计 Wiki 的重复知识、矛盾、缺失来源、过时标记、失效双链、孤立笔记与索引，生成带路径的修复计划。
metadata:
  wiki-access: read
---

# Wiki Lint

## 工作流

1. 阅读 AGENTS.md、wiki/index.md 和适当范围的 Wiki 文件。
2. 若环境提供 wiki_lint 工具，先运行它收集候选；否则使用文件搜索/读取工具检查相同项目。
3. 检查同名和语义重复（同名不代表重复）、相互矛盾的结论、缺少可追溯来源、outdated/deprecated 标记、断链、孤立候选、遗漏索引。
4. 抽查原文与相关页面，区分确定问题、启发式候选及无法确认之处。说明扫描范围、漏查限制和不确定性。
5. 按重要程度输出路径、证据、原因和具体修复建议，将需要合并、删除、批量改动的内容单独列出。
6. 停在修复计划，等待用户决定后续任务，不执行写入。

## 完成条件

报告可操作，可复核，没有修改 Vault。

<!-- llm-wiki-index-v1 -->
通过 wiki-index 检查索引一致性，报告缺失、过期和孤立条目。只读巡检不修复。
## 共享索引维护
在 Codex 或 Claude Code 中优先使用 wiki-index Skill。查询先运行 node .agents/skills/wiki-index/scripts/index.mjs search "关键词"，再用 sections 定位并核对原文。每次修改 wiki/ 后运行 node .agents/skills/wiki-index/scripts/index.mjs update，再执行 node .agents/skills/wiki-index/scripts/index.mjs check。只读巡检仅运行 check。禁止手动修改索引 JSON。脚本不可用时直接检索 Markdown，并报告未完成的索引维护。Obsidian 内改用 wiki_index 工具及插件自动维护，不运行脚本。
