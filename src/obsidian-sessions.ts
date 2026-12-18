import type {App} from "obsidian";
import {SESSION_ROOT,sessionPath,type SessionStorage} from "./session";

// Hidden session metadata never appears in the model's ordinary Vault tools.
export class ObsidianSessions implements SessionStorage{
  constructor(private app:App){}
  async list(){
    const a=this.app.vault.adapter;
    if(!await a.exists(SESSION_ROOT))return [];
    return (await a.list(SESSION_ROOT)).files
      .filter(path=>/^\.agents\/sessions\/[a-f0-9]{32}\.jsonl$/.test(path))
      .map(path=>path.slice(SESSION_ROOT.length+1,-6));
  }
  async read(id:string){
    const a=this.app.vault.adapter,path=sessionPath(id),stat=await a.stat(path);
    if(!stat||stat.type!=="file"||stat.size>24*1024*1024)throw new Error("会话文件无法读取或过大");
    return a.read(path);
  }
  async create(id:string,content:string){
    const a=this.app.vault.adapter;
    for(const dir of [".agents",SESSION_ROOT]){
      if(!await a.exists(dir)){
        try{await a.mkdir(dir);}catch(e){if(!await a.exists(dir))throw e;}
      }
    }
    const path=sessionPath(id);
    if(await a.exists(path))throw new Error("会话文件已存在，拒绝覆盖");
    await a.write(path,content);
  }
  async process(id:string,update:(content:string)=>string){await this.app.vault.adapter.process(sessionPath(id),update);}
}
