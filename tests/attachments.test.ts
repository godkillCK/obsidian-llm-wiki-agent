import {it,expect,vi} from "vitest";
import {attachmentPart,linkedOriginal,sendOriginal,original} from "../src/attachments";
import {Inbox} from "../src/inbox";
import type {Vault} from "obsidian";
const path="raw/inbox/iphone/报告.PDF";
const raw=Uint8Array.from({length:50001},(_,i)=>i%256).buffer;
it("passes original bytes unchanged across base64 chunk boundaries",()=>{
  const url=attachmentPart(path,raw).file!.file_data;
  expect(url).toBe("data:application/pdf;base64,"+Buffer.from(raw).toString("base64"));
  expect(attachmentPart("raw/a.JPG",raw).image_url!.url).toBe("data:image/jpeg;base64,"+Buffer.from(raw).toString("base64"));
});
it("attaches only to latest user turn and never mutates chat history",async()=>{
  const send=vi.fn(async (_u:string,_k:string,_b:any)=>({}));
  const messages=[{role:"user",content:"old"},{role:"user",content:"new"},{role:"tool",content:"result"}];
  let enabled=true;
  const run=sendOriginal(send,path,raw,()=>enabled);
  await run("url","key",{messages});
  const out=send.mock.calls[0][2].messages;
  expect(out[0].content).toBe("old");
  expect(out[1].content[1].file.filename).toBe("报告.PDF");
  expect(messages[1].content).toBe("new");
  enabled=false;
  await expect(run("url","key",{messages})).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});
it("limits chat to a single explicit raw link",()=>{
  expect(linkedOriginal("[["+path+"|报告]]")).toBe(path);
  expect(linkedOriginal("[[raw/../secret.pdf]] [[wiki/a.jpg]]")).toBeUndefined();
  expect(()=>linkedOriginal("[[raw/a.jpg]] [[raw/b.pdf]]")).toThrow();
});
it("rejects oversize files before reading bytes",async()=>{
  const readBinary=vi.fn();
  await expect(original({getFileByPath:()=>({stat:{size:11000000}}),readBinary} as unknown as Vault,path)).rejects.toThrow("10 MiB");
  expect(readBinary).not.toHaveBeenCalled();
});
it("deduplicates fresh ArrayBuffer instances by contents for binary Inbox jobs",async()=>{
  const run=vi.fn(async(_job:unknown,check:()=>Promise<void>)=>check());
  const records=new Map();
  const q=new Inbox("iphone",{active:()=>true,read:async()=>raw.slice(0),load:async h=>records.get(h),save:async j=>{records.set(j.hash,j)},run,report:vi.fn()});
  const time=vi.spyOn(Date,"now").mockReturnValue(1);
  try{
    await q.scan([path]);time.mockReturnValue(7000);await q.scan([path]);await q.scan([path]);
    expect(run).toHaveBeenCalledTimes(1);
    expect([...records.values()][0].state).toBe("done");
    expect(q.owns("raw/inbox/iphone/photo.HEIC")).toBe(true);
    expect(q.owns("raw/inbox/ipad/photo.png")).toBe(false);
  }finally{time.mockRestore();}
});
