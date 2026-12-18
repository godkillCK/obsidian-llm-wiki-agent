import { mkdir, copyFile } from "node:fs/promises";
const dir="dist/llm-wiki-agent";
await mkdir(dir,{recursive:true});
for(const file of ["manifest.json","main.js","styles.css"])await copyFile(file,dir+"/"+file);
console.log("Copy "+dir+" into <Vault>/.obsidian/plugins/");
