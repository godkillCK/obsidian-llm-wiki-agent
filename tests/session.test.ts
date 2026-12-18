import {describe,it,expect} from "vitest";
import type {AgentEvent} from "@earendil-works/pi-agent-core";
import {SessionRepo,sessionPath,type SessionStorage} from "../src/session";
import {buildRequest,type ProviderConfig} from "../src/provider";
import {normalizeContext} from "@earendil-works/pi-ai/utils/transcript";
import {createWikiAgent} from "../src/agent";
import {builtinSkill} from "../src/skills";
import type {VaultPort} from "../src/vault";

class Storage implements SessionStorage{
  files=new Map<string,string>();
  fail=false;
  async list(){return [...this.files.keys()];}
  async read(id:string){if(!this.files.has(id))throw Error("missing");return this.files.get(id)!;}
  async create(id:string,text:string){if(this.files.has(id))throw Error("exists");this.files.set(id,text);}
  async process(id:string,fn:(s:string)=>string){if(this.fail)throw Error("storage failure");this.files.set(id,fn(await this.read(id)));}
}
const config:ProviderConfig={baseUrl:"https://example.test/v1",model:"test",maxTokens:256,contextWindow:8192,apiKey:"secret-key"};
const vault=()=>{
  const files=new Map<string,string>();
  const v:VaultPort={list:()=>[...files.keys()],exists:p=>files.has(p),read:async p=>files.get(p)!,create:async(p,c)=>{if(files.has(p))throw Error("exists");files.set(p,c);},process:async(p,f)=>{files.set(p,f(files.get(p)!))},mkdir:async()=>{},resolveLink:()=>null};
  return {v,files};
};
const response=(text:string)=>({choices:[{finish_reason:"stop",message:{role:"assistant",content:text}}]});
const callResponse={choices:[{finish_reason:"tool_calls",message:{role:"assistant",content:null,tool_calls:[{id:"call1",type:"function",function:{name:"create_note",arguments:JSON.stringify({path:"wiki/a.md",content:"example"})}}]}}]};
describe("Session journals",()=>{
  it("persists actual Pi events, restores context and supports rename/archive/export",async()=>{
    const storage=new Storage(),repo=new SessionRepo(storage),{v,files}=vault();
    const s=await repo.create("make secret-key note","wiki-ingest",true,config.apiKey);
    const run=await s.start("make note",config.apiKey);
    let n=0;
    const agent=createWikiAgent({vault:v,skill:builtinSkill("wiki-ingest"),catalog:{skills:[],warnings:[]},approve:async()=>{
      const stored=await repo.open(s.info.id);
      expect(stored.info.pendingTools).toEqual(["create_note"]);
      return true;
    },config,transport:async()=>n++===0?callResponse:response("done secret-key"),schema:"",maxSteps:10,onEvent:e=>s.event(run,e,config.apiKey)});
    await agent.prompt("make note");await s.finish(run,"complete");
    expect(files.get("wiki/a.md")).toBe("example");
    const restored=await repo.open(s.info.id);
    expect(restored.info.status).toBe("complete");
    expect(restored.history.map(m=>m.role)).toEqual(["user","assistant","toolResult","assistant"]);
    expect(storage.files.get(s.info.id)).not.toContain(config.apiKey);
    let request:any;
    const next=createWikiAgent({history:restored.history,vault:v,skill:builtinSkill("wiki-query"),catalog:{skills:[],warnings:[]},approve:async()=>false,config,transport:async(_u,_k,b)=>{request=b;return response("next");},schema:"current schema",maxSteps:10,onEvent:()=>{}});
    await next.prompt("follow up");
    expect(request.messages.map((m:any)=>m.role)).toEqual(["system","user","assistant","tool","assistant","user"]);
    expect(request.messages[0].content).toContain("current schema");
    expect(request.tools.some((t:any)=>t.function.name==="create_note")).toBe(false);
    await restored.rename("my history");await restored.archive(true);
    expect((await repo.list()).sessions[0]).toMatchObject({title:"my history",archived:true});
    await restored.archive(false);
    const path=await restored.exportMarkdown(v);
    expect(files.get(path)).toContain("done [已隐藏]");
    await expect(restored.exportMarkdown(v)).rejects.toThrow("不会覆盖");
  });
  it("detects abrupt interruption and does not replay dangling tool calls",async()=>{
    const storage=new Storage(),repo=new SessionRepo(storage),{v}=vault();
    const s=await repo.create("do write","wiki-ingest",true),run=await s.start("do write");
    let checkpoint=false;
    const agent=createWikiAgent({vault:v,skill:builtinSkill("wiki-ingest"),catalog:{skills:[],warnings:[]},approve:async()=>false,config,transport:async()=>callResponse,schema:"",maxSteps:1,onEvent:async e=>{
      if(checkpoint)return;
      await s.event(run,e);
      if(e.type==="tool_execution_start")checkpoint=true;
    }});
    await agent.prompt("do write");
    const reopened=await repo.open(s.info.id);
    expect(reopened.info.status).toBe("interrupted");
    expect(reopened.info.pendingTools).toEqual(["create_note"]);
    expect(reopened.history.map(m=>m.role)).toEqual(["user"]);
  });
  it("rejects stale appends and refuses to write corrupted or invalid paths",async()=>{
    const storage=new Storage(),repo=new SessionRepo(storage);
    const session=await repo.create("one","wiki-query",false);
    const stale=await repo.open(session.info.id);
    const id=session.info.id;await session.rename("changed");
    const data=storage.files.get(id)!;
    await expect(stale.start("two")).rejects.toThrow("同步更新");
    expect(storage.files.get(id)).toBe(data);
    storage.files.set(id,data+'{"type":');
    expect((await repo.list()).warnings).toHaveLength(1);
    await expect(repo.open(id)).rejects.toThrow();
    expect(()=>sessionPath("../secret")).toThrow();
  });
  it("stops writes when journaling a tool start fails",async()=>{
    const storage=new Storage(),repo=new SessionRepo(storage),{v,files}=vault();
    const s=await repo.create("write","wiki-ingest",true),run=await s.start("write");
    let safe=true,approvals=0;
    const agent=createWikiAgent({vault:v,skill:builtinSkill("wiki-ingest"),catalog:{skills:[],warnings:[]},approve:async()=>{approvals++;return true;},config,transport:async()=>callResponse,schema:"",maxSteps:1,canExecute:()=>safe,onEvent:async(e:AgentEvent)=>{
      if(e.type==="tool_execution_start")storage.fail=true;
      try{await s.event(run,e);}catch{safe=false;}
    }});
    await agent.prompt("write");
    expect(safe).toBe(false);expect(approvals).toBe(0);expect(files.size).toBe(0);
  });
  it("removes oldest whole turns from provider context and preserves the latest turn",()=>{
    const context=normalizeContext({messages:[
      {role:"user",content:"x".repeat(17000),timestamp:1},
      {role:"user",content:"latest",timestamp:2}
    ]});
    const body=buildRequest(config,context);
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0].content).toContain("裁剪");
    expect(body.messages[1].content).toBe("latest");
    expect(()=>buildRequest(config,normalizeContext({messages:[{role:"user",content:"x".repeat(20000),timestamp:1}]}))).toThrow("当前任务");
  });
});
