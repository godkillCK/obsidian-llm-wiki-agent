import type {Entry} from "./session";
export type Meter={input:number;output:number;cached:number;total:number;reported:number;missing:number};
export const emptyMeter=():Meter=>({input:0,output:0,cached:0,total:0,reported:0,missing:0});
const count=(n:unknown)=>typeof n==="number"&&Number.isSafeInteger(n)&&n>0?n:0;
export function addUsage(m:Meter,u?:{input?:number;output?:number;cacheRead?:number;totalTokens?:number}){
  const input=count(u?.input),output=count(u?.output),total=count(u?.totalTokens)||input+output;
  if(!total){m.missing++;return;}
  m.input+=input;m.output+=output;m.cached+=Math.min(input,count(u?.cacheRead));m.total+=total;m.reported++;
}
export function sessionUsage(records:readonly Entry[]){
  const session=emptyMeter();let turn=emptyMeter();
  for(const r of records){
    if(r.type==="run_start")turn=emptyMeter();
    if(r.type==="message"&&r.message.role==="assistant"){
      addUsage(session,r.message.usage);addUsage(turn,r.message.usage);
    }
  }
  return {session,turn};
}
export function usageText(m:Meter){
  if(!m.reported)return "未返回用量";
  return "输入 "+m.input.toLocaleString()+" · 输出 "+m.output.toLocaleString()+
    (m.cached?" · 其中缓存命中 "+m.cached.toLocaleString():"")+" · 合计 "+m.total.toLocaleString()+" Tokens"+
    (m.missing?"（部分请求未上报）":"");
}
export function mergeUsage(target:Meter,value?:Meter){
  if(!value)return;
  for(const k of Object.keys(target) as (keyof Meter)[])target[k]+=count(value[k]);
}
