import type {App,DataAdapter} from "obsidian";
import {pageDir,root,type IndexDisk} from "./knowledge-index";
import {INDEX_CLI} from "./builtin-skills";
import {installBuiltinSkills,parseSkill,skillPath,type SkillStore} from "./skills";
import {INDEX_RULES} from "./wiki-policy";

export const scriptPath=".agents/skills/wiki-index/scripts/index.mjs";
export const workflowRules:Record<string,string>={
  "wiki-query":"查询优先使用 wiki-index 分层检索，再核对原文。只读查询不写索引。",
  "wiki-ingest":"先用 wiki-index 查重。知识页写入完成后更新并检查共享索引。",
  "wiki-synthesize":"先用 wiki-index 查找相关页面。综合成果直接写入 wiki/，完成后更新并检查共享索引。",
  "wiki-lint":"通过 wiki-index 检查索引一致性，报告缺失、过期和孤立条目。只读巡检不修复。"
};
export const marker="<!-- llm-wiki-index-v1 -->";
export function integration(name:string){
  return marker+"\n"+workflowRules[name]+"\n"+INDEX_RULES;
}
export async function setupShared(app:App,store:SkillStore){
  await installBuiltinSkills(store);
  const a=app.vault.adapter;
  if((await a.read(scriptPath)).trim()!==INDEX_CLI.trim())throw Error("现有 index.mjs 与内置脚本不同，已保留。请核对后再迁移。");
  const paths=["AGENTS.md",...Object.keys(workflowRules).map(skillPath)];
  let count=0;
  for(const path of paths){
    const block=path==="AGENTS.md"?marker+"\n"+INDEX_RULES:integration(path.split("/")[2]);
    if(!await a.exists(path))throw Error("请先初始化 Wiki，缺少 "+path);
    const original=await a.read(path);
    if(original.includes(marker))continue;
    if(path!=="AGENTS.md")parseSkill(original,path.split("/")[2],"vault");
    if(path!=="AGENTS.md"&&original.length+block.length+4>24000)throw Error("Skill 过长，已保留 "+path);
    const append=(current:string)=>{
      if(current!==original)throw Error("文件正在变动，请稍后重试 "+path);
      return current+"\n\n"+block+"\n";
    };
    const note=path==="AGENTS.md"?app.vault.getFileByPath(path):null;
    if(note)await app.vault.process(note,append);
    else await a.process(path,append);
    count++;
  }
  return count;
}

export function indexDisk(a:DataAdapter):IndexDisk{
  function guard(path:string){
    if(path!==root+"/manifest.json"&&!/^\.agents\/indexes\/pages\/[a-f0-9]{64}\.json$/.test(path))throw Error("非索引路径");
  }
  return {
    async read(p){guard(p);return await a.exists(p)?a.read(p):null},
    async list(){return await a.exists(pageDir)?(await a.list(pageDir)).files:[]},
    async remove(p){guard(p);if(p.startsWith(pageDir+"/")&&await a.exists(p))await a.remove(p)},
    async write(p,value){
      guard(p);
      for(const dir of [".agents",root,pageDir]){
        if(!await a.exists(dir)){
          try{await a.mkdir(dir)}catch(e){if(!await a.exists(dir))throw e}
        }
      }
      if(await a.exists(p))await a.process(p,()=>value);
      else await a.write(p,value);
    }
  };
}
