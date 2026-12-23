import {lstat,mkdir,readFile,readdir,rename,unlink,writeFile} from "node:fs/promises";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {randomUUID} from "node:crypto";
import {KnowledgeIndex,pageDir,type IndexDisk,eligible} from "./knowledge-index";

const vault=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const full=(p:string)=>join(vault,p);
async function stat(p:string){
  try{
    const s=await lstat(full(p));
    if(s.isSymbolicLink())throw Error("拒绝符号链接 "+p);
    return s;
  }catch(e){if((e as NodeJS.ErrnoException).code==="ENOENT")return null;throw e}
}
async function paths(dir:string):Promise<string[]>{
  const result:string[]=[];
  for(const entry of await readdir(full(dir),{withFileTypes:true})){
    if(entry.name.startsWith(".")||entry.isSymbolicLink())continue;
    const p=dir+"/"+entry.name;
    if(entry.isDirectory())result.push(...await paths(p));
    else if(entry.isFile()&&eligible(p))result.push(p);
  }
  return result;
}
const disk:IndexDisk={
  async read(p){return await stat(p)?readFile(full(p),"utf8"):null},
  async write(p,data){
    await stat(p);
    const tmp=full(p)+"."+randomUUID()+".tmp";
    await writeFile(tmp,data,{flag:"wx",mode:0o600});
    try{await rename(tmp,full(p))}finally{await unlink(tmp).catch(()=>{})}
  },
  async list(){return await stat(pageDir)?(await readdir(full(pageDir))).map(n=>pageDir+"/"+n):[]},
  async remove(p){if((await stat(p))?.isFile())await unlink(full(p))}
};
async function main(){
  const [cmd,arg="",page="0"]=process.argv.slice(2);
  if(!["build","update","check","search","sections","catalog"].includes(cmd))throw Error("index.mjs build | update | check | catalog | search <关键词> [offset] | sections <wiki/路径> [offset]");
  if(!(await stat("wiki"))?.isDirectory())throw Error("缺少 wiki/，请从 Vault 的 .agents/skills/wiki-index/scripts 运行");
  for(const dir of [".agents",".agents/indexes",pageDir]){
    const info=await stat(dir);
    if(info&&!info.isDirectory())throw Error("目录不可用 "+dir);
    if(!info&&(cmd==="build"||cmd==="update"))await mkdir(full(dir),{recursive:true});
  }
  const files=await paths("wiki");
  const source={list:()=>files,read:(p:string)=>readFile(full(p),"utf8")};
  const index=new KnowledgeIndex(disk);
  if(cmd==="check"||cmd==="build"||cmd==="update"){
    const report=await index.sync(source,cmd);
    if(report.issues.length)process.exitCode=1;
    return report;
  }
  if(cmd==="sections"&&!files.includes(arg))throw Error("没有可索引的知识页 "+arg);
  if(cmd==="search"&&!arg.trim())throw Error("请输入检索词");
  const offset=Number(page);
  if(!Number.isSafeInteger(offset)||offset<0)throw Error("无效的分页偏移");
  const result=await index.find(source,cmd==="search"?arg:"",cmd==="search"?"":arg,offset);
  if(result.failures)process.exitCode=1;
  return result;
}
main().then(result=>console.log(JSON.stringify(result,null,2))).catch(e=>{
  console.error(e instanceof Error?e.message:"索引操作失败");process.exitCode=2;
});
