import {checkAbort,visiblePath} from "./paths";
import type {VaultPort} from "./vault";
export type Source=Pick<VaultPort,"list"|"stamp"|"read">;
type Section={heading:string;start:number;end:number;summary:string};
type Page={path:string;folder:string;title:string;summary:string;meta:string;sections:Section[];stamp?:string};
const clean=(s:string)=>s.replace(/\s+/g," ").trim();
function extract(path:string,body:string,stamp?:string):Page{
  const lines=body.split(/\r?\n/);
  let from=0;
  if(lines[0]?.trim()==="---"){
    const end=lines.indexOf("---",1);
    if(end>0)from=end+1;
  }
  const meta=lines.slice(0,from).join(" ");
  let title=path.split("/").pop()!.slice(0,-3);
  const sections:Section[]=[];
  let start=from+1,heading=title,summary="",code=false;
  const finish=(end:number)=>{
    if(start<=end&&(summary||heading))sections.push({heading,start,end,summary:clean(summary).slice(0,240)});
    summary="";
  };
  for(let i=from;i<lines.length;i++){
    const line=lines[i].trim();
    if(/^(?:```|~~~)/.test(line)){code=!code;continue}
    if(code)continue;
    const h=/^(#{1,6})\s+(.+)/.exec(line);
    if(h){
      finish(i);start=i+1;heading=h[2].slice(0,120);
      if(h[1]==="#"&&!sections.length)title=heading;
    }else if(summary.length<240&&line)summary+=" "+line.slice(0,240);
  }
  finish(lines.length);
  const explicit=lines.slice(0,from).find(l=>/^(summary|description):\s+/.test(l))?.replace(/^\w+:\s+/,"");
  return {path,folder:path.slice(0,path.lastIndexOf("/")),title,meta:meta.slice(0,1200),
    summary:(explicit||sections.find(s=>s.summary)?.summary||title).slice(0,180),sections,stamp};
}
function terms(q:string){
  const words=q.toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\p{N}_+.\-]+/gu)??[];
  return [...new Set(words.flatMap(w=>/^[\p{Script=Han}]{3,}$/u.test(w)?
    [w,...Array.from({length:w.length-1},(_,i)=>w.slice(i,i+2))]:[w]))].slice(0,48);
}
export const root=".agents/indexes";
export const pageDir=root+"/pages";
export interface IndexDisk {
  read(path:string):Promise<string|null>;
  write(path:string,data:string):Promise<void>;
  list():Promise<string[]>;
  remove(path:string):Promise<void>;
}
export function eligible(p:string){
  return p.startsWith("wiki/")&&visiblePath(p)&&!/^wiki\/(index|log|overview)\.md$/i.test(p);
}
export async function sha(value:string){
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
const format="llm-wiki-index/1";
const serialize=(value:unknown)=>JSON.stringify(value)+"\n";
function parse(raw:string|null){
  try{return raw?JSON.parse(raw):null}catch{return null}
}
function order(a:string,b:string){return a<b?-1:a>b?1:0}
async function cached(raw:string|null,path:string,hash:string):Promise<Page|undefined>{
  const data=parse(raw);
  if(data?.format!==format||data.hash!==hash||data.page?.path!==path||
    !Array.isArray(data.page.sections)||!data.page.sections.every((s:Section)=>s&&typeof s.heading==="string"&&typeof s.summary==="string"&&Number.isInteger(s.start)&&Number.isInteger(s.end))||
    !["folder","title","summary","meta"].every(k=>typeof data.page[k]==="string"))return;
  if(data.checksum===await sha(serialize(data.page)))return data.page;
}
export class KnowledgeIndex{
  constructor(private disk?:IndexDisk){}
  private chain=Promise.resolve();
  private hashes=new Map<string,{hash:string;id:string;stamp?:string}>();
  sync(port:Source,mode:"build"|"update"|"check"|"auto"="update"){
    const task=this.chain.then(()=>this.reconcile(port,mode));
    this.chain=task.then(()=>{},()=>{});
    return task;
  }
  private async reconcile(port:Source,mode:"build"|"update"|"check"|"auto"){
    const disk=this.disk;
    if(!disk)throw Error("索引存储未配置");
    const check=mode==="check";
    const paths=[...new Set(port.list().filter(eligible))].sort(order);
    const expected=new Set<string>();
    const entries:{path:string;id:string;hash:string}[]=[];
    const issues:string[]=[];
    let changed=0,removed=0;
    for(const path of paths){
      const known=this.hashes.get(path);
      const id=known?.id??await sha(path),file=pageDir+"/"+id+".json";
      expected.add(file);
      const stamp=port.stamp?.(path);
      if(mode==="auto"&&stamp&&known?.stamp===stamp&&this.pages.get(path)?.stamp===stamp){
        entries.push({path,id,hash:known.hash});continue;
      }
      const body=await port.read(path),hash=await sha(body);
      const raw=await disk.read(file);
      const page=(mode==="update"||mode==="auto"?await cached(raw,path,hash):undefined)??extract(path,body);
      const record=serialize({format,hash,checksum:await sha(serialize(page)),page});
      if(stamp&&port.stamp?.(path)!==stamp)throw Error("索引期间文件变化 "+path);
      if(raw!==record){
        if(check)issues.push(path);
        else{await disk.write(file,record);changed++;}
      }
      this.pages.set(path,{...page,stamp});
      if(!check)this.hashes.set(path,{hash,id,stamp});
      else if(raw!==record)this.hashes.delete(path);
      entries.push({path,id,hash});
    }
    const existing=new Set(paths);
    const latest=port.list().filter(eligible);
    if(latest.length!==paths.length||latest.some(p=>!existing.has(p)))throw Error("索引期间文件列表已变化");
    for(const key of this.pages.keys())if(!existing.has(key))this.invalidate(key);
    const manifest=root+"/manifest.json";
    const raw=await disk.read(manifest);
    const next=serialize({format,entries});
    if(raw!==next){
      if(check)issues.push(manifest);
      else await disk.write(manifest,next);
    }
    const current=new Set(port.list());
    for(const file of await disk.list()){
      if(expected.has(file)||!/^\.agents\/indexes\/pages\/[0-9a-f]{64}\.json$/.test(file))continue;
      const old=parse(await disk.read(file));
      if(old?.format!==format||typeof old.page?.path!=="string"||!eligible(old.page.path)||
        file!==pageDir+"/"+await sha(old.page.path)+".json")continue;
      if(check)issues.push(file);
      else if(!current.has(old.page.path)){await disk.remove(file);removed++;}
    }
    return {pages:paths.length,changed,removed,issues};
  }
  private pages=new Map<string,Page>();
  clear(){this.pages.clear();this.hashes.clear()}
  invalidate(path:string){this.pages.delete(path);this.hashes.delete(path)}
  async find(port:Source,query="",path="",offset=0,signal?:AbortSignal){
    const paths=new Set(port.list().filter(eligible));
    for(const key of this.pages.keys())if(!paths.has(key))this.invalidate(key);
    const pages:Page[]=[];
    let failures=0;
    for(const key of paths){
      checkAbort(signal);
      if(path&&key!==path&&!key.startsWith(path+"/"))continue;
      const stamp=port.stamp?.(key);
      let page=this.pages.get(key);
      if(!page||!stamp||stamp!==page.stamp){
        try{
          const body=await port.read(key);
          let saved:Page|undefined;
          if(this.disk){
            try{saved=await cached(await this.disk.read(pageDir+"/"+await sha(key)+".json"),key,await sha(body));}
            catch{/* A missing or unavailable cache must never hide the note. */}
          }
          page=saved?{...saved,stamp}:extract(key,body,stamp);
          if(stamp&&stamp===port.stamp?.(key))this.pages.set(key,page);
        }catch{failures++;this.pages.delete(key);continue;}
      }
      pages.push(page);
    }
    checkAbort(signal);
    pages.sort((a,b)=>order(a.path,b.path));
    const slice=<T>(items:T[],size:number)=>({total:items.length,failures,items:items.slice(offset,offset+size),next:offset+size<items.length?offset+size:null});
    const exact=pages.find(p=>p.path===path);
    if(exact)return {level:"sections",path,...slice(exact.sections,10)};
    const keys=terms(query);
    if(!keys.length&&!path){
      const dirs=new Map<string,Page[]>();
      for(const page of pages){
        const group=dirs.get(page.folder)??[];group.push(page);dirs.set(page.folder,group);
      }
      return {level:"folders",...slice([...dirs].sort(([a],[b])=>order(a,b)).map(([folder,group])=>({
        folder,count:group.length,topics:group.slice(0,4).map(p=>p.title.slice(0,48))})),16)};
    }
    const score=(s:string)=>{const text=s.toLowerCase();return keys.reduce((n,k)=>n+(text.includes(k)?Math.min(8,k.length):0),0)};
    const hits=pages.map(p=>{
      let best:Section|undefined,top=0;
      for(const section of p.sections){
        const n=score(section.heading)*2+score(section.summary);
        if(n>top){best=section;top=n;}
      }
      const rank=score(p.title+" "+p.path)*5+score(p.meta)*2+score(p.summary)+top;
      return {path:p.path,title:p.title,summary:p.summary,match:best,rank};
    }).filter(p=>!keys.length||p.rank).sort((a,b)=>b.rank-a.rank||order(a.path,b.path));
    return {level:"pages",...slice(hits,6)};
  }
}
