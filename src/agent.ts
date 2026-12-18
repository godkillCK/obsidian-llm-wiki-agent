import { Agent, type AgentEvent, type AgentMessage } from "@earendil-works/pi-agent-core";
import { WikiVault, type Approve, type VaultPort } from "./vault";
import { wikiTools } from "./tools";
import { compatibleStream, modelFor, type ProviderConfig, type Transport, validateConfig } from "./provider";
import { promptFor, WORKFLOWS, type Workflow } from "./wiki-policy";

export function visibleText(m:AgentMessage):string {
  if(m.role==="system")return "";
  if(typeof m.content==="string")return m.content;
  return m.content.filter(x=>x.type==="text").map(x=>x.text).join("\n");
}
export function createWikiAgent(opts:{vault:VaultPort;approve:Approve;mode:Workflow;config:ProviderConfig;transport:Transport;schema:string;onEvent:(e:AgentEvent)=>void;maxSteps:number;}){
  validateConfig(opts.config);
  const writable=WORKFLOWS[opts.mode].write;
  const wiki=new WikiVault(opts.vault,opts.approve,writable);
  let steps=0;
  const agent=new Agent({
    initialState:{systemPrompt:promptFor(opts.mode,opts.schema),model:modelFor(opts.config),tools:wikiTools(wiki,writable),thinkingLevel:"off"},
    streamFn:compatibleStream(opts.config,opts.transport),
    getApiKey:()=>opts.config.apiKey,
    toolExecution:"sequential",
    identity:{attribution:null},
    beforeToolCall:async (_ctx,signal)=>{
      if(signal?.aborted)return {block:true,reason:"已取消",terminate:true};
      if(steps>=opts.maxSteps)return {block:true,reason:"已达到工具调用上限",terminate:true};
      steps++;
    },
    finishTurn:()=>steps>=opts.maxSteps?{action:"end"}:undefined
  });
  agent.subscribe(event=>{if(event.type==="agent_start")steps=0;opts.onEvent(event)});
  return agent;
}
