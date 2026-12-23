import {it,expect,afterEach} from "vitest";
import {execFileSync} from "node:child_process";
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync,rmSync,existsSync,symlinkSync,renameSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,dirname} from "node:path";
import type {App} from "obsidian";
import {KnowledgeIndex,sha,pageDir,root,type IndexDisk} from "../src/knowledge-index";
import {INDEX_CLI,BUILTIN_SKILLS} from "../src/builtin-skills";
import {setupShared,marker,scriptPath,indexDisk} from "../src/shared-index";
import {ObsidianSkills} from "../src/obsidian-skills";
import {parseSkill} from "../src/skills";

const file="wiki/concepts/前端 路由.md",body="# 微前端\n按规则选择应用\n## 路由冲突\n设置 activeRule";
const manifest=root+"/manifest.json";
const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{force:true,recursive:true})});
function fixture(){
  const data=new Map<string,string>();
  const folders=new Set<string>();
  const adapter={
    exists:async(p:string)=>data.has(p)||folders.has(p),
    mkdir:async(p:string)=>{folders.add(p)},
    write:async(p:string,s:string)=>{data.set(p,s)},
    read:async(p:string)=>data.get(p)!,
    process:async(p:string,f:(s:string)=>string)=>{data.set(p,f(data.get(p)!))},
    list:async(p:string)=>({files:[...data.keys()].filter(k=>k.startsWith(p+"/"))}),
    remove:async(p:string)=>{data.delete(p)}
  };
  const app={vault:{adapter,getFileByPath:()=>null}} as unknown as App;
  const disk=indexDisk(app.vault.adapter);
  const source={list:()=>[...data.keys()],read:adapter.read,stamp:(p:string)=>String(data.get(p)?.length)};
  return {app,source,disk,data,index:new KnowledgeIndex(disk)};
}
it("installs a standalone Skill and migrates rules once without replacing custom edits",async()=>{
  const {app,data}=fixture(),store=new ObsidianSkills(app);
  data.set("AGENTS.md","我的约定");const skill=".agents/skills/wiki-query/SKILL.md";
  data.set(skill,"---\nname: wiki-query\ndescription: 自定义查询\n---\n自定义查询");
  expect(await setupShared(app,store)).toBe(2);
  expect(await setupShared(app,store)).toBe(0);
  expect(data.get("AGENTS.md")).toContain("我的约定");
  expect(data.get(skill)?.split(marker)).toHaveLength(2);
  expect(data.get(skill)).toContain("自定义查询");
  expect(data.get(scriptPath)).toEqual(INDEX_CLI);
  for(const [name,text] of Object.entries(BUILTIN_SKILLS))expect(parseSkill(text,name,"builtin").name).toBe(name);
  expect(parseSkill(BUILTIN_SKILLS["wiki-index"],"wiki-index","builtin").writable).toBe(false);
  data.set(scriptPath,"custom");
  await expect(setupShared(app,store)).rejects.toThrow("已保留");
  expect(data.get(scriptPath)).toBe("custom");
});
it("persists, validates, repairs and prunes only managed derived data",async()=>{
  const {data,index,source,disk}=fixture();
  data.set(file,body);data.set("wiki/index.md","nav");data.set("raw/a.md","private");
  expect(await index.sync(source,"build")).toMatchObject({pages:1,changed:1});
  const key=pageDir+"/"+await sha(file)+".json";
  expect(JSON.parse(data.get(key)!).page.sections[1].start).toBe(3);
  expect(await index.sync(source)).toMatchObject({changed:0});
  data.set(key,"broken");
  expect((await index.sync(source,"check")).issues).toContain(file);
  expect(data.get(key)).toBe("broken");
  expect(await new KnowledgeIndex(disk).find(source,"路由冲突")).toMatchObject({total:1});
  expect((await index.sync(source)).changed).toBe(1);
  data.set(file,body.replace("微前端","数据库"));
  expect((await index.sync(source)).changed).toBe(1);
  data.delete(file);data.set(pageDir+"/mine.json","custom");
  expect((await index.sync(source)).removed).toBe(1);
  expect(data.has(key)).toBe(false);expect(data.has(pageDir+"/mine.json")).toBe(true);
  expect(data.get("raw/a.md")).toBe("private");
  await expect(disk.write("wiki/b.md","bad")).rejects.toThrow();
});
it("uses the same on-disk format on Node and mobile, with read-only search and check",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"wiki test "));dirs.push(dir);
  const put=(p:string,s:string)=>{mkdirSync(dirname(join(dir,p)),{recursive:true});writeFileSync(join(dir,p),s)};
  put(scriptPath,INDEX_CLI);put(file,body);put("raw/secret.md","private");
  const cli=(...args:string[])=>JSON.parse(execFileSync(process.execPath,[join(dir,scriptPath),...args],{encoding:"utf8",cwd:tmpdir()}));
  expect(cli("search","微前端").total).toBe(1);expect(existsSync(join(dir,manifest))).toBe(false);
  expect(()=>cli("check")).toThrow();
  expect(cli("build").changed).toBe(1);
  const {index,source,data}=fixture();data.set(file,body);await index.sync(source);
  for(const [p,value] of data)expect(readFileSync(join(dir,p),"utf8")).toBe(value);
  expect(cli("check").issues).toEqual([]);
  expect(cli("search","路由")).toEqual(await index.find(source,"路由"));
  expect(cli("sections",file).items[1].start).toBe(3);
  expect(cli("catalog").items[0].count).toBe(1);
  renameSync(join(dir,file),join(dir,"wiki/new.md"));
  expect(cli("update")).toMatchObject({changed:1,removed:1});
  expect(cli("update").changed).toBe(0);
  symlinkSync(join(dir,"raw/secret.md"),join(dir,"wiki/leak.md"));
  expect(cli("search","private").total).toBe(0);
});
it("falls back to Markdown when the index cannot be read",async()=>{
  const disk={read:async()=>{throw Error("offline")}} as unknown as IndexDisk;
  expect(await new KnowledgeIndex(disk).find({list:()=>[file],read:async()=>body},"微前端")).toMatchObject({total:1});
});
it("serializes writes and skips unchanged sources on warm plugin events",async()=>{
  const {data,source,index}=fixture();
  data.set(file,body);
  const second="wiki/topics/test.md";data.set(second,"# second");
  let reads=0;
  const port={...source,read:async(p:string)=>{reads++;return source.read(p)}};
  await Promise.all([index.sync(port,"auto"),index.sync(port,"auto")]);
  expect(reads).toBe(2);
  data.set(file,body.replace("微前端","数据库"));index.invalidate(file);
  expect((await index.sync(port,"auto")).changed).toBe(1);
  expect(reads).toBe(3);
  expect((await index.sync(port,"check")).issues).toEqual([]);
});
it("does not publish a manifest when a source changes during indexing",async()=>{
  const {data,source,index}=fixture();
  data.set(file,body);
  await expect(index.sync({...source,read:async p=>{data.set(p,"changed");return body}})).rejects.toThrow("文件变化");
  expect(data.has(manifest)).toBe(false);
  expect((await index.sync(source)).changed).toBe(1);
});
