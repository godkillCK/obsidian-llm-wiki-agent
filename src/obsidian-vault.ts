import {indexDisk} from "./shared-index";
import {KnowledgeIndex} from "./knowledge-index";
import { App, TFile, TFolder } from "obsidian";
import type { VaultPort } from "./vault";

export class ObsidianVault implements VaultPort {
  knowledge:KnowledgeIndex;
  constructor(private app:App) {this.knowledge=new KnowledgeIndex(app.vault?.adapter?indexDisk(app.vault.adapter):undefined)}
  stamp(path:string){
    const f=this.app.vault.getFileByPath(path);
    return f?f.stat.mtime+"-"+f.stat.size:undefined;
  }
  list(){return this.app.vault.getMarkdownFiles().map(f=>f.path);}
  exists(path:string){return this.app.vault.getAbstractFileByPath(path)!==null;}
  private file(path:string):TFile {
    const f=this.app.vault.getAbstractFileByPath(path);
    if(!(f instanceof TFile)) throw new Error("未找到文件: "+path);
    return f;
  }
  read(path:string){return this.app.vault.read(this.file(path));}
  async create(path:string,content:string){await this.app.vault.create(path,content);}
  async process(path:string,transform:(t:string)=>string){await this.app.vault.process(this.file(path),transform);}
  async mkdir(path:string) {
    let dir="";
    for(const part of path.split("/")) {
      dir=dir ? dir+"/"+part : part;
      const existing=this.app.vault.getAbstractFileByPath(dir);
      if(existing instanceof TFolder) continue;
      if(existing) throw new Error("目录路径被文件占用: "+dir);
      await this.app.vault.createFolder(dir);
    }
  }
  resolveLink(link:string,from:string){return this.app.metadataCache.getFirstLinkpathDest(link,from)?.path ?? null;}
}
