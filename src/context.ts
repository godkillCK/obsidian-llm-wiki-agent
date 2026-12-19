type Message=Record<string,unknown>;
const excerpt=(s:unknown,n:number)=>{
  const t=typeof s==="string"?s:"";
  return t.length<=n?t:t.slice(0,Math.floor(n*.7))+" …[节选]… "+t.slice(-Math.floor(n*.3));
};
// Work on the request copy only. Never elevate historical user content to system.
export function compact(body:{messages:Message[]},limit:number){
  const m=body.messages;
  const turns=m.flatMap((v,i)=>v.role==="user"?[i]:[]);
  const current=turns.at(-1)??1;
  const old:Message[]=[];
  let shortened=turns.length>9;
  const pressure=JSON.stringify(body).length>limit*.8;
  for(let i=Math.max(0,turns.length-9);i<turns.length-1;i++){
    const turn=m.slice(turns[i],turns[i+1]);
    if(!pressure&&i===turns.length-2&&JSON.stringify(turn).length<6000){old.push(...turn);continue;}
    shortened=true;
    const answer=turn.filter(t=>t.role==="assistant"&&!t.tool_calls&&t.content).at(-1);
    if(!answer)continue;
    const refs=new Set<string>();
    for(const t of turn)if(t.role==="tool"&&typeof t.content==="string"){
      try{const p=JSON.parse(t.content)?.path;if(typeof p==="string"&&refs.size<4)refs.add(p.slice(0,150))}catch{}
    }
    old.push({role:"user",content:"[历史问题节选] "+excerpt(turn[0].content,240)},
      {role:"assistant",content:"[历史回答节选] "+excerpt(answer.content,650)+(refs.size?"\n曾访问 "+[...refs].join(", "):"")});
  }
  if(current>1)m.splice(1,current-1,...old);
  if(current>1&&(shortened||pressure))
    m[0].content=String(m[0].content)+"\n[历史已裁剪为节选，涉及事实或编辑须重新核对原文。]";
  const size=()=>JSON.stringify(body).length;
  while(size()>limit){
    const next=m.findIndex((v,i)=>i>1&&v.role==="user");
    if(next<0)break;
    m.splice(1,next-1);
  }
  if(size()<=limit)return;
  // Keep the newest tool batch intact, along with all call IDs and arguments.
  let last=m.length-1;
  while(last>0&&m[last].role==="tool")last--;
  const readable=new Set<string>();
  for(let i=1;i<last;i++){
    const row=m[i];
    for(const call of (row.tool_calls??[]) as {id:string;function:{name:string}}[])
      if(["list_notes","search_notes","read_note","wiki_index","wiki_lint"].includes(call.function.name))readable.add(call.id);
    if(row.role!=="tool"||!readable.has(String(row.tool_call_id))||typeof row.content!=="string"||row.content.length<1200)continue;
    row.content=JSON.stringify({compressed:true,notice:"旧检索结果节选，写入前重新读取",excerpt:excerpt(row.content,500)});
    if(size()<=limit)return;
  }
  throw Error("当前任务上下文达到安全上限，请缩小资料范围或新建会话");
}
