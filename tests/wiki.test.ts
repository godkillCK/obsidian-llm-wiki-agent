import {describe,it,expect} from "vitest";
import {WikiVault,initialize,safePath,replaceUnique,type VaultPort} from "../src/vault";
import {wikiTools} from "../src/tools";
import {createWikiAgent} from "../src/agent";
import {compatibleStream, modelFor, type ProviderConfig, type Transport} from "../src/provider";
import {builtinSkill,discoverSkills,type SkillStore,parseSkill,installBuiltinSkills,skillReferencePath} from "../src/skills";
import {normalizeContext} from "@earendil-works/pi-ai/utils/transcript";

class MemoryVault implements VaultPort {
  files=new Map<string,string>();
  folders=new Set<string>();
  list(){return [...this.files.keys()]}
  exists(p:string){return this.files.has(p)||this.folders.has(p)}
  async read(p:string){if(!this.files.has(p))throw Error("missing "+p);return this.files.get(p)!}
  async create(p:string,c:string){if(this.exists(p))throw Error("exists");this.files.set(p,c)}
  async process(p:string,f:(s:string)=>string){this.files.set(p,f(await this.read(p)))}
  async mkdir(p:string){this.folders.add(p)}
  resolveLink(link:string,_from:string){return this.list().find(p=>p===link||p===link+".md"||p.endsWith("/"+link+".md"))??null}
}
const config:ProviderConfig={baseUrl:"https://example.test/v1",model:"test-model",maxTokens:4096,contextWindow:32768,apiKey:"secret-key"};
const allow=async()=>true;
const textResponse=(content:string)=>({choices:[{finish_reason:"stop",message:{role:"assistant",content}}]});
const toolResponse=(name:string,args:unknown,id="call_1")=>({choices:[{finish_reason:"tool_calls",message:{role:"assistant",content:null,tool_calls:[{id,type:"function",function:{name,arguments:JSON.stringify(args)}}]}}]});

