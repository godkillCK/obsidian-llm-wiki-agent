import { Agent, type AgentEvent, type AgentMessage } from "@earendil-works/pi-agent-core";
import { WikiVault, type Approve, type VaultPort } from "./vault";
import { wikiTools } from "./tools";
import { compatibleStream, modelFor, type ProviderConfig, type Transport, validateConfig } from "./provider";
import { promptFor } from "./wiki-policy";
import {type Skill,type SkillCatalog,type SkillStore} from "./skills";
import {skillTools} from "./skill-tools";

export function visibleText(m:AgentMessage):string {
  if(m.role==="system")return "";
  if(typeof m.content==="string")return m.content;
  return m.content.filter(x=>x.type==="text").map(x=>x.text).join("\n");
}
export function createWikiAgent(opts:{vault:VaultPort;approve:Approve;skill?:Skill;catalog:SkillCatalog;skillStore?:SkillStore;config:ProviderConfig;transport:Transport;schema:string;onEvent:(e:AgentEvent)=>unknown;history?:AgentMessage[];canExecute?:()=>boolean;maxSteps:number;}){
  validateConfig(opts.config);
  // The host, not the model or a tool result, decides write capability.
  const writable=opts.skill?.writable===true && opts.skill.name!=="wiki-query" && opts.skill.name!=="wiki-lint" && opts.skill.name!=="wiki-index";
  const wiki=new WikiVault(opts.vault,opts.approve,writable);
  let steps=0;
  const agent=new Agent({
    initialState:{messages:opts.history,systemPrompt:promptFor(opts.skill,opts.catalog,opts.schema),model:modelFor(opts.config),tools:[...wikiTools(wiki,writable),...skillTools(opts.catalog,opts.skill,opts.skillStore)],thinkingLevel:"off"},
    streamFn:compatibleStream(opts.config,opts.transport),
    getApiKey:()=>opts.config.apiKey,
    toolExecution:"sequential",
    identity:{attribution:null},
    beforeToolCall:async (_ctx,signal)=>{
      if(opts.canExecute?.()===false)return {block:true,reason:"会话保存失败，已阻止工具执行",terminate:true};
      if(signal?.aborted)return {block:true,reason:"已取消",terminate:true};
      if(steps>=opts.maxSteps)return {block:true,reason:"已达到工具调用上限",terminate:true};
      steps++;
    },
    finishTurn:()=>steps>=opts.maxSteps?{action:"end"}:undefined
  });
  agent.subscribe(async event=>{if(event.type==="agent_start")steps=0;await opts.onEvent(event)});
  return agent;
}
