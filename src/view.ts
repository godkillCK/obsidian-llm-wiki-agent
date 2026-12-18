import { ItemView, WorkspaceLeaf, Modal, App, Notice, Platform } from "obsidian";
import type { Agent, AgentEvent } from "@earendil-works/pi-agent-core";
import { createWikiAgent,visibleText } from "./agent";
import type WikiPlugin from "./main";
import type { Change } from "./vault";
import {discoverSkills,type SkillCatalog,type Skill} from "./skills";
import {ComposerModal} from "./composer-modal";
export const VIEW_TYPE="llm-wiki-agent-view";
const AUTO_MODE="@auto";

class ApprovalModal extends Modal {
  private settled=false;
  private abort=()=>this.finish(false);
  constructor(app:App,private change:Change,private done:(allow:boolean)=>void,private signal?:AbortSignal){super(app);}
  onOpen(){
    this.titleEl.setText("审核 Wiki 修改");
    this.contentEl.addClass("lwa-review");
    this.contentEl.createEl("p",{text:this.change.path});
    if(this.change.before!==null){this.contentEl.createEl("h4",{text:"修改前"});this.contentEl.createEl("pre",{text:this.change.before})}
    this.contentEl.createEl("h4",{text:this.change.before===null?"新建内容":"修改后"});this.contentEl.createEl("pre",{text:this.change.after});
    const actions=this.contentEl.createDiv({cls:"lwa-actions"});
    actions.createEl("button",{text:"拒绝"}).onclick=()=>this.finish(false);
    actions.createEl("button",{text:"批准修改",cls:"mod-cta"}).onclick=()=>this.finish(true);
    this.signal?.addEventListener("abort",this.abort,{once:true});
    if(this.signal?.aborted)this.finish(false);
  }
  private finish(allow:boolean){if(this.settled)return;this.settled=true;this.signal?.removeEventListener("abort",this.abort);this.done(allow);this.close()}
  onClose(){this.signal?.removeEventListener("abort",this.abort);if(!this.settled){this.settled=true;this.done(false)}this.contentEl.empty()}
}
export class WikiView extends ItemView {
  private agent?:Agent;
  private mode="wiki-query";
  private catalog:SkillCatalog={skills:[],warnings:[]};
  private refreshing=false;
  private cancelRequested=false;
  private refresh!:HTMLButtonElement;
  private skillInfo!:HTMLDivElement;
  private transcript!:HTMLDivElement;
  private input!:HTMLTextAreaElement;
  private composerModal?:ComposerModal;
  private send!:HTMLButtonElement;
  private stop!:HTMLButtonElement;
  private modeSelect!:HTMLSelectElement;
  private reset!:HTMLButtonElement;
  private status!:HTMLDivElement;
  private running=false;
  private disposed=false;
  
