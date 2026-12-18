import {describe,it,expect} from "vitest";
import {WikiVault,initialize,safePath,replaceUnique,type VaultPort} from "../src/vault";
import {wikiTools} from "../src/tools";
import {createWikiAgent} from "../src/agent";
import {compatibleStream, modelFor, type ProviderConfig, type Transport} from "../src/provider";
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
    expect(await initialize(v)).toEqual(["wiki/index.md","wiki/overview.md","wiki/log.md"]);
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
    const agent=createWikiAgent({vault:v,mode:"query",approve:allow,config,transport,schema:"",onEvent:e=>events.push(e.type),maxSteps:10});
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
    const agent=createWikiAgent({vault:v,mode:"ingest",approve:async()=>{reviews++;return true},config,transport,schema:"",onEvent:()=>{},maxSteps:10});
    await agent.prompt("新建笔记");
    expect(await v.read("wiki/concepts/new.md")).toBe("# New");expect(reviews).toBe(1);
  });
});
