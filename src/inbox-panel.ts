import {usageText} from "./meter";
import {App,Modal,Notice} from "obsidian";
import type {Inbox,Job} from "./inbox";

const labels={failed:"失败",review:"待复核",running:"处理中",pending:"待处理",blocked:"已暂停",done:"已完成"};
type State=keyof typeof labels;
type Row={path:string;state:State;detail:string;job?:Job;hash?:string};
export class InboxPanel extends Modal{
  private rows:Row[]=[];
  private filter="all";
  private generation=0;
  private busy=false;
  private list!:HTMLElement;
  private bar!:HTMLElement;
  private info!:HTMLElement;
  private batch!:HTMLButtonElement;
  private query!:HTMLInputElement;
  private confirm="";
  constructor(app:App,private inbox:Inbox,private paths:()=>string[],private reason:(p:string)=>string,
    private retry:(p:string|Map<string,string>)=>Promise<void>){super(app);}
  onOpen(){
    this.titleEl.setText("摄入任务管理");
    const el=this.contentEl;
    el.addClass("lwa-inbox");
    el.createEl("small",{text:this.inbox.root});
    const tools=el.createDiv({cls:"lwa-queue-tools"});
    this.query=tools.createEl("input",{type:"search",placeholder:"搜索文件名"});
    this.query.oninput=()=>{this.confirm="";this.paint()};
    tools.createEl("button",{text:"刷新"}).onclick=()=>void this.refresh();
    this.batch=tools.createEl("button");
    this.bar=el.createDiv({cls:"lwa-queue-tools"});
    this.info=el.createEl("small");
    this.list=el.createDiv();
    void this.refresh();
  }
  onClose(){this.generation++;this.contentEl.empty();}
  private async refresh(){
    const id=++this.generation;
    this.confirm="";
    this.batch.disabled=true;
    this.list.empty();
    const rows:Row[]=[];
    const paths=this.paths();
    this.info.setText("正在读取 "+paths.length+" 个文件的状态…");
    for(const path of paths){
      if(id!==this.generation)return;
      const reason=this.reason(path);
      if(reason&&reason!=="请开启本机自动摄入"){rows.push({path,state:"blocked",detail:reason});continue;}
      try{
        const {hash,job}=await this.inbox.inspect(path);
        const running=this.inbox.runningPath===path;
        const state=running?"running":job?.state==="running"?"pending":job?.state??"pending";
        const detail=running?"正在处理":job?.state==="review"?"可能已写入部分内容，请先核对 Wiki。":
          state==="failed"&&!job?.error?"旧记录未保存错误详情":state==="pending"&&job?.next&&job.next>Date.now()?"下次尝试 "+new Date(job.next).toLocaleTimeString():"";
        rows.push({path,hash,job:job??undefined,state,detail:[reason,detail,!running&&job?.error].filter(Boolean).join(" · ")});
      }catch(e){rows.push({path,state:"blocked",detail:e instanceof Error?e.message:"文件读取失败"});}
    }
    if(id!==this.generation)return;
    this.rows=rows.sort((a,b)=>Object.keys(labels).indexOf(a.state)-Object.keys(labels).indexOf(b.state));
    this.paint();
  }
  private async submit(target:string|Map<string,string>){
    if(this.busy)return;
    this.busy=true;this.confirm="";this.paint();
    this.info.setText("正在提交重试，请保持 Obsidian 在前台…");

    try{await this.retry(target);}
    catch{new Notice("重试失败，请刷新查看状态");}
    finally{this.busy=false;if(this.contentEl.contains(this.list))await this.refresh();}
  }
  private paint(){
    const match=this.rows.filter(r=>r.path.toLowerCase().includes(this.query.value.trim().toLowerCase()));
    this.bar.empty();this.list.empty();
    for(const [key,name] of Object.entries({all:"全部",...labels})){
      const count=key==="all"?match.length:match.filter(r=>r.state===key).length;
      const b=this.bar.createEl("button",{text:name+" "+count});
      if(this.filter===key)b.addClass("mod-cta");
      b.onclick=()=>{this.filter=key;this.confirm="";this.paint()};
    }
    const visible=match.filter(r=>this.filter==="all"||this.filter===r.state);
    const failed=new Map<string,string>(),seen=new Set<string>();
    for(const r of visible)if(r.state==="failed"&&r.hash&&!seen.has(r.hash)&&!this.reason(r.path)){
      failed.set(r.path,r.hash);seen.add(r.hash);
    }
    this.batch.disabled=this.busy||!failed.size;
    this.batch.setText((this.confirm==="batch"?"确认重试 ":"重试失败项 ")+failed.size);
    this.batch.onclick=()=>{
      if(this.confirm==="batch")void this.submit(failed);
      else{this.confirm="batch";this.paint()}
    };
    this.info.setText(this.confirm?"再次点击确认，可能重新上传文件并产生费用。":visible.length?"按文件显示，同内容共享任务。点刷新获取最新状态。":"没有匹配的 Inbox 文件");
    for(const r of visible){
      const card=this.list.createDiv({cls:"lwa-queue-card"});
      card.createEl("strong",{text:r.path.slice(this.inbox.root.length)});
      card.createEl("small",{text:[labels[r.state],r.job?"尝试 "+r.job.attempts+" 次":"",r.job?.updated?new Date(r.job.updated).toLocaleString():""].filter(Boolean).join(" · ")});
      if(r.job?.usage)card.createEl("small",{text:"累计 "+usageText(r.job.usage)});
      if(r.detail)card.createDiv({text:r.detail});
      const actions=card.createDiv({cls:"lwa-queue-tools"});
      actions.createEl("button",{text:"打开原件"}).onclick=async()=>{
        const file=this.app.vault.getFileByPath(r.path);
        if(!file){new Notice("原件已移动，请刷新");return;}
        this.close();await this.app.workspace.getLeaf().openFile(file);
      };
      if(!this.reason(r.path)&&["review","failed","pending"].includes(r.state)){
        const b=actions.createEl("button",{text:this.confirm===r.path?"确认重试":r.state==="review"?"复核后重试":r.state==="pending"?"立即处理":"重试"});
        b.disabled=this.busy;
        b.onclick=()=>{
          if(this.confirm===r.path)void this.submit(r.path);
          else{this.confirm=r.path;this.paint()}
        };
      }
    }
  }
}
