import type {App} from "obsidian";
import {SKILL_ROOT,type SkillStore} from "./skills";

// Hidden project directories are not exposed in Vault.getMarkdownFiles().
// Only this adapter accesses them; ordinary agent Vault tools stay unchanged.
export class ObsidianSkills implements SkillStore {
  constructor(private app:App){}
  private guard(path:string){
    if(path!==".agents"&&path!==SKILL_ROOT&&!path.startsWith(SKILL_ROOT+"/"))throw new Error("Skill 路径不在允许目录");
    if(path.split("/").some((p,i)=>!p||p===".."||p==="."||(i>0&&p.startsWith(".")))||/[\\\x00-\x1f:*?"<>|]/.test(path))throw new Error("Skill 路径无效");
  }
  async exists(path:string){this.guard(path);return this.app.vault.adapter.exists(path);}
  async folders(path:string){this.guard(path);return (await this.app.vault.adapter.list(path)).folders;}
  async read(path:string){this.guard(path);return this.app.vault.adapter.read(path);}
  async mkdir(path:string){
    this.guard(path);
    let current="";
    for(const segment of path.split("/")){
      current=current?current+"/"+segment:segment;
      if(!await this.app.vault.adapter.exists(current))await this.app.vault.adapter.mkdir(current);
    }
  }
  async create(path:string,content:string){
    this.guard(path);
    if(await this.app.vault.adapter.exists(path))throw new Error("文件已存在，拒绝覆盖："+path);
    await this.app.vault.adapter.write(path,content);
  }
}
