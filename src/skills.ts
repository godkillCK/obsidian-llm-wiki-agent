import {parseDocument} from "yaml";
import {BUILTIN_SKILLS,INDEX_CLI} from "./builtin-skills";
import {checkAbort} from "./vault";

export const SKILL_ROOT=".agents/skills";
const MAX_SKILLS=100;
const MAX_SKILL_CHARS=24000;
const NAME=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface SkillStore {
  exists(path:string):Promise<boolean>;
  folders(path:string):Promise<string[]>;
  read(path:string):Promise<string>;
  create(path:string,content:string):Promise<void>;
  mkdir(path:string):Promise<void>;
}
export interface Skill {
  name:string;
  description:string;
  body:string;
  path:string;
  source:"vault"|"builtin";
  writable:boolean;
}
export interface SkillCatalog {skills:Skill[];warnings:string[];}

export function validSkillName(name:string):boolean{
  return typeof name==="string"&&name.length<=64&&NAME.test(name);
}
export function skillPath(name:string):string{
  if(!validSkillName(name))throw new Error("Skill 名称无效");
  return SKILL_ROOT+"/"+name+"/SKILL.md";
}
export function parseSkill(text:string,folder:string,source:Skill["source"]):Skill{
  const path=skillPath(folder);
  if(text.length>MAX_SKILL_CHARS)throw new Error("SKILL.md 超过 24000 字符");
  const match=/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if(!match)throw new Error("缺少 YAML Frontmatter");
  const doc=parseDocument(match[1],{schema:"core",uniqueKeys:true});
  if(doc.errors.length||doc.warnings.length)throw new Error("YAML Frontmatter 无效");
  const data=doc.toJS({maxAliasCount:0});
  if(!data||typeof data.name!=="string"||data.name!==folder||!validSkillName(data.name))throw new Error("name 必须与目录名一致");
  if(typeof data.description!=="string"||!data.description.trim()||data.description.length>1024)throw new Error("description 必须是 1–1024 字符的文本");
  if(!match[2].trim())throw new Error("SKILL.md 缺少指令正文");
  // Access is a host policy, not a model instruction. Query and lint are always read-only.
  const writable=folder!=="wiki-query"&&folder!=="wiki-lint"&&folder!=="wiki-index"&&data.metadata?.["wiki-access"]==="write";
  return {name:folder,description:data.description.trim(),body:match[2].trim(),path,source,writable};
}
export function builtinSkill(name:string):Skill {
  if(!Object.prototype.hasOwnProperty.call(BUILTIN_SKILLS,name))throw new Error("未知内置 Skill");
  return parseSkill(BUILTIN_SKILLS[name],name,"builtin");
}

/** Only scan direct children of the single project-level Skills root. */
export async function discoverSkills(store:SkillStore):Promise<SkillCatalog>{
  const warnings:string[]=[];
  let folders:string[]=[];
  try{
    if(await store.exists(SKILL_ROOT))folders=await store.folders(SKILL_ROOT);
  }catch{warnings.push("无法读取 "+SKILL_ROOT+"；请检查 iCloud 同步或目录权限");}
  const names=folders
    .filter(p=>p.startsWith(SKILL_ROOT+"/"))
    .map(p=>p.slice(SKILL_ROOT.length+1))
    .filter(validSkillName)
    .sort();
  if(names.length>MAX_SKILLS)warnings.push("Skills 超过 "+MAX_SKILLS+" 个，仅扫描前 "+MAX_SKILLS+" 个及内置名称");
  const candidates=new Set([...Object.keys(BUILTIN_SKILLS),...names.slice(0,MAX_SKILLS)]);
  const skills:Skill[]=[];
  for(const name of candidates){
    const path=skillPath(name);
    try{
      if(await store.exists(path))skills.push(parseSkill(await store.read(path),name,"vault"));
      else if(Object.prototype.hasOwnProperty.call(BUILTIN_SKILLS,name))skills.push(builtinSkill(name));
    }catch(e){warnings.push(path+"："+(e instanceof Error?e.message:"读取失败"));}
  }
  return {skills,warnings};
}

/** Explicit user action: create only missing files; never overwrite custom or malformed skills. */
export async function installBuiltinSkills(store:SkillStore):Promise<string[]>{
  await store.mkdir(SKILL_ROOT);
  const created:string[]=[];
  for(const [name,content] of Object.entries(BUILTIN_SKILLS)){
    const path=skillPath(name);
    if(await store.exists(path))continue;
    await store.mkdir(SKILL_ROOT+"/"+name);
    if(await store.exists(path))continue;
    await store.create(path,content);created.push(path);
  }
  const dir=SKILL_ROOT+"/wiki-index/scripts";
  await store.mkdir(dir);
  if(!await store.exists(dir+"/index.mjs"))await store.create(dir+"/index.mjs",INDEX_CLI);
  return created;
}

export function skillReferencePath(skill:Skill,relative:string):string{
  if(skill.source!=="vault")throw new Error("内置 Skill 未安装，没有 Vault 引用文件");
  if(typeof relative!=="string"||relative.length>240||!relative.startsWith("references/")||!relative.endsWith(".md")||
     /[\\\x00-\x1f:*?"<>|]/.test(relative)||
     relative.split("/").some(p=>!p||p.startsWith(".")||p!==p.trim()))throw new Error("仅允许该 Skill 下 references/ 的 Markdown 相对路径");
  return SKILL_ROOT+"/"+skill.name+"/"+relative;
}
export async function readSkillReference(store:SkillStore,skill:Skill,relative:string,signal?:AbortSignal){
  checkAbort(signal);
  const path=skillReferencePath(skill,relative);
  const content=await store.read(path);checkAbort(signal);
  if(content.length>16000)return {path,content:content.slice(0,16000),truncated:true};
  return {path,content,truncated:false};
}
