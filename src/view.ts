import { ItemView, WorkspaceLeaf, Modal, App, Notice } from "obsidian";
import type { Agent, AgentEvent } from "@earendil-works/pi-agent-core";
import { createWikiAgent,visibleText } from "./agent";
import type WikiPlugin from "./main";
import type { Change } from "./vault";
import { WORKFLOWS,type Workflow } from "./wiki-policy";
export const VIEW_TYPE="llm-wiki-agent-view";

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
  private mode:Workflow="query";
  private transcript!:HTMLDivElement;
  private input!:HTMLTextAreaElement;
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
    this.reset=head.createEl("button",{text:"新会话"});this.reset.onclick=()=>this.clear();
    const toolbar=root.createDiv({cls:"lwa-toolbar"});
    this.modeSelect=toolbar.createEl("select",{attr:{"aria-label":"Wiki 工作流"}});
    for(const [key,flow] of Object.entries(WORKFLOWS))this.modeSelect.createEl("option",{text:flow.label,value:key});
    this.modeSelect.value=this.mode;
    this.modeSelect.onchange=()=>{this.mode=this.modeSelect.value as Workflow;this.clear()};
    this.status=root.createDiv({cls:"lwa-status",text:"就绪 · 当前模式只读"});
    this.transcript=root.createDiv({cls:"lwa-transcript",attr:{role:"log","aria-live":"polite"}});
    this.emptyState();
    const composer=root.createDiv({cls:"lwa-composer"});
    this.input=composer.createEl("textarea",{placeholder:"输入任务，例如：总结 Agent Harness 的核心机制",attr:{rows:"3","aria-label":"任务"}});
    const actions=composer.createDiv({cls:"lwa-actions"});
    const active=actions.createEl("button",{text:"引用当前笔记"});
    active.onclick=()=>{const file=this.app.workspace.getActiveFile();if(file)this.input.value+=(this.input.value?" ":"")+"[["+file.path+"]]";else new Notice("没有活动笔记")};
    this.stop=actions.createEl("button",{text:"停止"});this.stop.disabled=true;this.stop.onclick=()=>this.cancel();
    this.send=actions.createEl("button",{text:"发送",cls:"mod-cta"});this.send.onclick=()=>void this.submit();
    this.input.addEventListener("keydown",e=>{if(e.key==="Enter"&&(e.metaKey||e.ctrlKey)){e.preventDefault();void this.submit()}});
  }
  private emptyState(){this.transcript.createDiv({cls:"lwa-empty",text:"选择工作流后提出任务。Ingest / Synthesize 的每次写入都需要你的审核。"});}
  private clear(){if(this.running)return;this.agent=undefined;this.transcript.empty();this.emptyState();this.status.setText(WORKFLOWS[this.mode].write?"就绪 · 写入需批准":"就绪 · 只读");}
  cancel(){this.agent?.abort();if(this.running&&!this.disposed)this.status.setText("正在停止…")}
  async onClose(){this.disposed=true;this.cancel();}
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
      case "tool_execution_start":this.status.setText("执行 "+e.toolName+"…");this.message("tool",e.toolName+" · "+(e.args?.path??e.args?.query??""));break;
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
    const prompt=this.input.value.trim();if(!prompt||this.running)return;
    this.running=true;this.send.disabled=true;this.stop.disabled=false;this.modeSelect.disabled=true;this.reset.disabled=true;this.status.setText("准备模型请求…");
    try{
      if(!this.agent){
        const schema=this.plugin.vaultPort.exists("AGENTS.md")?await this.plugin.vaultPort.read("AGENTS.md"):"";
        if(this.disposed)return;
        this.agent=createWikiAgent({vault:this.plugin.vaultPort,mode:this.mode,config:this.plugin.config(),transport:this.plugin.transport,schema,maxSteps:this.plugin.settings.maxSteps,
          approve:(change,signal)=>new Promise(resolve=>{if(this.disposed||signal?.aborted)resolve(false);else new ApprovalModal(this.app,change,resolve,signal).open()}),
          onEvent:e=>this.event(e)});
      }
      this.message("user",prompt);this.input.value="";
      await this.agent.prompt(prompt);
      if(!this.disposed)this.status.setText(this.agent.state.errorMessage?"任务异常结束":"任务结束 · 请审核输出与实际修改");
    }catch(e){this.message("tool",e instanceof Error?e.message:"任务执行失败");if(!this.disposed)this.status.setText("任务失败");}
    finally{this.running=false;if(!this.disposed){this.send.disabled=false;this.stop.disabled=true;this.modeSelect.disabled=false;this.reset.disabled=false;}}
  }
}