  constructor(leaf:WorkspaceLeaf,private plugin:WikiPlugin){super(leaf);}
  getViewType(){return VIEW_TYPE}
  getDisplayText(){return "LLM Wiki Agent"}
  getIcon(){return "book-open"}
  async onOpen(){
    this.disposed=false;
    const root=this.contentEl;root.empty();root.addClass("lwa-root");
    const head=root.createDiv({cls:"lwa-head"});
    head.createEl("h3",{text:"LLM Wiki"});
    this.reset=head.createEl("button",{text:"新会话"});this.reset.onclick=()=>void this.refreshSkills();
    const toolbar=root.createDiv({cls:"lwa-toolbar"});
    this.modeSelect=toolbar.createEl("select",{attr:{"aria-label":"Wiki Skill"}});
    this.modeSelect.onchange=()=>{this.mode=this.modeSelect.value;this.clear()};
    this.refresh=toolbar.createEl("button",{text:"刷新 Skills",attr:{title:"重新读取 Vault Skills 并开始新会话"}});
    this.refresh.onclick=()=>void this.refreshSkills();
    this.skillInfo=root.createDiv({cls:"lwa-skill-info"});
    this.status=root.createDiv({cls:"lwa-status",text:"就绪 · 当前模式只读"});
    this.transcript=root.createDiv({cls:"lwa-transcript",attr:{role:"log","aria-live":"polite"}});
    this.emptyState();
    const composer=root.createDiv({cls:"lwa-composer"});
    this.input=composer.createEl("textarea",{placeholder:"输入任务，例如：总结 Agent Harness 的核心机制",attr:{rows:"3","aria-label":"任务"}});
    if(Platform.isMobileApp||Platform.isMobile){
      // Prevent the inline field from opening the keyboard before the full-screen editor exists.
      this.input.readOnly=true;
      this.input.addClass("lwa-mobile-preview");
      this.input.setAttribute("aria-label","编辑任务（全屏）");
      this.input.setAttribute("aria-haspopup","dialog");
      this.input.setAttribute("placeholder","点击全屏编辑消息…");
      this.input.addEventListener("click",()=>this.openComposer());
      this.input.addEventListener("keydown",e=>{
        if((e.key==="Enter"||e.key===" ")&&!e.isComposing){e.preventDefault();this.openComposer();}
      });
    }
    const actions=composer.createDiv({cls:"lwa-actions"});
    const active=actions.createEl("button",{text:"引用当前笔记"});
    active.onclick=()=>{const file=this.app.workspace.getActiveFile();if(file)this.input.value+=(this.input.value?" ":"")+"[["+file.path+"]]";else new Notice("没有活动笔记")};
    this.stop=actions.createEl("button",{text:"停止"});this.stop.disabled=true;this.stop.onclick=()=>this.cancel();
    this.send=actions.createEl("button",{text:"发送",cls:"mod-cta"});this.send.onclick=()=>void this.submit();
    this.input.addEventListener("keydown",e=>{if(!this.input.readOnly&&e.key==="Enter"&&!e.isComposing&&(e.metaKey||e.ctrlKey)){e.preventDefault();void this.submit()}});
    await this.refreshSkills();
  }
  private openComposer(){
    if(this.disposed||this.running||this.refreshing||this.composerModal)return;
    this.composerModal=new ComposerModal(this.app,{
      draft:this.input.value,
      onDraft:value=>{this.input.value=value;},
      canSend:()=>!this.disposed&&!this.running&&!this.refreshing,
      onClose:send=>{
        this.composerModal=undefined;
        if(send&&!this.disposed)void this.submit();
      },
    });
    this.composerModal.open();
  }
  private emptyState(){this.transcript.createDiv({cls:"lwa-empty",text:"选择 .agents/skills 中的工作流，或使用自动选择（只读）。每次 Wiki 写入都需要审核。"});}
  private selected():Skill|undefined{return this.mode===AUTO_MODE?undefined:this.catalog.skills.find(s=>s.name===this.mode)}
  private renderSkills(){
    this.modeSelect.empty();
    this.modeSelect.createEl("option",{text:"自动选择 · 只读",value:AUTO_MODE});
    for(const s of this.catalog.skills)this.modeSelect.createEl("option",{text:s.name+" · "+(s.writable?"可审核写入":"只读")+(s.source==="builtin"?" · 内置":""),value:s.name});
    if(this.mode!==AUTO_MODE&&!this.selected())this.mode=AUTO_MODE;
    this.modeSelect.value=this.mode;
    this.renderSkillInfo();
  }
  private renderSkillInfo(){
    const selected=this.selected();
    this.skillInfo.empty();
    this.skillInfo.createDiv({text:selected?selected.description:"自动模式只提供 Skill 元数据，模型按需加载正文，不开放写工具。"});
    if(selected)this.skillInfo.createDiv({cls:"lwa-skill-path",text:selected.source==="builtin"?"内置回退 · 可在设置中安装为文件":selected.path});
    if(this.catalog.warnings.length){
      const warning=this.skillInfo.createEl("details",{cls:"lwa-skill-warning"});
      warning.createEl("summary",{text:"有 "+this.catalog.warnings.length+" 条 Skills 读取提示"});
      for(const w of this.catalog.warnings)warning.createDiv({text:w});
    }
  }
  private clear(){
    if(this.running)return;
    this.agent=undefined;this.transcript.empty();this.emptyState();this.renderSkillInfo();
    this.status.setText(this.selected()?.writable?"就绪 · 写入需批准":"就绪 · 只读");
  }
  private async refreshSkills(){
    if(this.running||this.refreshing)return;
    const previous=this.selected();
    this.refreshing=true;this.send.disabled=true;this.modeSelect.disabled=true;this.refresh.disabled=true;this.reset.disabled=true;
    this.status.setText("正在重新读取 Skills…");
    try{
      const next=await discoverSkills(this.plugin.skillStore);
      if(this.disposed)return;
      if(previous&&!previous.writable&&next.skills.find(s=>s.name===previous.name)?.writable)this.mode=AUTO_MODE;
      this.catalog=next;this.renderSkills();this.clear();
    }catch(e){if(!this.disposed){this.status.setText("Skills 读取失败");new Notice(e instanceof Error?e.message:"Skills 读取失败")}}
    finally{
      this.refreshing=false;
      if(!this.disposed){this.send.disabled=false;this.modeSelect.disabled=false;this.refresh.disabled=false;this.reset.disabled=false;}
    }
  }
  cancel(){this.cancelRequested=true;this.agent?.abort();if(this.running&&!this.disposed)this.status.setText("正在停止…")}
  async onClose(){this.disposed=true;this.composerModal?.close();this.cancel();}
  private message(role:string,body:string,markdown=false){
    if(this.disposed)return;
    this.transcript.querySelector(".lwa-empty")?.remove();
    const el=this.transcript.createDiv({cls:"lwa-msg "+("lwa-"+role)});
    el.createDiv({cls:"lwa-role",text:role==="user"?"你":role==="assistant"?"Wiki Agent":"执行状态"});
    const content=el.createDiv({cls:"lwa-body"});
    // Render text safely, creating only user-clickable internal note links.
    if(markdown){
      let cursor=0;
      for(const m of body.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g)){
        content.append(document.createTextNode(body.slice(cursor,m.index)));
        const link=content.createEl("a",{text:m[2]||m[1],cls:"internal-link",attr:{href:"#"}});
        link.onclick=event=>{event.preventDefault();void this.app.workspace.openLinkText(m[1],"wiki/index.md")};
        cursor=m.index!+m[0].length;
      }
      content.append(document.createTextNode(body.slice(cursor)));
    }else content.setText(body);
    this.transcript.scrollTop=this.transcript.scrollHeight;
  }
  private event(e:AgentEvent){
    if(this.disposed)return;
    switch(e.type){
      case "tool_execution_start":this.status.setText("执行 "+e.toolName+"…");this.message("tool",e.toolName+" · "+(e.args?.path??e.args?.query??e.args?.name??""));break;
      case "tool_execution_end":this.message("tool",e.toolName+(e.isError?" · 失败或未获批准":" · 完成"));break;
      case "message_end":
        if(e.message.role==="assistant"){
          const body=visibleText(e.message);
          if(body)this.message("assistant",body,true);
          if(e.message.errorMessage)this.message("tool",e.message.errorMessage);
          if(e.message.stopReason==="length")this.message("tool","输出被模型截断，请缩小任务范围并重新提问。");
        }break;
    }
  }
  private async submit(){
    const draft=this.input.value;const prompt=draft.trim();if(!prompt||this.running||this.refreshing)return;
    this.running=true;this.cancelRequested=false;this.send.disabled=true;this.stop.disabled=false;this.modeSelect.disabled=true;this.reset.disabled=true;this.refresh.disabled=true;this.status.setText("准备模型请求…");
    try{
      if(!this.agent){
        const previous=this.selected();
        this.catalog=await discoverSkills(this.plugin.skillStore);
        const latest=this.selected();
        if(this.disposed||this.cancelRequested){if(!this.disposed)this.status.setText("已停止");return;}
        // Do not silently turn a read-only selection into a writable one after an iCloud update.
        if(this.mode!==AUTO_MODE&&(!latest||(!previous?.writable&&latest.writable))){
          this.mode=AUTO_MODE;this.renderSkills();
          throw new Error("Skill 已删除或权限变更，请重新选择后发送");
        }
        this.renderSkills();
        const schema=this.plugin.vaultPort.exists("AGENTS.md")?await this.plugin.vaultPort.read("AGENTS.md"):"";
        if(this.disposed||this.cancelRequested){if(!this.disposed)this.status.setText("已停止");return;}
        this.agent=createWikiAgent({vault:this.plugin.vaultPort,skill:latest,catalog:this.catalog,skillStore:this.plugin.skillStore,config:this.plugin.config(),transport:this.plugin.transport,schema,maxSteps:this.plugin.settings.maxSteps,
          approve:(change,signal)=>new Promise(resolve=>{if(this.disposed||signal?.aborted)resolve(false);else new ApprovalModal(this.app,change,resolve,signal).open()}),
          onEvent:e=>this.event(e)});
      }
      this.message("user",prompt);if(this.input.value===draft)this.input.value="";
      await this.agent.prompt(prompt);
      if(!this.disposed)this.status.setText(this.agent.state.errorMessage?"任务异常结束":"任务结束 · 请审核输出与实际修改");
    }catch(e){this.message("tool",e instanceof Error?e.message:"任务执行失败");if(!this.disposed)this.status.setText("任务失败");}
    finally{this.running=false;if(!this.disposed){this.send.disabled=false;this.stop.disabled=true;this.modeSelect.disabled=false;this.reset.disabled=false;this.refresh.disabled=false;}}
  }
}
