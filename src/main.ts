import {setupShared} from "./shared-index";
import {apiError} from "./api-error";
import {UsagePanel} from "./usage-panel";
import {installInbox} from "./inbox-controller";
import { Plugin, Notice, requestUrl, Platform, setIcon } from "obsidian";
import { ObsidianVault } from "./obsidian-vault";
import {ObsidianSkills} from "./obsidian-skills";
import {installBuiltinSkills} from "./skills";
import { initialize } from "./vault";
import { DEFAULT_SETTINGS, SECRET_ID, WikiSettingsTab, type WikiSettings } from "./settings";
import { WikiView, VIEW_TYPE } from "./view";
import type { Transport } from "./provider";
import {SessionRepo} from "./session";
import {ObsidianSessions} from "./obsidian-sessions";
import {revealWikiView} from "./entry";

export default class WikiPlugin extends Plugin {
  settings:WikiSettings={...DEFAULT_SETTINGS};
  vaultPort!:ObsidianVault;
  skillStore!:ObsidianSkills;
  sessionRepo!:SessionRepo;
  inboxControl?:{panel:()=>void;root:string;enabled:()=>boolean;toggle:(value:boolean)=>Promise<void>};
  private opening?:Promise<void>;
  async onload(){
    this.settings={...DEFAULT_SETTINGS,...await this.loadData()};
    this.vaultPort=new ObsidianVault(this.app);
    this.skillStore=new ObsidianSkills(this.app);
    if(this.app.vault){
      const index=this.vaultPort.knowledge;
      let timer:number|undefined,ready=false,disposed=false;
      const schedule=(path:string)=>{
        if(path!=="wiki"&&!path.startsWith("wiki/"))return;
        index.invalidate(path);
        if(!ready||disposed)return;
        window.clearTimeout(timer);
        timer=window.setTimeout(()=>{
          if(!disposed)void index.sync(this.vaultPort,"auto").catch(()=>new Notice("共享索引更新失败，可在同步完成后重建"));
        },1200);
      };
      this.register(()=>{disposed=true;window.clearTimeout(timer)});
      this.registerEvent(this.app.vault.on("create",f=>schedule(f.path)));
      this.registerEvent(this.app.vault.on("modify",f=>schedule(f.path)));
      this.registerEvent(this.app.vault.on("delete",f=>schedule(f.path)));
      this.registerEvent(this.app.vault.on("rename",(f,old)=>{schedule(old);schedule(f.path)}));
      this.app.workspace.onLayoutReady?.(()=>{
        if(disposed)return;
        ready=true;
        if(this.hasWiki())void this.ensureShared().catch(e=>new Notice("共享索引规则补齐失败 "+String(e)));
        if(this.app.vault.getAbstractFileByPath("wiki"))schedule("wiki");
      });
      this.addCommand({id:"rebuild-knowledge-index",name:"重建本地 Wiki 索引",callback:()=>this.syncIndex("build")});
      this.addCommand({id:"check-knowledge-index",name:"检查共享 Wiki 索引",callback:()=>this.syncIndex("check")});
    }
    this.sessionRepo=new SessionRepo(new ObsidianSessions(this.app));
    this.registerView(VIEW_TYPE,leaf=>new WikiView(leaf,this));
    const ribbon=this.addRibbonIcon("book-open","打开 LLM Wiki Agent",()=>void this.openWiki());
    ribbon.setAttribute("aria-label","打开 LLM Wiki Agent");
    if(!Platform.isMobileApp&&!Platform.isMobile){
      const status=this.addStatusBarItem();
      status.addClass("lwa-status-entry");
      const button=status.createEl("button",{cls:"lwa-status-button",attr:{"aria-label":"打开 LLM Wiki Agent",title:"打开 LLM Wiki Agent"}});
      const icon=button.createSpan({cls:"lwa-status-icon"});
      setIcon(icon,"book-open");
      button.createSpan({text:"LLM Wiki"});
      button.onclick=()=>void this.openWiki();
    }
    this.addCommand({id:"wiki-token-usage",name:"查看 Token 用量",callback:()=>this.openUsage()});
    this.addCommand({id:"open-wiki-agent",name:"打开 LLM Wiki Agent",callback:()=>void this.openWiki()});
    this.addCommand({id:"initialize-wiki",name:"初始化 LLM Wiki",callback:()=>void this.initializeWiki()});
    this.addCommand({id:"install-wiki-skills",name:"安装缺失的 Wiki Skills",callback:()=>void this.installSkills()});
    this.app.workspace.onLayoutReady?.(()=>installInbox(this));
    this.addSettingTab(new WikiSettingsTab(this.app,this));
  }
  async syncIndex(mode:"build"|"check"|"update"){
    try{
      const r=await this.vaultPort.knowledge.sync(this.vaultPort,mode);
      new Notice("知识页 "+r.pages+" · 更新 "+r.changed+" · 清理 "+r.removed+" · 差异 "+r.issues.length+(r.issues.length?" · "+r.issues.slice(0,3).join("、"):""));
    }catch(e){new Notice("索引失败 "+(e instanceof Error?e.message:"请检查同步状态"))}
  }
  private hasWiki(){
    return this.vaultPort.exists("AGENTS.md")&&this.vaultPort.exists("wiki/index.md");
  }
  private installing?:Promise<number>;
  private ensureShared(){
    return this.installing??=setupShared(this.app,this.skillStore).finally(()=>{this.installing=undefined});
  }
  openUsage(){new UsagePanel(this).open()}
  async saveSettings(){await this.saveData(this.settings)}
  config(){return {...this.settings,apiKey:this.app.secretStorage.getSecret(SECRET_ID)??""}}
  transport:Transport=async(url,key,body)=>{
    let response;
    try {response=await requestUrl({url,method:"POST",headers:{Authorization:"Bearer "+key},contentType:"application/json",body:JSON.stringify(body),throw:false});}
    catch {throw new Error("无法连接模型 API，请检查端点和网络")}
    if(response.status<200||response.status>=300){
      let detail:unknown;
      try{detail=response.json;}catch{/* Non-JSON gateway error */}
      throw apiError(response.status,detail,key);
    }
    try {return response.json;}catch{throw new Error("模型 API 响应不是 JSON")}
  };
  async initializeWiki(){
    try{const files=await initialize(this.vaultPort);if(this.inboxControl)await this.vaultPort.mkdir(this.inboxControl.root.slice(0,-1));await this.ensureShared();await this.vaultPort.knowledge.sync(this.vaultPort,"auto");new Notice("Wiki 初始化完成，新增 "+files.length+" 个文档，共享索引已就绪");}catch(e){new Notice("初始化失败："+(e instanceof Error?e.message:String(e)))}
  }
  async installSkills(){
    try{if(this.hasWiki()){await this.ensureShared();new Notice("已检查并补齐 Wiki Skills 与索引规则");return}const files=await installBuiltinSkills(this.skillStore);new Notice("已安装 "+files.length+" 个缺失 Skills，现有文件未修改");}
    catch(e){new Notice("Skills 安装失败："+(e instanceof Error?e.message:String(e)))}
  }
  openWiki():Promise<void>{
    if(this.opening)return this.opening;
    this.opening=(async()=>{
      try{await revealWikiView(this.app.workspace,VIEW_TYPE);}
      catch(e){new Notice("无法打开 LLM Wiki Agent："+(e instanceof Error?e.message:String(e)));}
    })().finally(()=>{this.opening=undefined;});
    return this.opening;
  }
  onunload(){for(const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)){if(leaf.view instanceof WikiView)leaf.view.cancel();leaf.detach();}}
}
