import {it,expect,vi,beforeEach} from "vitest";
import type {App} from "obsidian";
const request=vi.hoisted(()=>vi.fn());
vi.mock("obsidian",()=>({requestUrl:request,Notice:class{}}));
import {prepareOriginal,official} from "../src/deepseek";
const app={loadLocalStorage:()=>true} as unknown as App;
const base="https://api.deepseek.com/v1",url=base+"/chat/completions",path="raw/inbox/iphone/中文.pdf";
const raw=Uint8Array.from([37,80,68,70,0,255]).buffer;
const body={messages:[{role:"user",content:"总结"}],tools:[{}]};
beforeEach(()=>request.mockReset());
it("uploads unchanged bytes once, purpose first, reuses file_id and deletes only the temporary upload",async()=>{
  request.mockResolvedValueOnce({status:200,json:{id:"file-api-test"}}).mockResolvedValueOnce({status:200,json:{deleted:true}});
  const send=vi.fn(async(_u:string,_k:string,_b:any)=>({}));
  const task=prepareOriginal(app,base,send,path,raw,()=>true);
  await task.transport(url,"key",body);await task.transport(url,"key",body);
  expect(request).toHaveBeenCalledTimes(1);
  const first=request.mock.calls[0][0];
  expect(first.url).toBe("https://api.deepseek.com/files");
  const form=Buffer.from(first.body);
  expect(form.indexOf("text_recognition")).toBeGreaterThan(0);
  expect(form.indexOf('name="file"')).toBeGreaterThan(form.indexOf("text_recognition"));
  expect(form.includes(Buffer.from(raw))).toBe(true);
  expect(send.mock.calls[1][2].messages[0].content[0]).toEqual({type:"file",file_id:"file-api-test"});
  expect(body.messages[0].content).toBe("总结");
  await task.close();await task.close();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][0]).toMatchObject({method:"DELETE",url:"https://api.deepseek.com/files/file-api-test"});
});
it("does not send a failed upload to chat or delete an unknown file",async()=>{
  request.mockResolvedValueOnce({status:400,json:{error:{message:"encrypted PDF"}}});
  const send=vi.fn(),task=prepareOriginal(app,base,send,path,raw,()=>true);
  await expect(task.transport(url,"key",body)).rejects.toThrow("加密");
  await task.close();expect(send).not.toHaveBeenCalled();expect(request).toHaveBeenCalledOnce();
});
it("requires opt-in and never routes custom endpoints to DeepSeek",()=>{
  expect(official("https://api.deepseek.com.example.org")).toBe(false);
  expect(()=>prepareOriginal({loadLocalStorage:()=>false} as unknown as App,base,vi.fn(),path,raw,()=>true)).toThrow("按页");
  expect(request).not.toHaveBeenCalled();
});
