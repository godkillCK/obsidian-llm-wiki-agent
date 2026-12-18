import query from "../templates/vault/.agents/skills/wiki-query/SKILL.md?raw";
import ingest from "../templates/vault/.agents/skills/wiki-ingest/SKILL.md?raw";
import synthesize from "../templates/vault/.agents/skills/wiki-synthesize/SKILL.md?raw";
import lint from "../templates/vault/.agents/skills/wiki-lint/SKILL.md?raw";

export const BUILTIN_SKILLS: Readonly<Record<string,string>> = Object.freeze({
  "wiki-query": query, "wiki-ingest": ingest, "wiki-synthesize": synthesize, "wiki-lint": lint,
});
