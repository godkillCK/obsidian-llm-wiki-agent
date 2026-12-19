// Provider messages can echo documents, credentials and prompts. Only show safe
// identifiers and local descriptions, never persist the raw response.
export function apiError(status:number,body:unknown,key:string){
  const obj=(x:unknown):Record<string,unknown>=>x&&typeof x==="object"?x as Record<string,unknown>:{};
  const root=obj(body),e=obj(root.error??root);
  const ids=[e.code,e.type,e.param].filter((s):s is string=>
    typeof s==="string"&&/^[a-zA-Z_][a-zA-Z0-9_.[\]-]{0,79}$/.test(s)&&
    !/^(sk-|Bearer|eyJ)/i.test(s)&&!(key&&s.includes(key)));
  const msg=[...ids,e.message,root.detail,root.error].filter(x=>typeof x==="string").join(" ").slice(0,4096);
  const hints:[RegExp,string][]=[
    [/context.length|context.window|too many tokens|maximum context|上下文/i,"上下文超限，请缩小文件或改用更长上下文的模型"],
    [/too large|file.size|payload.size|size limit|文件过大/i,"检查附件和请求体大小限制"],
    [/encrypt|password|加密/i,"请检查 PDF 是否加密"],
    [/invalid.api.key|authentication|unauthorized/i,"请检查密钥及访问权限"],
    [/file_data|file_id|pdf|mime|unsupported.file|['"]file['"]|文件类型/i,"请核对该端点是否接受内联 PDF 文件及文件格式"],
    [/tool_choice|tools|function.call/i,"请核对模型是否支持工具调用"],
    [/image_url|invalid.image/i,"请检查图片格式和模型视觉能力"],
    [/max_tokens|max_completion_tokens/i,"请检查输出 Token 参数"],
    [/model.not.found|unknown model/i,"请检查模型 ID 和访问权限"]
  ];
  const hint=hints.find(([re])=>re.test(msg))?.[1]??(
    status===413?"请求体过大":status===401||status===403?"请检查密钥与权限":status===429?"请检查限流与配额":
    status===400?"服务端拒绝请求，请核对端点支持的输入和参数":"请检查模型服务");
  return new Error(["模型 API HTTP "+status,...new Set(ids),hint].join(" · "));
}
