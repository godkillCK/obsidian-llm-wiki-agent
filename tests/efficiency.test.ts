import {it,expect,vi} from "vitest";
import {KnowledgeIndex} from "../src/knowledge-index";
import type {VaultPort} from "../src/vault";
import {compact} from "../src/context";
import {usage} from "../src/provider";
import {emptyMeter,mergeUsage,sessionUsage,usageText} from "../src/meter";
import type {Entry} from "../src/session";

function fixture(){
  const key="wiki/concepts/前端.md",files=new Map([
    [key,"---\naliases: [qiankun]\n---\n# 微前端\n主应用组织多个子应用。\n## 路由匹配\n通过路径激活子应用。"],
    ["wiki/topics/后端.md","# MySQL\n事务隔离"],
    ["raw/test.md","private"],["wiki/.hidden/a.md","private"],["wiki/log.md","log"]
  ]);
  const read=vi.fn(async(p:string)=>files.get(p)!);
  const port={read,list:()=>[...files.keys()],stamp:(p:string)=>String(files.get(p)?.length)} as unknown as VaultPort;
  return {files,key,read,port,index:new KnowledgeIndex()};
}
it("indexes only permitted knowledge pages, ranks CJK and returns section line ranges",async()=>{
  const {index,port,key,read}=fixture();
  expect(await index.find(port)).toMatchObject({level:"folders",total:2});
  expect(await index.find(port,"微前端路由匹配")).toMatchObject({items:[{path:key,summary:"主应用组织多个子应用。",match:{start:6,end:7}}]});
  expect(await index.find(port,"QIANKUN")).toMatchObject({total:1});
  expect(await index.find(port,"",key)).toMatchObject({level:"sections",total:2});
  expect(read).toHaveBeenCalledTimes(2);
});
it("reindexes changes, drops deleted notes and respects abort",async()=>{
  const {index,port,key,read,files}=fixture();
  await index.find(port);files.set(key,"# 新文档\n已更新");
  expect(await index.find(port,"已更新")).toMatchObject({total:1});
  expect(read).toHaveBeenCalledTimes(3);
  files.delete(key);
  expect(await index.find(port,"已更新")).toMatchObject({total:0});
  await expect(index.find(port,"","",0,AbortSignal.abort())).rejects.toThrow("取消");
});
it("paginates ranked summaries and explicitly reports unreadable notes",async()=>{
  const {index,port,read,files}=fixture();
  for(let i=0;i<9;i++)files.set("wiki/a"+i+".md","# Project\nA project");
  read.mockRejectedValueOnce(Error("sync"));
  expect(await index.find(port,"project")).toMatchObject({total:9,failures:1,next:6});
  expect((await index.find(port,"project","",6)).items).toHaveLength(3);
});
const call=(id:string)=>({role:"assistant",tool_calls:[{id,function:{name:"read_note",arguments:"{}"}}]});
const result=(id:string)=>({role:"tool",tool_call_id:id,content:JSON.stringify({path:"wiki/a.md",lines:"案例资料".repeat(1500)})});
it("compacts history to excerpts without promoting prior prompts or losing citations",()=>{
  const body={messages:[{role:"system",content:"rules"},...Array.from({length:5},(_,i)=>[
    {role:"user",content:"历史问题"+i},call(String(i)),result(String(i)),{role:"assistant",content:"结论"+i}
  ]).flat(),{role:"user",content:"本轮"}]};
  const before=JSON.stringify(body).length;
  compact(body,50000);
  const after=JSON.stringify(body).length;

  expect(after).toBeLessThan(before/4);
  expect(JSON.stringify(body.messages[0])).not.toContain("历史问题");
  expect(JSON.stringify(body)).toContain("wiki/a.md");
  expect(body.messages.at(-1)).toMatchObject({content:"本轮"});
});
it("preserves tool IDs and the most recent unabridged result in the active turn",()=>{
  const body={messages:[{role:"system",content:"rules"},{role:"user",content:"任务"},call("a"),result("a"),call("b"),result("b")]};
  compact(body,8000);
  expect(body.messages.at(-1)).toEqual(result("b"));
  expect(body.messages[3]).toMatchObject({tool_call_id:"a"});
  expect(JSON.stringify(body.messages[3])).toContain("compressed");
  expect(JSON.stringify(body).length).toBeLessThan(8000);
});
it("counts cache hits once and sums turns, sessions and unreported usage",()=>{
  const row=(data:unknown)=>({type:"message",message:{role:"assistant",usage:usage(data)}});
  const entries=[{type:"run_start"},row({prompt_tokens:100,completion_tokens:15,prompt_cache_hit_tokens:80}),{type:"run_start"},row({prompt_tokens:20,completion_tokens:10,prompt_tokens_details:{cached_tokens:7}}),row(null)] as Entry[];
  const {turn,session}=sessionUsage(entries);
  expect(turn).toMatchObject({total:30,cached:7,missing:1});
  expect(session).toMatchObject({input:120,output:25,total:145,cached:87,reported:2});
  const all=emptyMeter();mergeUsage(all,session);mergeUsage(all,turn);
  expect(all.total).toBe(175);expect(usageText(all)).toContain("部分");
});
it("retains complete tool batches even if the previous turn has over sixteen messages",()=>{
  const turn=[{role:"user",content:"one"},...Array.from({length:10},(_,i)=>[call(String(i)),{role:"tool",tool_call_id:String(i),content:"ok"}]).flat(),{role:"assistant",content:"done"}];
  const body={messages:[{role:"system",content:"rules"},...turn,{role:"user",content:"two"}]};
  compact(body,50000);
  expect(body.messages.slice(1,-1)).toEqual(turn);
});
