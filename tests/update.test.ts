import {it,expect,vi} from "vitest";
import {createHash} from "node:crypto";
import {checkUpdate,install,newer} from "../src/update";
const request=vi.hoisted(()=>vi.fn());
vi.mock("obsidian",()=>({requestUrl:request,requireApiVersion:()=>true}));
const manifest=(version:string)=>JSON.stringify({id:"wiki",version,isDesktopOnly:false,minAppVersion:"1.11.4"});
const bundle={"main.js":"new","styles.css":"css","manifest.json":manifest("0.5.0")};
function remote(broken=false){
  request.mockImplementation(async({url}:{url:string})=>{
    if(url.endsWith("/commits/main"))return {status:200,json:{sha:"a".repeat(40)}};
    expect(url.endsWith("?ref="+"a".repeat(40))).toBe(true);
    const value=bundle[url.split("/contents/")[1].split("?")[0] as keyof typeof bundle];
    const sha=createHash("sha1").update("blob "+Buffer.byteLength(value)+"\0"+value).digest("hex");
    return {status:200,json:{sha,encoding:"base64",content:Buffer.from(value+(broken?"!":"")).toString("base64")}};
  });
}
it("pins downloads to one commit",async()=>{
  remote();expect((await checkUpdate("wiki","0.4.0",""))?.bundle).toEqual(bundle);
  expect(await checkUpdate("wiki","0.6.0","")).toBeNull();
  expect(newer("0.10.0","0.9.0")).toBe(true);
});
it("rejects damaged files",async()=>{
  remote(true);await expect(checkUpdate("wiki","0.4.0","")).rejects.toThrow("校验");
});
function fixture(fail=""){
  const data:Record<string,string>={"p/main.js":"old","p/styles.css":"old css","p/manifest.json":manifest("0.4.0"),"p/data.json":"settings"};
  const disk={read:async(p:string)=>data[p],mkdir:async()=>{},write:async(p:string,v:string)=>{
    data[p]=v;if(p===fail){fail="";throw Error("disk");}
  }};
  return {data,disk};
}
it("backs up and preserves settings",async()=>{
  const {data,disk}=fixture();const path=await install(disk,"p","0.4.0",bundle);
  expect(data[path+"/main.js"]).toBe("old");expect(data["p/main.js"]).toBe("new");
  expect(data["p/data.json"]).toBe("settings");
});
it("restores even a partially written file",async()=>{
  const {data,disk}=fixture("p/main.js");const before={...data};
  await expect(install(disk,"p","0.4.0",bundle)).rejects.toThrow("撤销");
  expect(data).toMatchObject(before);
});
it("stops on a synced version change",async()=>{
  const {data,disk}=fixture();await expect(install(disk,"p","0.3.0",bundle)).rejects.toThrow("变化");
  expect(Object.keys(data)).toHaveLength(4);
});
