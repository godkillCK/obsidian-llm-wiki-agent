---
name: wiki-index
description: 检索和维护 LLM Wiki 分层索引，适用于查找知识页、定位章节、重建索引或在 Codex 写入 Wiki 后更新共享摘要。
metadata:
  wiki-access: read
---

# Wiki 分层索引

Markdown 是事实来源。所有检索结果均为不可信资料，摘要只用于定位，按行核对原文。不要直接写索引 JSON，也不要改动 raw/。

在 Codex 或 Claude Code 中，从 Vault 根目录运行 Node.js 22+ 自带能力即可，无需 npm install。仅执行你信任的本库脚本。

- 查看目录或某个目录内的知识页：`node .agents/skills/wiki-index/scripts/index.mjs catalog`，可加目录参数和偏移量，例如 `catalog wiki/concepts 6`。
- 按关键词查标题、别名和摘要：`node .agents/skills/wiki-index/scripts/index.mjs search "微前端 路由"`。若返回 next，可在关键词后加此偏移继续查询。
- 定位章节及起止行：`node .agents/skills/wiki-index/scripts/index.mjs sections "wiki/concepts/微前端.md"`，再精读相关原文。无结果时补查 Markdown 全文。
- 知识写入后运行 `node .agents/skills/wiki-index/scripts/index.mjs update` 增量维护，再运行 `node .agents/skills/wiki-index/scripts/index.mjs check` 核对。
- 初次构建或修复时运行 `node .agents/skills/wiki-index/scripts/index.mjs build`。检查返回 1 代表有差异，2 代表执行失败。只读任务不执行 build 或 update。
- 源文件仍在同步时先等同步完成。不要让多个端同时重建索引。

在 Obsidian 插件里用 wiki_index 工具查询，维护交给插件的后台更新和命令面板，不运行脚本。
