import {App,Modal,Notice} from "obsidian";
import type {SessionRepo,SessionInfo,Session} from "./session";
import type {VaultPort} from "./vault";

const status=(s:SessionInfo)=>({empty:"空会话",complete:"已完成",error:"异常结束",interrupted:"中断 / 未正常结束"}[s.status]);
export class SessionModal extends Modal{
  private closed=false;
  private busy=false;
  private archived=false;
  constructor(app:App,private repo:SessionRepo,private vault:VaultPort,private current:(id:string)=>boolean,private select:(s:Session)=>Promise<void>){super(app);}
  onOpen(){this.closed=false;this.titleEl.setText("历史会话");this.contentEl.addClass("lwa-history");void this.render();}
  onClose(){this.closed=true;this.contentEl.empty();}
  private async render(){
    if(this.closed)return;
    this.contentEl.empty();
    this.contentEl.createDiv({text:"会话在当前 Vault 中保存。iCloud 同步后可在其他设备打开。删除为可恢复归档；请先新建会话再管理当前会话。",cls:"lwa-history-hint"});
    const toggle=this.contentEl.createEl("button",{text:this.archived?"查看正常会话":"查看已删除会话"});
    toggle.onclick=()=>{this.archived=!this.archived;void this.render();};
    const list=this.contentEl.createDiv({cls:"lwa-history-list",text:"正在读取…"});
    try{
      const {sessions,warnings}=await this.repo.list();
      if(this.closed||!list.isConnected)return;
      list.empty();
      for(const warning of warnings)list.createDiv({cls:"lwa-history-hint",text:warning});
      const visible=sessions.filter(s=>s.archived===this.archived);
      if(!visible.length)list.createDiv({text:"暂无会话",cls:"lwa-empty"});
      for(const s of visible)this.row(list,s);
    }catch(e){if(!this.closed)list.setText(e instanceof Error?e.message:"历史读取失败");}
  }
  private row(list:HTMLElement,s:SessionInfo){
    const row=list.createDiv({cls:"lwa-history-row"});
    const title=row.createDiv({cls:"lwa-history-title",text:s.title});
    row.createDiv({cls:"lwa-history-hint",text:new Date(s.updated).toLocaleString()+" · "+status(s)+" · "+s.mode});
    const actions=row.createDiv({cls:"lwa-actions"});
    const run=(task:(session:Session)=>Promise<void>,close=false)=>async()=>{
      if(this.busy||this.closed)return;
      this.busy=true;
      for(const b of this.contentEl.querySelectorAll("button"))b.disabled=true;
      try{await task(await this.repo.open(s.id));if(close)this.close();}
      catch(e){new Notice(e instanceof Error?e.message:"操作失败");}
      finally{this.busy=false;if(!this.closed)await this.render();}
    };
    if(!s.archived){
      actions.createEl("button",{text:"打开",cls:"mod-cta"}).onclick=run(this.select,true);
      const rename=actions.createEl("button",{text:"重命名"});
      rename.disabled=this.current(s.id);
      rename.onclick=()=>{
        if(this.busy)return;
        const field=title.createEl("input",{value:s.title,attr:{"aria-label":"会话名称",maxlength:"100"}});
        rename.disabled=true;
        const save=title.createEl("button",{text:"保存"});
        save.onclick=run(session=>session.rename(field.value));field.focus();
      };
      const remove=actions.createEl("button",{text:"删除"});
      remove.disabled=this.current(s.id);
      remove.onclick=()=>{if(this.busy)return;remove.setText("确认删除");remove.onclick=run(session=>session.archive(true));};
    }else actions.createEl("button",{text:"恢复"}).onclick=run(session=>session.archive(false));
    actions.createEl("button",{text:"导出 Markdown"}).onclick=run(async session=>{new Notice("已保存："+await session.exportMarkdown(this.vault));});
  }
}
