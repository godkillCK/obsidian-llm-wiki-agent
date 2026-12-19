import {checkAbort,visiblePath,type VaultPort} from "./vault";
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
export class KnowledgeIndex{
  private pages=new Map<string,Page>();
  clear(){this.pages.clear()}
  invalidate(path:string){this.pages.delete(path)}
  async find(port:VaultPort,query="",path="",offset=0,signal?:AbortSignal){
    const paths=new Set(port.list().filter(p=>p.startsWith("wiki/")&&visiblePath(p)&&!/^wiki\/(index|log|overview)\.md$/i.test(p)));
    for(const key of this.pages.keys())if(!paths.has(key))this.pages.delete(key);
    const pages:Page[]=[];
    let failures=0;
    for(const key of paths){
      checkAbort(signal);
      if(path&&key!==path&&!key.startsWith(path+"/"))continue;
      const stamp=port.stamp?.(key);
      let page=this.pages.get(key);
      if(!page||!stamp||stamp!==page.stamp){
        try{
          page=extract(key,await port.read(key),stamp);
          if(stamp&&stamp===port.stamp?.(key))this.pages.set(key,page);
        }catch{failures++;this.pages.delete(key);continue;}
      }
      pages.push(page);
    }
    checkAbort(signal);
    const slice=<T>(items:T[],size:number)=>({total:items.length,failures,items:items.slice(offset,offset+size),next:offset+size<items.length?offset+size:null});
    const exact=pages.find(p=>p.path===path);
    if(exact)return {level:"sections",path,...slice(exact.sections,10)};
    const keys=terms(query);
    if(!keys.length&&!path){
      const dirs=new Map<string,Page[]>();
      for(const page of pages){
        const group=dirs.get(page.folder)??[];group.push(page);dirs.set(page.folder,group);
      }
      return {level:"folders",...slice([...dirs].sort(([a],[b])=>a.localeCompare(b)).map(([folder,group])=>({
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
    }).filter(p=>!keys.length||p.rank).sort((a,b)=>b.rank-a.rank||a.path.localeCompare(b.path));
    return {level:"pages",...slice(hits,6)};
  }
}
