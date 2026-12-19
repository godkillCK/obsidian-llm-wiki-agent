import {it,expect} from "vitest";
import {WikiVault,directWrite,type VaultPort} from "../src/vault";

function setup(writable=true){
  const files=new Map([["wiki/log.md","log"]]);
  let active=true;
  const port:VaultPort={
    read:async p=>files.get(p)!,exists:p=>files.has(p),list:()=>[...files.keys()],
    create:async(p,v)=>{files.set(p,v)},mkdir:async()=>{},resolveLink:()=>null,
    process:async(p,fn)=>{files.set(p,fn(files.get(p)!))}
  };
  return {files,port,wiki:new WikiVault(port,directWrite(()=>active),writable),stop:()=>{active=false}};
}
it("writes a page, an edit and a log entry without user input",async()=>{
  const {wiki,files}=setup();
  await wiki.create("wiki/a.md","first");
  await wiki.edit("wiki/a.md","first","second");
  await wiki.appendLog("changed");
  expect(files.get("wiki/a.md")).toBe("second");
  expect(files.get("wiki/log.md")).toContain("changed");
});
it("keeps raw, read-only, stopped and aborted workflows protected",async()=>{
  const {wiki,files,stop}=setup();
  await expect(wiki.create("raw/a.md","x")).rejects.toThrow();
  await expect(setup(false).wiki.create("wiki/a.md","x")).rejects.toThrow();
  await expect(wiki.create("wiki/a.md","x",AbortSignal.abort())).rejects.toThrow();
  stop();
  await expect(wiki.create("wiki/a.md","x")).rejects.toThrow();
  expect(files.size).toBe(1);
});
it("does not overwrite a concurrent edit",async()=>{
  const {wiki,files,port}=setup();
  files.set("wiki/a.md","first");
  port.process=async(p,fn)=>{files.set(p,"external");fn("external")};
  await expect(wiki.edit("wiki/a.md","first","second")).rejects.toThrow("文件已改变");
  expect(files.get("wiki/a.md")).toBe("external");
});
