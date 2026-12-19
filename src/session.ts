import {sessionUsage,type Meter} from "./meter";
import type {AgentEvent,AgentMessage} from "@earendil-works/pi-agent-core";
import type {VaultPort} from "./vault";

export const SESSION_ROOT=".agents/sessions";
const LIMIT=8*1024*1024;
const ID=/^[a-f0-9]{32}$/;
const newId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
export const sessionPath=(id:string)=>{if(!ID.test(id))throw new Error("无效会话 ID");return SESSION_ROOT+"/"+id+".jsonl"};
export interface SessionStorage {
  list():Promise<string[]>;
  read(id:string):Promise<string>;
  create(id:string,content:string):Promise<void>;
  process(id:string,update:(content:string)=>string):Promise<void>;
}
export type RunStatus="complete"|"error"|"interrupted";
type Header={type:"header";version:1;id:string;title:string;mode:string;writable:boolean;at:number};
export type Entry=Header
  |{type:"run_start";runId:string;prompt:string;at:number}
  |{type:"message";runId:string;message:AgentMessage;at:number}
  |{type:"tool_start";runId:string;toolId:string;name:string;args:unknown;at:number}
  |{type:"tool_end";runId:string;toolId:string;name:string;isError:boolean;at:number}
  |{type:"run_end";runId:string;status:RunStatus;at:number}
  |{type:"rename";title:string;at:number}
  |{type:"archive";archived:boolean;at:number};
