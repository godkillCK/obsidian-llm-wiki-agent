import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "@sinclair/typebox";
import { WikiVault, checkAbort } from "./vault";

export function wikiTools(v: WikiVault, writable: boolean): AgentTool<any>[] {
  const path=Type.String({minLength:1,maxLength:500});
  const scope=Type.Union([Type.Literal("wiki"),Type.Literal("raw"),Type.Literal("all")]);
  function tool<P extends object>(name:string,label:string,description:string,parameters:P,run:(args:any,signal?:AbortSignal)=>Promise<unknown>|unknown):AgentTool<P> {
    return {name,label,description,parameters,execute:async (_id,args,signal)=>{
      checkAbort(signal); const response=await run(args,signal);
      return {content:[{type:"text",text:JSON.stringify(response)}],details:undefined};
    }};
  }
  const tools:AgentTool<any>[]=[
    tool("wiki_index","检索分层摘要","Local Wiki index. No arguments: folders. query: ranked page summaries. path: folder for pages or exact page for section summaries and line numbers. Paginate with offset. Verify using read_note.",Type.Object({query:Type.Optional(Type.String({maxLength:200})),path:Type.Optional(path),offset:Type.Optional(Type.Integer({minimum:0}))}),(a,s)=>v.index(a.query,a.path,a.offset,s)),
    tool("list_notes","列出笔记","List Markdown paths. Scope wiki/raw/all. Paginate via offset.",Type.Object({scope,offset:Type.Optional(Type.Integer({minimum:0})),limit:Type.Optional(Type.Integer({minimum:1,maximum:100}))}),a=>v.list(a.scope,a.offset,a.limit)),
    tool("read_note","读取笔记","Read Markdown by exact path and optional 1-based line range. Attached originals are supplied directly in the user message. Do not use this tool for binary files.",Type.Object({path,start:Type.Optional(Type.Integer({minimum:1})),limit:Type.Optional(Type.Integer({minimum:1,maximum:200}))}),a=>v.read(a.path,a.start,a.limit)),
    tool("search_notes","搜索笔记","Literal case-insensitive search in paths and contents, bounded for mobile.",Type.Object({query:Type.String({minLength:1,maxLength:300}),scope}), (a,s)=>v.search(a.query,a.scope,s)),
    tool("wiki_lint","检查 Wiki","Heuristic report: missing links, names, sources, stale flags, unindexed/orphan candidates.",Type.Object({}),(_a,s)=>v.lint(s))
  ];
  if(writable) tools.push(
    tool("create_note","创建笔记","Create a new wiki/*.md file directly. Raw and AGENTS.md are read-only.",Type.Object({path,content:Type.String({maxLength:40000})}),(a,s)=>v.create(a.path,a.content,s)),
    tool("edit_note","精确编辑","Replace a unique exact old_text in existing wiki note directly. Read it first. No log rewrite.",Type.Object({path,old_text:Type.String({minLength:1,maxLength:40000}),new_text:Type.String({maxLength:40000})}),(a,s)=>v.edit(a.path,a.old_text,a.new_text,s)),
    tool("append_log","追加日志","Append a dated meaningful change summary to wiki/log.md directly.",Type.Object({entry:Type.String({minLength:1,maxLength:40000})}),(a,s)=>v.appendLog(a.entry,s))
  );
  return tools;
}