describe("Wiki Vault",()=>{
  it("initializes idempotently without overwriting",async()=>{
    const v=new MemoryVault();await v.create("AGENTS.md","custom");
    expect(await initialize(v)).toEqual(["CLAUDE.md","wiki/index.md","wiki/overview.md","wiki/log.md"]);
    expect(await initialize(v)).toEqual([]);
    expect(await v.read("AGENTS.md")).toBe("custom");
  });
  it.each(["../wiki/x.md","wiki/../raw/x.md","wiki/.obsidian/x.md","wiki\\x.md","/wiki/x.md","wiki//x.md","raw/x.md","AGENTS.md","wiki/x.pdf"])("rejects unsafe write %s",p=>expect(()=>safePath(p,true)).toThrow());
  it("rejects non-unique exact replacements",()=>expect(()=>replaceUnique("aaa","aa","b")).toThrow());
  it("blocks read-only mode, rejects approval and detects concurrent edits",async()=>{
    const v=new MemoryVault();await v.create("wiki/foo.md","old");
    await expect(new WikiVault(v,allow,false).edit("wiki/foo.md","old","new")).rejects.toThrow("只读");
    await expect(new WikiVault(v,async()=>false,true).edit("wiki/foo.md","old","new")).rejects.toThrow("拒绝");
    expect(await v.read("wiki/foo.md")).toBe("old");
    await expect(new WikiVault(v,async()=>{v.files.set("wiki/foo.md","concurrent");return true},true).edit("wiki/foo.md","old","new")).rejects.toThrow("审核期间");
    expect(await v.read("wiki/foo.md")).toBe("concurrent");
  });
  it("creates, edits and appends only after approval",async()=>{
    const v=new MemoryVault();await initialize(v);
    const approvals:string[]=[];
    const wiki=new WikiVault(v,async c=>{approvals.push(c.path);return true},true);
    await wiki.create("wiki/concepts/foo.md","old");await wiki.edit("wiki/concepts/foo.md","old","new");
    const log=await v.read("wiki/log.md");
    await wiki.appendLog("## ingest");
    expect(await v.read("wiki/concepts/foo.md")).toBe("new");
    expect(await v.read("wiki/log.md")).toBe(log+"\n## ingest\n");
    expect(approvals).toHaveLength(3);
    await expect(wiki.edit("wiki/log.md","ingest","other")).rejects.toThrow("append_log");
    expect(wikiTools(wiki,false).map(x=>x.name)).not.toContain("edit_note");
  });
  it("search and lint surface evidence and missing links",async()=>{
    const v=new MemoryVault(); await initialize(v);
    await v.create("raw/articles/test.md","agent source");
    await v.create("wiki/concepts/Test.md","---\ntype: concept\nstatus: draft\nsources: []\n---\nagent [[Missing]]");
    const wiki=new WikiVault(v,allow,false);
    expect((await wiki.search("agent","all")).results.map(r=>r.path)).toEqual(expect.arrayContaining(["raw/articles/test.md","wiki/concepts/Test.md"]));
    const lint=await wiki.lint();
    expect(lint.missing).toContain("wiki/concepts/Test.md → Missing");
    expect(lint.missingEvidence).toContain("wiki/concepts/Test.md");
  });
});
describe("Real Pi loop with mock model",()=>{
  it("executes read tool and returns result to model",async()=>{
    const v=new MemoryVault();await v.create("raw/notes/a.md","evidence");
    let calls=0;const events:string[]=[];
    const transport:Transport=async(url,key,body:any)=>{
      expect(url).toBe("https://example.test/v1/chat/completions");expect(key).toBe("secret-key");
      expect(body.tools.map((x:any)=>x.function.name)).not.toContain("edit_note");
      if(calls++===0)return toolResponse("read_note",{path:"raw/notes/a.md"});
      expect(body.messages.at(-1).role).toBe("tool");expect(body.messages.at(-1).content).toContain("evidence");
      return textResponse("已读取 [[raw/notes/a]]");
    };
    const agent=createWikiAgent({vault:v,skill:builtinSkill("wiki-query"),catalog:{skills:[],warnings:[]},approve:allow,config,transport,schema:"",onEvent:e=>events.push(e.type),maxSteps:10});
    await agent.prompt("读取原始资料");
    expect(calls).toBe(2);expect(events).toContain("tool_execution_end");expect(agent.state.errorMessage).toBeUndefined();
  });
  it("does not execute truncated tool calls",async()=>{
    const r=toolResponse("create_note",{path:"wiki/evil.md",content:"x"});
    r.choices[0].finish_reason="length";
    const stream=await compatibleStream(config,async()=>r)(modelFor(config),normalizeContext({messages:[]}));
    const msg=await stream.result();expect(msg.stopReason).toBe("length");expect(msg.content).toEqual([]);
  });
  it("does not leak API key on transport failure",async()=>{
    const stream=await compatibleStream(config,async()=>{throw Error("bad secret-key")})(modelFor(config),normalizeContext({messages:[]}));
    const msg=await stream.result();expect(msg.stopReason).toBe("error");expect(msg.errorMessage).not.toContain("secret-key");
  });
  it("can run ingest create and feed approval result back",async()=>{
    const v=new MemoryVault();let requests=0;let reviews=0;
    const transport:Transport=async(_url,_key,body:any)=>{
      if(requests++===0)return toolResponse("create_note",{path:"wiki/concepts/new.md",content:"# New"});
      expect(body.messages.at(-1).content).toContain("created");
      return textResponse("完成");
    };
    const agent=createWikiAgent({vault:v,skill:builtinSkill("wiki-ingest"),catalog:{skills:[],warnings:[]},approve:async()=>{reviews++;return true},config,transport,schema:"",onEvent:()=>{},maxSteps:10});
    await agent.prompt("新建笔记");
    expect(await v.read("wiki/concepts/new.md")).toBe("# New");expect(reviews).toBe(1);
  });
});

