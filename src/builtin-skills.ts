import index from "../templates/vault/.agents/skills/wiki-index/SKILL.md?raw";
export {default as INDEX_CLI} from "../templates/vault/.agents/skills/wiki-index/scripts/index.mjs?raw";
import query from "../templates/vault/.agents/skills/wiki-query/SKILL.md?raw";
import ingest from "../templates/vault/.agents/skills/wiki-ingest/SKILL.md?raw";
import synthesize from "../templates/vault/.agents/skills/wiki-synthesize/SKILL.md?raw";
import lint from "../templates/vault/.agents/skills/wiki-lint/SKILL.md?raw";

export const BUILTIN_SKILLS: Readonly<Record<string,string>> = Object.freeze({
  "wiki-index":index, "wiki-query": query, "wiki-ingest": ingest, "wiki-synthesize": synthesize, "wiki-lint": lint,
});
