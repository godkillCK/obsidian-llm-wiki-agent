import type { StreamFn } from "@earendil-works/pi-agent-core";
import type { Model, AssistantMessage, TranscriptContext, ToolCall, Usage } from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
export interface ProviderConfig { baseUrl:string; model:string; maxTokens:number; contextWindow:number; apiKey:string; }
export type Transport = (url:string,key:string,body:unknown)=>Promise<unknown>;
export function validateConfig(c:ProviderConfig) {
  const url=new URL(c.baseUrl);
  if(url.username||url.password||url.search||url.hash||!(url.protocol==="https:" || (url.protocol==="http:" && ["localhost","127.0.0.1","[::1]"].includes(url.hostname)))) throw new Error("Base URL 必须是 HTTPS（本机地址允许 HTTP），不要包含凭据、查询或 fragment");
  if(!c.model.trim()) throw new Error("请填写模型 ID");
  if(!c.apiKey.trim()) throw new Error("请在插件设置中配置 API Key");
  if(!Number.isInteger(c.maxTokens)||c.maxTokens<256||c.maxTokens>32768||!Number.isInteger(c.contextWindow)||c.contextWindow<c.maxTokens+2048) throw new Error("模型上下文或输出 Token 配置不合法");
}
export function modelFor(c:ProviderConfig):Model<"openai-completions">{
  return {id:c.model,name:c.model,api:"openai-completions",provider:"openai",baseUrl:c.baseUrl,reasoning:false,input:["text"],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:c.contextWindow,maxTokens:c.maxTokens};
}
const text=(value:unknown):string=>typeof value==="string"?value:Array.isArray(value)?value.filter(x=>x?.type==="text").map(x=>x.text).join("\n"):"";
export function buildRequest(c:ProviderConfig, context:TranscriptContext) {
  const messages:Record<string,unknown>[]=[{role:"system",content:getCurrentSystemPrompt(context.messages)}];
  for (const m of context.messages) {
    if(m.role==="system")continue;
    if(m.role==="user") messages.push({role:"user",content:text(m.content)});
    else if(m.role==="toolResult") messages.push({role:"tool",tool_call_id:m.toolCallId,content:text(m.content)});
    else {
      // Error/aborted responses are not replayed as valid assistant turns.
      if(m.stopReason==="error"||m.stopReason==="aborted")continue;
      const calls=m.content.filter((x):x is ToolCall=>x.type==="toolCall");
      messages.push({role:"assistant",content:text(m.content)||null,...(calls.length?{tool_calls:calls.map(x=>({id:x.id,type:"function",function:{name:x.name,arguments:JSON.stringify(x.arguments)}}))}:{})});
    }
  }
  const tools=getCurrentTools(context.messages).map(t=>({type:"function",function:{name:t.name,description:t.description,parameters:t.parameters}}));
  const body={model:c.model,messages,stream:false,max_tokens:c.maxTokens,...(tools.length?{tools,tool_choice:"auto"}:{})};
  // Conservative char-budget rather than unreliable tokenizer guesses across models.
  const charBudget=Math.min(300000, (c.contextWindow-c.maxTokens)*2);
  // Remove oldest complete user turns, never individual tool messages. The full
  // journal remains on disk; this is deterministic trimming, not a model summary.
  let trimmed=false;
  while(JSON.stringify(body).length>charBudget){
    const next=messages.findIndex((m,i)=>i>1&&m.role==="user");
    if(next<0)throw new Error("当前任务上下文达到安全上限，请缩小资料范围或新建会话");
    messages.splice(1,next-1);
    if(!trimmed){messages[0].content=String(messages[0].content)+"\n[部分早期会话已从模型上下文裁剪，完整记录仍在本地。]";trimmed=true;}
  }
  return body;
}
function abortable<T>(promise:Promise<T>, signal?:AbortSignal):Promise<T> {
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){promise.catch(()=>{});reject(new Error("已取消"));return;}
    const done=()=>{clearTimeout(timer);signal?.removeEventListener("abort",abort);};
    const abort=()=>{done();reject(new Error("已取消"));};
    const timer=setTimeout(()=>{done();reject(new Error("模型请求超时（120 秒）"));},120000);
    signal?.addEventListener("abort",abort,{once:true});
    promise.then(v=>{done();resolve(v)},e=>{done();reject(e)});
  });
}
function usage(value:any):Usage {
  const input=Number(value?.prompt_tokens)||0,output=Number(value?.completion_tokens)||0;
  return {input,output,cacheRead:0,cacheWrite:0,totalTokens:Number(value?.total_tokens)||input+output,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
}
export function compatibleStream(config:ProviderConfig, transport:Transport):StreamFn {
  return (model,context,options)=>{
    const stream=createAssistantMessageEventStream();
    const message:AssistantMessage={role:"assistant",content:[],api:model.api,provider:model.provider,model:model.id,usage:usage(null),stopReason:"stop",timestamp:Date.now()};
    void (async()=>{
      try{
        validateConfig(config);
        if(options?.signal?.aborted)throw new Error("已取消");
        const body=buildRequest(config,context);
        const result:any=await abortable(transport(config.baseUrl.replace(/\/+$/,"")+"/chat/completions",config.apiKey,body),options?.signal);
        if(options?.signal?.aborted)throw new Error("已取消");
        const choice=result?.choices?.[0], output=choice?.message;
        if(!output||output.role!=="assistant") throw new Error("API 未返回有效 assistant message");
        message.usage=usage(result.usage);
        if(typeof output.content==="string" && output.content) message.content.push({type:"text",text:output.content});
        const ids=new Set<string>();
        for(const call of output.tool_calls ?? []){
          if(call.type!=="function"||typeof call.id!=="string"||!call.id||ids.has(call.id)||typeof call.function?.name!=="string") throw new Error("模型返回无效或重复的 tool call");
          ids.add(call.id);
          let args; try {args=JSON.parse(call.function.arguments);if(!args||typeof args!=="object"||Array.isArray(args))throw new Error();}catch{throw new Error("模型工具参数不是有效 JSON 对象");}
          message.content.push({type:"toolCall",id:call.id,name:call.function.name,arguments:args});
        }
        if(choice.finish_reason==="length"){
          // Never execute possibly truncated tool calls.
          message.content=message.content.filter(x=>x.type==="text");
          message.stopReason="length";
        } else if(message.content.some(x=>x.type==="toolCall")) message.stopReason="toolUse";
        else if(!message.content.length) throw new Error("模型未返回文本或工具调用");
        stream.push({type:"start",partial:{...message,content:[]}});
        stream.push({type:"done",reason:message.stopReason as "stop"|"length"|"toolUse",message});
      }catch(e){
        message.content=[];message.stopReason=options?.signal?.aborted?"aborted":"error";
        // Do not echo a provider response/body or secrets in the UI.
        message.errorMessage=(e instanceof Error?e.message:"模型请求失败").split(config.apiKey||"\0").join("[已隐藏]").slice(0,500);
        stream.push({type:"error",reason:message.stopReason,error:message});
      }
    })();
    return stream;
  };
}
