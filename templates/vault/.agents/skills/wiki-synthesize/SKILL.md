---
name: wiki-synthesize
description: 综合 Wiki 中的多个知识点与原始证据，形成对比、研究、决策、架构方案或实践经验，沉淀至 wiki/syntheses。
metadata:
  wiki-access: write
---

# Wiki Synthesize

## 工作流

1. 阅读 AGENTS.md、wiki/index.md 和相关主题。明确用户要分析的问题与范围。
2. 检索相关知识及必要原文，区分已验证事实、待验证主张与假设。
3. 比较共同点、差异、矛盾与局限，形成分析、结论与建议；不要将推断标记为事实。
4. 搜索相同主题的综合页面，优先更新；需要时在 wiki/syntheses 新建 Markdown。
5. 使用 type: synthesis、status、sources 等 Frontmatter，保留背景、证据、分析、结论、风险、待验证项及双链。
6. 更新受影响的主题、wiki/index.md，并向 wiki/log.md 追加真实变更。
7. 汇报输出文件、关键结论和未验证事项。

写入前遵守所在 Agent 的写入权限，允许直接写入时无需确认。raw/、AGENTS.md 与 Skill 文件只读，不删除或批量移动，不编造证据。

<!-- llm-wiki-index-v1 -->
先用 wiki-index 查找相关页面。综合成果直接写入 wiki/，完成后更新并检查共享索引。
## 共享索引维护
在 Codex 或 Claude Code 中优先使用 wiki-index Skill。查询先运行 node .agents/skills/wiki-index/scripts/index.mjs search "关键词"，再用 sections 定位并核对原文。每次修改 wiki/ 后运行 node .agents/skills/wiki-index/scripts/index.mjs update，再执行 node .agents/skills/wiki-index/scripts/index.mjs check。只读巡检仅运行 check。禁止手动修改索引 JSON。脚本不可用时直接检索 Markdown，并报告未完成的索引维护。Obsidian 内改用 wiki_index 工具及插件自动维护，不运行脚本。
