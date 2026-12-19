import {Modal} from "obsidian";
import type WikiPlugin from "./main";
import {emptyMeter,mergeUsage,usageText,type Meter} from "./meter";

export class UsagePanel extends Modal{
  private closed=false;
  constructor(private plugin:WikiPlugin){super(plugin.app)}
  onOpen(){
    this.titleEl.setText("Token 用量");
    void this.load().catch(()=>{if(!this.closed)this.contentEl.setText("无法读取本地统计，请检查同步状态。")});
  }
  onClose(){this.closed=true;this.contentEl.empty()}
  private async load(){
    const el=this.contentEl;
    el.setText("正在汇总本地记录…");
    const chat=emptyMeter(),jobs=emptyMeter(),all=emptyMeter();
    const {sessions,warnings}=await this.plugin.sessionRepo.list();
    if(this.closed)return;
    for(const s of sessions)mergeUsage(chat,s.usage);
    let skipped=warnings.length,unreported=0;
    const adapter=this.app.vault.adapter;
    const root=".agents/queue";
    if(await adapter.exists(root)){
      for(const dir of (await adapter.list(root)).folders){
        if(!/^\.agents\/queue\/(iphone|ipad|macos|windows|linux|android)$/.test(dir))continue;
        for(const file of (await adapter.list(dir)).files){
          if(this.closed)return;
          if(!file.startsWith(dir+"/")||!/^([a-f0-9]{64})\.json$/.test(file.slice(dir.length+1)))continue;
          try{
            const record=JSON.parse(await adapter.read(file));
            if(record.usage)mergeUsage(jobs,record.usage);
            else if(record.attempts)unreported++;
          }catch{skipped++}
        }
      }
    }
    if(this.closed)return;
    mergeUsage(all,chat);mergeUsage(all,jobs);
    el.empty();
    const group=(title:string,m:Meter)=>{
      el.createEl("h4",{text:title+" · "+m.reported+" 次有用量的响应"});
      el.createEl("p",{text:usageText(m)});
    };
    group("知识库累计",all);group("聊天（含归档）",chat);group("自动摄入（所有已同步平台）",jobs);
    el.createEl("small",{text:"基于本地可读记录，缓存命中已包含在输入中。未上报用量的会话或任务、丢失的记录和 PDF 按页解析费用无法计入。缺少用量的摄入记录 "+unreported+" 条，读取失败 "+skipped+" 条。"});
  }
}
