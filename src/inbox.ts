import {mime} from "./attachments";
import type {Meter} from "./meter";
export type Host = "iphone"|"ipad"|"android"|"macos"|"windows"|"linux";
type Flags = Partial<Record<"isIosApp"|"isPhone"|"isTablet"|"isAndroidApp"|"isDesktopApp"|"isMacOS"|"isWin"|"isLinux", boolean>>;

export function hostFor(p: Flags): Host | undefined {
  if (p.isIosApp) return p.isTablet ? "ipad" : p.isPhone ? "iphone" : undefined;
  if (p.isAndroidApp) return "android";
  if (!p.isDesktopApp) return;
  if (p.isMacOS) return "macos";
  if (p.isWin) return "windows";
  if (p.isLinux) return "linux";
}

export async function digest(text: string|ArrayBuffer) {
  const bytes = await crypto.subtle.digest("SHA-256", typeof text==="string"?new TextEncoder().encode(text):text);
  return Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,"0")).join("");
}

export interface Job {
  path: string;
  hash: string;
  state: "pending"|"running"|"review"|"failed"|"done";
  usage?:Meter;
  error?:string;
  updated?:number;
  attempts: number;
  next: number;
}
interface Backend {
  read(path:string): Promise<string|ArrayBuffer>;
  load(hash:string): Promise<Job|null>;
  save(job:Job): Promise<void>;
  run(job:Job, beforeWrite:()=>Promise<void>): Promise<void>;
  stamp?(path:string):string|undefined;
  active():boolean;
  report(path:string, message:string):void;
}

// One consumer per platform. The file itself remains the recoverable queue input.
export class Inbox {
  readonly root: string;
  private seen = new Map<string,{hash:string; since:number}>();
  private finished=new Map<string,string>();
  private busy = false;
  runningPath="";
  async inspect(path:string){
    if(!this.owns(path))throw Error("路径不属于本机 Inbox");
    const content=await this.io.read(path);
    if(typeof content==="string"?!content.trim():!content.byteLength)throw Error("文件为空");
    const hash=await digest(content);
    return {hash,job:await this.io.load(hash)};
  }
  constructor(host:Host, private io:Backend) { this.root = "raw/inbox/"+host+"/"; }
  owns(path:string) {
    return path.startsWith(this.root) && (/\.md$/i.test(path)||!!mime(path))
      && !path.split("/").some(s=>!s || s.startsWith(".") || s.trim()!==s);
  }
  invalidate(path:string) { this.seen.delete(path); this.finished.delete(path); }
  async scan(paths:string[], retry?:string|Map<string,string>) {
    if (this.busy) return false;
    this.busy=true;
    try {
      const files=new Set(paths.filter(p=>this.owns(p)));
      for(const key of this.seen.keys()) if(!files.has(key)) this.invalidate(key);
      for(const key of this.finished.keys()) if(!files.has(key)) this.invalidate(key);
      for(const path of files) {
        if(!this.io.active()) break;
        if(retry instanceof Map?!retry.has(path):retry&&path!==retry)continue;
        try { await this.visit(path,!!retry,retry instanceof Map?retry.get(path):undefined); }
        catch(e) { const stamp=this.io.stamp?.(path);if(stamp&&e instanceof Error&&e.message.includes("超过 10 MiB"))this.finished.set(path,stamp);this.io.report(path,e instanceof Error?e.message:"队列读写失败"); }
      }
      return true;
    } finally { this.busy=false; }
  }
  private async visit(path:string,retry:boolean,expectedFailedHash?:string) {
    const stamp=this.io.stamp?.(path);
    if(retry)this.finished.delete(path);
    if(stamp && !retry && this.finished.get(path)===stamp)return;
    const text=await this.io.read(path);
    if(typeof text==="string"?!text.trim():!text.byteLength) {this.invalidate(path);if(retry)this.io.report(path,'文件为空');return;}
    const hash=await digest(text);
    let prior=this.seen.get(path);
    const job=await this.io.load(hash) ?? {path,hash,state:"pending",attempts:0,next:0};
    if(expectedFailedHash&&(hash!==expectedFailedHash||job.state!=="failed"))return;
    if(job.state==="done") {if(retry)this.io.report(path,"已完成，跳过重复摄入");if(stamp)this.finished.set(path,stamp);return;}
    if(retry) {
      prior={hash,since:Date.now()};
      this.seen.set(path,prior);
      delete job.error;
      job.state="pending"; job.attempts=0; job.next=0; job.path=path;
      await this.io.save(job);
    }
    if(job.state==="review"||job.state==="failed") {
      if(stamp) this.finished.set(path,stamp);
      return;
    }
    if(prior?.hash!==hash) {
      this.seen.set(path,{hash,since:Date.now()});
      if(!job.attempts) await this.io.save(job);
      return;
    }
    if((!retry&&Date.now()-prior.since<5000) || Date.now()<job.next || !this.io.active()) return;
    const check=async()=>{
      if(!this.io.active() || this.seen.get(path)!==prior || await digest(await this.io.read(path))!==hash)
        throw Error("来源已变化或摄入暂停");
    };
    await check();
    if(job.attempts>=4){job.state="failed";await this.io.save(job);return;}
    job.path=path;
    job.state="running";
    job.attempts++;
    await this.io.save(job);
    this.runningPath=path;
    if(retry)this.io.report(path,"正在重试");
    let touched=false;
    try {
      await this.io.run(job,async()=>{
        await check();
        // A crash during writes may have committed some edits. Never replay blindly.
        touched=true;
        job.state="review";
        await this.io.save(job);
        await check();
      });
      await check();
      if(!touched) throw Error("未写入知识页");
      delete job.error;job.state="done";
    } catch(e) {
      const permanent=e instanceof Error&&/DeepSeek PDF|模型 API HTTP (400|401|403|404|413|415|422)\b/.test(e.message);
      job.state=touched?"review":permanent||job.attempts>=4?"failed":"pending";
      job.next=Date.now()+[10000,30000,120000,120000][Math.min(job.attempts-1,3)];
      job.error=(e instanceof Error?e.message:"摄入失败").replace(/(?:Bearer |sk-|data:[^,]+;base64,)[^ ]+/gi,"[隐藏]").slice(0,300);
      this.io.report(path,job.error+" · "+job.state);
    }finally{this.runningPath="";}
    await this.io.save(job);
    if(job.state==="done") this.io.report(path,"已完成");
  }
}