class MemorySkills implements SkillStore {
  files=new Map<string,string>();
  dirs=new Set<string>();
  async exists(p:string){return this.files.has(p)||this.dirs.has(p)}
  async folders(p:string){return [...this.dirs].filter(x=>x.startsWith(p+"/")&&!x.slice(p.length+1).includes("/"))}
  async read(p:string){const v=this.files.get(p);if(v===undefined)throw Error("missing "+p);return v}
  async create(p:string,c:string){if(await this.exists(p))throw Error("exists");this.files.set(p,c)}
  async mkdir(p:string){this.dirs.add(p)}
}
const custom=(name:string,access="read",description="Custom workflow",body="CUSTOM_INSTRUCTIONS")=>
  "---\nname: "+name+"\ndescription: "+description+"\nmetadata:\n  wiki-access: "+access+"\n---\n"+body+"\n";
const ROOT=".agents/skills";
describe("Shared .agents Skills",()=>{
  it("installs four real Markdown skills only at the canonical root, never overwrites",async()=>{
    const s=new MemorySkills();
    const existing=custom("wiki-query","read","my custom query");
    await s.mkdir(ROOT);await s.mkdir(ROOT+"/wiki-query");await s.create(ROOT+"/wiki-query/SKILL.md",existing);
    expect(await installBuiltinSkills(s)).toHaveLength(3);
    expect(await installBuiltinSkills(s)).toEqual([]);
    expect(await s.read(ROOT+"/wiki-query/SKILL.md")).toBe(existing);
    expect([...s.files.keys()].every(p=>p.startsWith(ROOT+"/"))).toBe(true);
    const catalog=await discoverSkills(s);
    expect(catalog.skills).toHaveLength(4);expect(catalog.skills.find(x=>x.name==="wiki-query")?.description).toBe("my custom query");
    expect(catalog.skills.every(x=>x.source==="vault")).toBe(true);
  });
  it("supports builtin fallback and discover/refresh of custom skills, surfaces bad frontmatter",async()=>{
    const s=new MemorySkills();
    expect((await discoverSkills(s)).skills.every(x=>x.source==="builtin")).toBe(true);
    await s.mkdir(ROOT);await s.mkdir(ROOT+"/custom");
    await s.create(ROOT+"/custom/SKILL.md",custom("custom","write"));
    await s.mkdir(ROOT+"/broken");await s.create(ROOT+"/broken/SKILL.md","bad");
    await s.mkdir(".claude/skills/ignored");await s.create(".claude/skills/ignored/SKILL.md",custom("ignored"));
    const found=await discoverSkills(s);
    expect(found.skills.find(x=>x.name==="custom")?.writable).toBe(true);
    expect(found.skills.some(x=>x.name==="ignored"||x.name==="broken")).toBe(false);
    expect(found.warnings[0]).toContain("broken");
    s.files.set(ROOT+"/custom/SKILL.md",custom("custom","read","Updated"));
    expect((await discoverSkills(s)).skills.find(x=>x.name==="custom")?.writable).toBe(false);
  });
  it("uses standard YAML folded descriptions and defaults to read-only",()=>{
    const skill=parseSkill("---\nname: folded\ndescription: >-\n  line one\n  line two\n---\n# instructions","folded","vault");
    expect(skill.description).toBe("line one line two");expect(skill.writable).toBe(false);
  });
  it("forces query and lint readonly despite edits and rejects malformed names",()=>{
    expect(parseSkill(custom("wiki-query","write"),"wiki-query","vault").writable).toBe(false);
    expect(parseSkill(custom("wiki-lint","write"),"wiki-lint","vault").writable).toBe(false);
    expect(()=>parseSkill(custom("different"),"actual","vault")).toThrow("目录名");
    expect(()=>parseSkill(custom(".."),"..","vault")).toThrow("无效");
  });
  it.each(["../secret.md","references/../AGENTS.md","references/a/../../secret.md","references/.hidden.md","references\\a.md","references/a.js","scripts/command.md"])("restricts reference path %s",relative=>{
    const skill=parseSkill(custom("custom"),"custom","vault");
    expect(()=>skillReferencePath(skill,relative)).toThrow();
  });
  it("ordinary read/write tools cannot access skills and rules",()=>{
    expect(()=>safePath(ROOT+"/wiki-query/SKILL.md")).toThrow();
    expect(()=>safePath("CLAUDE.md",true)).toThrow();
  });
  it("uses explicit skill body as instructions and approved writes",async()=>{
    const s=new MemorySkills();await s.mkdir(ROOT);await s.mkdir(ROOT+"/custom");await s.create(ROOT+"/custom/SKILL.md",custom("custom","write"));
    const catalog=await discoverSkills(s);const skill=catalog.skills.find(x=>x.name==="custom")!;
    let calls=0;const v=new MemoryVault();
    const transport:Transport=async(_url,_key,body:any)=>{
      expect(body.messages[0].content).toContain("CUSTOM_INSTRUCTIONS");
      expect(body.tools.some((t:any)=>t.function.name==="create_note")).toBe(true);
      if(calls++===0)return toolResponse("create_note",{path:"wiki/custom.md",content:"new"});
      return textResponse("done");
    };
    const agent=createWikiAgent({vault:v,approve:allow,skill,catalog,skillStore:s,config,transport,schema:"",onEvent:()=>{},maxSteps:10});
    await agent.prompt("custom");expect(await v.read("wiki/custom.md")).toBe("new");expect(agent.state.errorMessage).toBeUndefined();
  });
  it("auto mode progressively reveals skill instructions but cannot grant writes",async()=>{
    const s=new MemorySkills();await s.mkdir(ROOT);await s.mkdir(ROOT+"/custom");await s.create(ROOT+"/custom/SKILL.md",custom("custom","write"));
    const catalog=await discoverSkills(s);let calls=0;const v=new MemoryVault();
    const transport:Transport=async(_url,_key,body:any)=>{
      expect(body.tools.map((t:any)=>t.function.name)).not.toContain("create_note");
      if(calls++===0){
        expect(body.messages[0].content).toContain("custom");
        expect(body.messages[0].content).not.toContain("CUSTOM_INSTRUCTIONS");
        return toolResponse("load_skill",{name:"custom"},"load");
      }
      expect(body.messages.at(-1).content).toContain("CUSTOM_INSTRUCTIONS");
      expect(body.messages.at(-1).content).toContain("read-only");
      return textResponse("需要显式选择写入 Skill");
    };
    const agent=createWikiAgent({vault:v,approve:allow,catalog,skillStore:s,config,transport,schema:"",onEvent:()=>{},maxSteps:10});
    await agent.prompt("custom");expect(calls).toBe(2);expect(v.files.size).toBe(0);
  });
  it("reads references only after loading an enabled skill",async()=>{
    const s=new MemorySkills();await s.mkdir(ROOT);await s.mkdir(ROOT+"/custom");await s.create(ROOT+"/custom/SKILL.md",custom("custom"));
    await s.mkdir(ROOT+"/custom/references");await s.create(ROOT+"/custom/references/example.md","REFERENCE_EVIDENCE");
    const catalog=await discoverSkills(s);let calls=0;
    const transport:Transport=async(_url,_key,body:any)=>{
      switch(calls++){
        case 0:return toolResponse("read_skill_reference",{name:"custom",path:"references/example.md"},"early");
        case 1:expect(body.messages.at(-1).content).toContain("先选择或加载");return toolResponse("load_skill",{name:"custom"},"load");
        case 2:return toolResponse("read_skill_reference",{name:"custom",path:"references/example.md"},"ref");
        default:expect(body.messages.at(-1).content).toContain("REFERENCE_EVIDENCE");return textResponse("done");
      }
    };
    const agent=createWikiAgent({vault:new MemoryVault(),approve:allow,catalog,skillStore:s,config,transport,schema:"",onEvent:()=>{},maxSteps:10});
    await agent.prompt("reference");expect(calls).toBe(4);
  });
});
