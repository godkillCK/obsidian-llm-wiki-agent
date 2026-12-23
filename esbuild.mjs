import { build, context } from "esbuild";
import { builtinModules } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const config = {
  entryPoints: ["src/main.ts"], bundle: true, platform: "browser",
  format: "cjs", target: "es2022", outfile: "main.js",
  external: ["obsidian"], minify: true, legalComments: "inline", metafile: true,
  banner: {js:"/* Bundled third-party licenses:\n"+["pi-LICENSE","typebox-LICENSE","pi-schema-typebox-LICENSE","yaml-LICENSE"].map(n=>readFileSync("notices/"+n,"utf8")).join("\n\n").replaceAll("*/","* /")+"\n*/"},
  plugins: [{
    name: "pi-browser",
    setup(b) {
      b.onResolve({filter:/\.(md|mjs)\?raw$/},a=>({path:resolve(a.resolveDir,a.path.slice(0,-4)),namespace:"skill-markdown"}));
      b.onLoad({filter:/.*/,namespace:"skill-markdown"},a=>({contents:readFileSync(a.path,"utf8"),loader:"text",watchFiles:[a.path]}));
      b.onResolve({ filter: /^@earendil-works\/pi-ai$/ }, () => ({path:resolve("src/pi-browser.ts")}));
      b.onResolve({filter: /.*/}, a => {
        if (a.path.startsWith("node:") || builtinModules.includes(a.path)) {
          return {errors:[{text:"Mobile build must not import Node builtins: "+a.path}]};
        }
      });
    }
  }]
};
if (process.argv.includes("--watch")) {
  const ctx = await context(config); await ctx.watch();
} else {
  const result = await build(config);
  console.log("Mobile bundle:", Object.values(result.metafile.outputs)[0].bytes, "bytes");
}