export type SessionInfo={usage?:Meter;id:string;title:string;mode:string;writable:boolean;created:number;updated:number;archived:boolean;status:RunStatus|"empty";lastPrompt:string;pendingTools:string[]};
function assert(condition:unknown):asserts condition {if(!condition)throw new Error("会话日志不完整或格式不受支持，已保留原文件");}
function parse(id:string,raw:string):Entry[]{
  assert(raw.length<=LIMIT&&raw.endsWith("\n"));
  const records=raw.slice(0,-1).split("\n").map(line=>JSON.parse(line));
  const h=records[0];assert(h?.type==="header"&&h.version===1&&h.id===id&&typeof h.title==="string"&&typeof h.mode==="string"&&typeof h.writable==="boolean");
  const runs=new Set<string>();
  for(const [i,r] of records.entries()){
    assert(r&&Number.isFinite(r.at));
    if(i===0)continue;
    if(r.type==="rename"){assert(typeof r.title==="string");continue;}
    if(r.type==="archive"){assert(typeof r.archived==="boolean");continue;}
    assert(typeof r.runId==="string");
    if(r.type==="run_start"){assert(!runs.has(r.runId)&&typeof r.prompt==="string");runs.add(r.runId);continue;}
    assert(runs.has(r.runId));
    switch(r.type){
      case "message":assert(r.message&&["assistant","toolResult"].includes(r.message.role)&&Array.isArray(r.message.content)&&r.message.content.every((c:any)=>c&&typeof c.type==="string"));break;
      case "tool_start": case "tool_end":assert(typeof r.toolId==="string"&&typeof r.name==="string"&&(r.type!=="tool_end"||typeof r.isError==="boolean"));break;
      case "run_end":assert(["complete","error","interrupted"].includes(r.status));break;
      default:assert(false);
    }
  }
  return records;
}
function info(records:Entry[]):SessionInfo{
  const h=records[0] as Header;
  const s:SessionInfo={id:h.id,title:h.title,mode:h.mode,writable:h.writable,created:h.at,updated:h.at,archived:false,status:"empty",lastPrompt:"",pendingTools:[]};
  let run="";const pending=new Map<string,string>();
  for(const r of records.slice(1)){
    s.updated=Math.max(s.updated,r.at);
    if(r.type==="rename")s.title=r.title;
    if(r.type==="archive")s.archived=r.archived;
    if(r.type==="run_start"){run=r.runId;s.lastPrompt=r.prompt;s.status="interrupted";pending.clear();}
    if("runId" in r&&r.runId===run){
      if(r.type==="tool_start")pending.set(r.toolId,r.name);
      if(r.type==="tool_end")pending.delete(r.toolId);
      if(r.type==="run_end")s.status=r.status;
    }
  }
  s.pendingTools=[...pending.values()];return s;
}
// Only complete assistant/tool-result batches may be replayed as model context.
// A prior run may have stopped between a write and its result; never re-execute it.
export function safeHistory(messages:AgentMessage[]):AgentMessage[]{
  const out:AgentMessage[]=[];
  for(let i=0;i<messages.length;i++){
    const m=messages[i];
    if(m.role==="user"){out.push(m);continue;}
    if(m.role!=="assistant"||["error","aborted","length"].includes(m.stopReason))continue;
    const calls=m.content.filter(c=>c.type==="toolCall");
    if(!calls.length){out.push(m);continue;}
    const expected=new Set(calls.map(c=>c.id));
    const batch:AgentMessage[]=[];
    let j=i+1;
    while(j<messages.length){
      const result=messages[j];
      if(result.role!=="toolResult")break;
      if(!expected.delete(result.toolCallId)){batch.length=0;break;}
      batch.push(result);j++;
    }
    if(expected.size===0&&batch.length===calls.length){out.push(m,...batch);i=j-1;}
  }
  return out;
}
function redact<T>(value:T,secret:string):T{
  return JSON.parse(JSON.stringify(value,(_key,v)=>typeof v==="string"&&secret?v.split(secret).join("[已隐藏]"):v));
}
export class Session {
  private records:Entry[];
  constructor(private storage:SessionStorage,private raw:string,id:string){this.records=parse(id,raw);}
  get info(){return info(this.records);}
  get entries():readonly Entry[]{return this.records;}
  get history(){
    const messages:AgentMessage[]=[];
    for(const r of this.records){
      if(r.type==="run_start")messages.push({role:"user",content:r.prompt,timestamp:r.at});
      if(r.type==="message")messages.push(r.message);
    }
    return safeHistory(messages);
  }
  private async append(record:Entry){
    const expected=this.raw,next=expected+JSON.stringify(record)+"\n";
    if(next.length>LIMIT)throw new Error("会话日志已达大小上限，请新建会话或导出历史");
    await this.storage.process(this.info.id,current=>{
      if(current!==expected)throw new Error("会话已被其他窗口或同步更新，请重新打开历史会话");
      return next;
    });
    this.raw=next;this.records.push(record);
  }
  async start(prompt:string,secret=""){
    if(this.info.archived)throw new Error("会话已归档，请恢复后继续");
    const runId=newId();
    await this.append({type:"run_start",runId,prompt:redact(prompt,secret),at:Date.now()});
    return runId;
  }
  async event(runId:string,e:AgentEvent,secret=""){
    const at=Date.now();
    let entry:Entry|undefined;
    if(e.type==="message_end"&&(e.message.role==="assistant"||e.message.role==="toolResult"))entry={type:"message",runId,message:e.message,at};
    if(e.type==="tool_execution_start")entry={type:"tool_start",runId,toolId:e.toolCallId,name:e.toolName,args:e.args,at};
    if(e.type==="tool_execution_end")entry={type:"tool_end",runId,toolId:e.toolCallId,name:e.toolName,isError:e.isError,at};
    if(entry?.type==="message"){
      const message=entry.message;
      if(message.role==="assistant"){
        entry.message={...message,errorMessage:message.errorMessage?redact(message.errorMessage,secret):undefined,
          content:message.content.map(c=>c.type==="toolCall"?{...c,arguments:redact(c.arguments,secret)}:c.type==="text"?{...c,text:redact(c.text,secret)}:c.type==="thinking"?{...c,thinking:redact(c.thinking,secret)}:c)};
      }else if(message.role==="toolResult")entry.message={...message,content:message.content.map(c=>c.type==="text"?{...c,text:redact(c.text,secret)}:c),details:message.details===undefined?undefined:redact(message.details,secret)};
    }
    if(entry?.type==="tool_start"&&entry.args!==undefined)entry.args=redact(entry.args,secret);
    if(entry)await this.append(entry);
  }
  async finish(runId:string,status:RunStatus){await this.append({type:"run_end",runId,status,at:Date.now()});}
  async rename(title:string){title=title.trim().slice(0,100);if(!title)throw new Error("请输入会话名称");await this.append({type:"rename",title,at:Date.now()});}
  async archive(archived:boolean){await this.append({type:"archive",archived,at:Date.now()});}
  async exportMarkdown(vault:VaultPort){
    const s=this.info, path="raw/conversations/"+s.id+".md";
    const lines=["# "+s.title.replace(/[\r\n]/g," "), "", "会话 ID："+s.id,"模式："+s.mode,"状态："+s.status,""];
    for(const r of this.entries){
      if(r.type==="run_start")lines.push("## 用户",r.prompt,"");
      if(r.type==="message"&&r.message.role==="assistant"){
        lines.push("## Wiki Agent",r.message.content.filter(c=>c.type==="text").map(c=>c.text).join("\n"),r.message.errorMessage??"","");
      }
      if(r.type==="tool_start")lines.push("- 工具："+r.name+"（开始）");
      if(r.type==="tool_end")lines.push("- 工具："+r.name+"（"+(r.isError?"失败":"完成")+"）");
      if(r.type==="run_end")lines.push("- 任务状态："+r.status,"");
    }
    await vault.mkdir("raw/conversations");
    if(vault.exists(path))throw new Error("导出文件已存在，不会覆盖："+path);
    await vault.create(path,lines.join("\n"));return path;
  }
}
export class SessionRepo {
  constructor(private storage:SessionStorage){}
  async create(prompt:string,mode:string,writable:boolean,secret=""){
    const id=newId(),at=Date.now();
    const header:Header={type:"header",version:1,id,title:redact(prompt,secret).replace(/\s+/g," ").slice(0,45)||"新会话",mode,writable,at};
    const raw=JSON.stringify(header)+"\n";
    await this.storage.create(id,raw);return new Session(this.storage,raw,id);
  }
  async open(id:string){sessionPath(id);return new Session(this.storage,await this.storage.read(id),id);}
  async list(){
    const sessions:SessionInfo[]=[],warnings:string[]=[];
    for(const id of await this.storage.list()){
      if(!ID.test(id))continue;
      try{const s=await this.open(id);sessions.push({...s.info,usage:sessionUsage(s.entries).session});}catch{warnings.push(id+"：文件无法读取（不会修改原文件）");}
    }
    return {sessions:sessions.sort((a,b)=>b.updated-a.updated),warnings};
  }
}
