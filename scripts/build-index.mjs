import {build} from "esbuild";
await build({
  entryPoints:["src/index-cli.ts"],platform:"node",target:"node22",format:"esm",bundle:true,
  banner:{js:"// Generated from src/index-cli.ts and src/knowledge-index.ts. No npm dependencies."},
  outfile:"templates/vault/.agents/skills/wiki-index/scripts/index.mjs"
});
