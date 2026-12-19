import {requestUrl, requireApiVersion, type Plugin, type DataAdapter} from "obsidian";

const repo="godkillCK/obsidian-llm-wiki-agent";
const files=["styles.css","main.js","manifest.json"] as const;
type Bundle=Record<typeof files[number],string>;
type Disk=Pick<DataAdapter,"read"|"write"|"mkdir">;
const version=/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
export function newer(next:string,current:string){
  if(!version.test(next)||!version.test(current))throw Error("版本号无效");
  const a=next.split(".").map(Number),b=current.split(".").map(Number);
  return (a[0]-b[0]||a[1]-b[1]||a[2]-b[2])>0;
}

export async function checkUpdate(id:string,current:string,token:string){
  async function get(path:string){
    const headers:Record<string,string>={Accept:"application/vnd.github+json"};
    if(token)headers.Authorization="Bearer "+token;
    const r=await requestUrl({url:"https://api.github.com/repos/"+repo+path,headers,throw:false});
    if(r.status!==200)throw Error("GitHub HTTP "+r.status+"，请检查网络、仓库权限或请求额度");
    return r.json;
  }
  const {sha}=await get("/commits/main");
  if(!/^[a-f0-9]{40}$/.test(sha))throw Error("无法确认 GitHub 提交");
  async function read(name:string){
    const blob=await get("/contents/"+name+"?ref="+sha);
    if(blob.encoding!=="base64"||!blob.content)throw Error(name+" 下载不完整或超过 1 MB");
    const bytes=Uint8Array.from(atob(blob.content),c=>c.charCodeAt(0));
    const prefix=new TextEncoder().encode("blob "+bytes.length+"\0");
    const data=new Uint8Array(prefix.length+bytes.length);
    data.set(prefix);data.set(bytes,prefix.length);
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1",data)),n=>n.toString(16).padStart(2,"0")).join("");
    if(hash!==blob.sha)throw Error(name+" 校验失败");
    return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);
  }
  const manifest=await read("manifest.json");
  const m=JSON.parse(manifest);
  if(m.id!==id||m.isDesktopOnly!==false||typeof m.version!=="string")throw Error("插件信息不匹配");
  if(!newer(m.version,current))return null;
  if(!version.test(m.minAppVersion)||!requireApiVersion(m.minAppVersion))throw Error("需要更新 Obsidian 至 "+m.minAppVersion);
  const [js,css]=await Promise.all([read("main.js"),read("styles.css")]);
  return {sha,version:m.version,bundle:{"main.js":js,"styles.css":css,"manifest.json":manifest}};
}

export async function install(disk:Disk,dir:string,current:string,bundle:Bundle){
  const old={} as Bundle;
  for(const name of files)old[name]=await disk.read(dir+"/"+name);
  const previous=JSON.parse(old["manifest.json"]),next=JSON.parse(bundle["manifest.json"]);
  if(previous.version!==current||previous.id!==next.id||!newer(next.version,current))
    throw Error("本地版本已变化，请重启后重新检查");
  async function write(path:string,value:string){
    await disk.write(path,value);
    if(await disk.read(path)!==value)throw Error("写入校验失败");
  }
  const backup=dir+"/backup-"+current+"-"+Date.now();
  await disk.mkdir(backup);
  for(const name of files)await write(backup+"/"+name,old[name]);
  const changed:(typeof files[number])[]=[];
  try{
    for(const name of files){
      const path=dir+"/"+name;
      if(await disk.read(path)!==old[name])throw Error("同步冲突");
      changed.push(name);
      await write(path,bundle[name]);
    }
  }catch{
    let failed=false;
    for(const name of changed.reverse()){
      try{await write(dir+"/"+name,old[name]);}catch{failed=true;}
    }
    throw Error(failed?"回滚不完整，请从以下位置恢复 "+backup:"安装失败，已撤销本次写入，请检查同步状态");
  }
  return backup;
}

let busy=false;
export function updatePanel(el:HTMLElement,plugin:Plugin){
  const {id,version,dir}=plugin.manifest;
  const vault=plugin.app.vault;
  el.createEl("h3",{text:"在线升级 · v"+version});
  el.createEl("p",{text:repo+" · main。仅在一台设备操作，升级期间保持前台。"});
  const token=el.createEl("input");
  token.type="password";token.placeholder="私有仓库 GitHub 只读令牌（可选）";token.autocomplete="off";
  const button=el.createEl("button",{text:"检查更新"});
  const status=el.createEl("p");
  let candidate:Awaited<ReturnType<typeof checkUpdate>>=null;
  button.onclick=async()=>{
    if(busy){status.textContent="已有升级任务正在执行";return;}
    busy=true;button.disabled=true;
    try{
      if(candidate){
        status.textContent="正在备份并安装…";
        const path=await install(vault.adapter,dir||vault.configDir+"/plugins/"+id,version,candidate.bundle);
        status.textContent="已安装 v"+candidate.version+"，请完全退出并重启 Obsidian。备份位于 "+path;
        button.hidden=true;
      }else{
        const key=token.value.trim();token.value="";
        status.textContent="正在检查 GitHub…";
        candidate=await checkUpdate(id,version,key);
        status.textContent=candidate?"已校验提交 "+candidate.sha.slice(0,10)+"，确认信任此版本后安装。":"没有更高版本";
        if(candidate)button.textContent="安装 v"+candidate.version;
      }
    }catch(e){
      candidate=null;button.textContent="检查更新";
      status.textContent=e instanceof Error?e.message:"升级失败，请检查网络和文件权限";
    }finally{busy=false;button.disabled=false;}
  };
}
