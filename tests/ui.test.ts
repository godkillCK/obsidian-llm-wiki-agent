// @vitest-environment happy-dom
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import type {App,PluginManifest,Workspace,WorkspaceLeaf} from "obsidian";

vi.mock("obsidian",()=>{
  class Modal {
    containerEl=document.createElement("div");
    modalEl=document.createElement("div");
    titleEl=document.createElement("div");
    contentEl=document.createElement("div");
    constructor(public app:App){
      this.containerEl.className="modal-container";
      this.modalEl.className="modal";
      this.titleEl.className="modal-title";
      this.containerEl.append(this.modalEl);this.modalEl.append(this.titleEl,this.contentEl);
    }
    open(){document.body.append(this.containerEl);(this as any).onOpen();}
    close(){this.containerEl.remove();(this as any).onClose();}
  }
  class Plugin{
    commands:any[]=[];
    settingTab:any;
    constructor(public app:App){}
    async loadData(){return null;}
    registerView(){}
    addRibbonIcon(_icon:string,name:string,click:()=>void){const b=document.createElement("button");b.title=name;b.onclick=click;document.body.append(b);return b;}
    addStatusBarItem(){const el=document.createElement("div");document.body.append(el);return el;}
    addCommand(cmd:any){this.commands.push(cmd);}
    addSettingTab(tab:any){this.settingTab=tab;}
  }
  class ItemView{
    contentEl=document.createElement("div");
    app:App;
    constructor(leaf:any){this.app=leaf.app;document.body.append(this.contentEl)}
  }
  class PluginSettingTab{
    containerEl=document.createElement("div");constructor(public app:App,_plugin:Plugin){}
  }
  class Setting{
    constructor(private el:HTMLElement){}
    setName(){return this;} setDesc(){return this;}
    addText(){return this;}
    addButton(fn:any){
      const button=document.createElement("button");this.el.append(button);
      const control={setButtonText:(text:string)=>{button.textContent=text;return control;},setCta:()=>control,onClick:(cb:()=>void)=>{button.onclick=cb;return control}};
      fn(control);return this;
    }
  }
  class Component{load(){} unload(){}}
  const MarkdownRenderer={render:vi.fn(async (_app:App,source:string,target:HTMLElement)=>{target.textContent=source})};
  return {Component,MarkdownRenderer,Modal,Plugin,ItemView,PluginSettingTab,Setting,Notice:class{},TFile:class{},TFolder:class{},
    Platform:{isMobile:false,isMobileApp:false},setIcon:vi.fn(),requestUrl:vi.fn()};
});

import {Platform} from "obsidian";
import {ComposerModal} from "../src/composer-modal";
import {visibleViewport,bindVisibleViewport,type ViewportSource} from "../src/viewport";
import {revealWikiView} from "../src/entry";
import WikiPlugin from "../src/main";
import {WikiView,VIEW_TYPE} from "../src/view";

// Obsidian's typed DOM helpers are supplied by the host application.
function installDomHelpers(){
  const p=HTMLElement.prototype as any;
  p.addClass=function(...names:string[]){this.classList.add(...names)};
  p.setText=function(text:string){this.textContent=text};
  p.empty=function(){this.replaceChildren()};
  p.createEl=function(tag:string,options:any={}){
    const el=this.ownerDocument.createElement(tag) as HTMLElement;
    if(options.cls)el.className=options.cls;
    if(options.text!==undefined)el.textContent=options.text;
    if(options.value!==undefined)(el as HTMLInputElement).value=options.value;
    for(const [key,val] of Object.entries(options.attr??{}))el.setAttribute(key,String(val));
    this.append(el);return el;
  };
  p.createDiv=function(options:any={}){return this.createEl("div",options)};
  p.createSpan=function(options:any={}){return this.createEl("span",options)};
}
const fakeViewport=()=>Object.assign(new EventTarget(),{width:390,height:844,offsetLeft:0,offsetTop:0});
const getButton=(el:ParentNode,text:string)=>[...el.querySelectorAll("button")].find(b=>b.textContent===text)!;
beforeEach(()=>{installDomHelpers();document.body.replaceChildren();Platform.isMobile=false;Platform.isMobileApp=false;});
afterEach(()=>{vi.restoreAllMocks();document.body.replaceChildren();});

describe("Keyboard-aware visual viewport",()=>{
  it("tracks keyboard resizing and offset then cleans up after close",()=>{
    const viewport=fakeViewport();
    const source=Object.assign(new EventTarget(),{innerWidth:390,innerHeight:844,visualViewport:viewport});
    const el=document.createElement("div");
    const unbind=bindVisibleViewport(el,source);
    expect(el.style.getPropertyValue("--lwa-vv-height")).toBe("844px");
    viewport.height=480;viewport.offsetTop=24;viewport.dispatchEvent(new Event("resize"));
    expect(el.style.getPropertyValue("--lwa-vv-height")).toBe("480px");
    expect(el.style.getPropertyValue("--lwa-vv-top")).toBe("24px");
    viewport.offsetTop=44;viewport.dispatchEvent(new Event("scroll"));
    expect(el.style.getPropertyValue("--lwa-vv-top")).toBe("44px");
    unbind();viewport.height=844;viewport.dispatchEvent(new Event("resize"));
    expect(el.style.getPropertyValue("--lwa-vv-height")).toBe("");
  });
  it("falls back to window size and responds to rotation when visualViewport is unavailable",()=>{
    const source=Object.assign(new EventTarget(),{innerWidth:390,innerHeight:480,visualViewport:null}) as ViewportSource;
    expect(visibleViewport(source)).toEqual({width:390,height:480,offsetLeft:0,offsetTop:0});
    const el=document.createElement("div");const stop=bindVisibleViewport(el,source);
    source.innerWidth=844;source.innerHeight=390;source.dispatchEvent(new Event("orientationchange"));
    expect(el.style.getPropertyValue("--lwa-vv-width")).toBe("844px");
    expect(el.style.getPropertyValue("--lwa-vv-height")).toBe("390px");stop();
  });
});

describe("Fullscreen editor",()=>{
  it("opens with draft and focus and closes without discarding edits",()=>{
    let draft="原始草稿";const done=vi.fn();
    const modal=new ComposerModal({} as App,{draft,onDraft:v=>draft=v,onClose:done,canSend:()=>true});
    modal.open();
    expect(modal.containerEl.classList.contains("lwa-editor-container")).toBe(true);
    const editor=modal.contentEl.querySelector("textarea")!;
    expect(editor.value).toBe("原始草稿");expect(document.activeElement).toBe(editor);
    editor.value="已编辑\n第二行";editor.dispatchEvent(new Event("input"));
    getButton(modal.contentEl,"完成").click();
    expect(draft).toBe("已编辑\n第二行");expect(done).toHaveBeenCalledExactlyOnceWith(false);
    expect(document.body.contains(modal.containerEl)).toBe(false);
  });
  it("sends once only on explicit Send and preserves normal Enter/IME composition",()=>{
    const done=vi.fn();const draft=vi.fn();
    const modal=new ComposerModal({} as App,{draft:"",onDraft:draft,onClose:done,canSend:()=>true});
    modal.open();
    const editor=modal.contentEl.querySelector("textarea")!;
    const send=getButton(modal.contentEl,"发送");expect(send.disabled).toBe(true);
    editor.value="message";editor.dispatchEvent(new Event("input"));expect(send.disabled).toBe(false);
    editor.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
    editor.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",ctrlKey:true,isComposing:true,bubbles:true}));
    expect(done).not.toHaveBeenCalled();
    send.click();modal.onClose();
    expect(draft).toHaveBeenLastCalledWith("message");expect(done).toHaveBeenCalledExactlyOnceWith(true);
  });
  it("blocks Send when conversation is busy and preserves input on system close",()=>{
    const onClose=vi.fn(),onDraft=vi.fn();
    const modal=new ComposerModal({} as App,{draft:"start",onDraft,onClose,canSend:()=>false});
    modal.open();const editor=modal.contentEl.querySelector("textarea")!;
    editor.value="saved draft";editor.dispatchEvent(new Event("input"));
    expect(getButton(modal.contentEl,"发送").disabled).toBe(true);
    modal.close();
    expect(onClose).toHaveBeenCalledExactlyOnceWith(false);
    expect(onDraft).toHaveBeenLastCalledWith("saved draft");
  });
});

function workspaceMock(existing=false){
  const leaf={setViewState:vi.fn(async()=>{})} as unknown as WorkspaceLeaf;
  const ws={getLeavesOfType:vi.fn(()=>existing?[leaf]:[]),getLeaf:vi.fn(()=>leaf),revealLeaf:vi.fn(async()=>{}),setActiveLeaf:vi.fn()};
  return {ws,leaf,workspace:ws as unknown as Workspace};
}
const manifest={id:"llm-wiki-agent",name:"LLM Wiki Agent",version:"0.2.1",minAppVersion:"1.11.4",description:"test",author:"test"} as PluginManifest;

describe("Desktop entry",()=>{
  it("opens a new root tab and makes it active",async()=>{
    const {workspace,ws,leaf}=workspaceMock();
    await revealWikiView(workspace,VIEW_TYPE);
    expect(ws.getLeaf).toHaveBeenCalledExactlyOnceWith("tab");
    expect(leaf.setViewState).toHaveBeenCalledWith({type:VIEW_TYPE,active:true});
    expect(ws.revealLeaf).toHaveBeenCalledExactlyOnceWith(leaf);
    expect(ws.setActiveLeaf).toHaveBeenCalledExactlyOnceWith(leaf,{focus:true});
  });
  it("reuses the existing chat without resetting it",async()=>{
    const {workspace,ws,leaf}=workspaceMock(true);
    await revealWikiView(workspace,VIEW_TYPE);
    expect(ws.getLeaf).not.toHaveBeenCalled();expect(leaf.setViewState).not.toHaveBeenCalled();
    expect(ws.revealLeaf).toHaveBeenCalledWith(leaf);
  });
  it("registers a ribbon button, status button, command and settings action",async()=>{
    const {workspace}=workspaceMock(true);
    const plugin=new WikiPlugin({workspace} as App,manifest);
    const open=vi.spyOn(plugin,"openWiki").mockResolvedValue();
    await plugin.onload();
    const ribbon=document.querySelector<HTMLButtonElement>('button[title="打开 LLM Wiki Agent"]:not(.lwa-status-button)')!;
    const status=document.querySelector<HTMLButtonElement>(".lwa-status-button")!;
    expect(ribbon).toBeTruthy();expect(status.textContent).toContain("LLM Wiki");
    ribbon.click();status.click();
    const mock=plugin as any;
    mock.commands.find((c:any)=>c.id==="open-wiki-agent").callback();
    mock.settingTab.display();getButton(mock.settingTab.containerEl,"打开 LLM Wiki").click();
    expect(open).toHaveBeenCalledTimes(4);
  });
  it("does not register desktop status bar on mobile",async()=>{
    Platform.isMobileApp=true;
    const {workspace}=workspaceMock();
    const plugin=new WikiPlugin({workspace} as App,manifest);
    await plugin.onload();expect(document.querySelector(".lwa-status-button")).toBeNull();
  });
});

describe("Mobile composer integration",()=>{
  it("opens full-screen on tapping the inline preview and preserves the previous draft",async()=>{
    Platform.isMobileApp=true;
    const app={} as App;
    const leaf={app} as unknown as WorkspaceLeaf;
    const plugin=new WikiPlugin(app,manifest);
    // Skill discovery has a no-Vault fallback, so this integration test needs no API.
    plugin.skillStore={exists:async()=>false} as any;
    const view=new WikiView(leaf,plugin);await view.onOpen();
    const preview=view.contentEl.querySelector("textarea")!;
    expect(preview.readOnly).toBe(true);
    preview.value="old draft";preview.click();
    const modal=document.querySelector(".lwa-editor-container")!;
    expect(modal).toBeTruthy();
    const editor=modal.querySelector("textarea")!;expect(editor.value).toBe("old draft");
    editor.value="new draft";editor.dispatchEvent(new Event("input"));
    getButton(modal,"完成").click();
    expect(preview.value).toBe("new draft");
    preview.click();expect(document.querySelector(".lwa-editor-container textarea")).toBeTruthy();
    await view.onClose();
    expect(document.querySelector(".lwa-editor-container")).toBeNull();
  });
  it("sends the current full-screen draft to the existing conversation once",async()=>{
    Platform.isMobileApp=true;
    const app={} as App;const plugin=new WikiPlugin(app,manifest);
    plugin.skillStore={exists:async()=>false} as any;
    const view=new WikiView({app} as unknown as WorkspaceLeaf,plugin);await view.onOpen();
    const preview=view.contentEl.querySelector("textarea")!;
    const submit=vi.spyOn(view as any,"submit").mockImplementation(async()=>{expect(preview.value).toBe("send this draft")});
    preview.click();
    const modal=document.querySelector(".lwa-editor-container")!;
    const editor=modal.querySelector("textarea")!;
    editor.value="send this draft";editor.dispatchEvent(new Event("input"));
    getButton(modal,"发送").click();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".lwa-editor-container")).toBeNull();
  });
  it("keeps desktop inline textarea editable",async()=>{
    const app={} as App;const plugin=new WikiPlugin(app,manifest);
    plugin.skillStore={exists:async()=>false} as any;
    const view=new WikiView({app} as unknown as WorkspaceLeaf,plugin);await view.onOpen();
    const textarea=view.contentEl.querySelector("textarea")!;
    expect(textarea.readOnly).toBe(false);textarea.click();
    expect(document.querySelector(".lwa-editor-container")).toBeNull();
  });
});

describe("Local session history",()=>{
  it("opens persisted conversations from the history button and starts a new conversation without deleting them",async()=>{
    const {SessionRepo}=await import("../src/session");
    const files=new Map<string,string>();
    const repo=new SessionRepo({
      list:async()=>[...files.keys()],read:async id=>files.get(id)!,
      create:async(id,content)=>{files.set(id,content);},
      process:async(id,fn)=>{files.set(id,fn(files.get(id)!));}
    });
    const session=await repo.create("Saved conversation","wiki-query",false);
    await session.start("Interrupted question");
    const app={} as App;const plugin=new WikiPlugin(app,manifest);
    plugin.skillStore={exists:async()=>false} as any;plugin.sessionRepo=repo;
    const view=new WikiView({app} as unknown as WorkspaceLeaf,plugin);
    await view.onOpen();getButton(view.contentEl,"历史会话").click();
    await vi.waitFor(()=>expect(document.querySelector(".lwa-history-title")?.textContent).toContain("Saved conversation"));
    getButton(document.querySelector(".lwa-history")!,"打开").click();
    await vi.waitFor(()=>expect(view.contentEl.querySelector(".lwa-transcript")?.textContent).toContain("Interrupted question"));
    expect(getButton(view.contentEl,"继续中断任务").hidden).toBe(false);
    expect(view.contentEl.querySelector(".lwa-session-title")?.textContent).toContain("Saved conversation");
    getButton(view.contentEl,"新会话").click();
    await vi.waitFor(()=>expect(view.contentEl.querySelector(".lwa-session-title")?.textContent).toContain("新会话"));
    expect((await repo.list()).sessions).toHaveLength(1);
    await view.onClose();
  });
});

import {InboxPanel} from "../src/inbox-panel";
import type {Inbox} from "../src/inbox";
describe("Inbox task panel",()=>{
  it("filters, shows failure details, deduplicates and confirms only failed items",async()=>{
    const root="raw/inbox/iphone/";
    const paths=["one.pdf","copy.pdf","review.md","done.md"].map(p=>root+p);
    const queue={root,inspect:async(p:string)=>({hash:"same",job:{
      state:p.endsWith(".pdf")?"failed":p.endsWith("done.md")?"done":"review",
      attempts:1,error:p.endsWith(".pdf")?"HTTP 400":undefined}})} as unknown as Inbox;
    const retry=vi.fn(async()=>{});
    const panel=new InboxPanel({} as App,queue,()=>paths,()=>"",retry);
    panel.open();
    await vi.waitFor(()=>expect(panel.contentEl.textContent).toContain("HTTP 400"));
    const el=panel.contentEl;
    getButton(el,"失败 2").click();
    expect(el.textContent).not.toContain("review.md");
    getButton(el,"重试失败项 1").click();
    expect(retry).not.toHaveBeenCalled();
    getButton(el,"确认重试 1").click();
    expect(retry).toHaveBeenCalledWith(new Map([[paths[0],"same"]]));
    panel.close();
  });
});

import {Component,MarkdownRenderer} from "obsidian";
import {displaySource,renderMarkdown,release} from "../src/markdown";
describe("Obsidian Markdown integration",()=>{
  const source="### 方法\n\n**倒一杯水**\n\n| 方法 | 反馈 |\n| --- | --- |\n| A | B |\n\n[[wiki/a|笔记]]";
  it("renders both sides and restores exact source on toggle",async()=>{
    const app={} as App,plugin=new WikiPlugin(app,manifest);
    plugin.skillStore={exists:async()=>false} as any;
    const view=new WikiView({app} as unknown as WorkspaceLeaf,plugin);await view.onOpen();
    const unload=vi.spyOn(Component.prototype,"unload");
    vi.mocked(MarkdownRenderer.render).mockClear();
    for(const role of ["user","assistant"])(view as any).message(role,source);
    expect(MarkdownRenderer.render).toHaveBeenCalledTimes(2);
    expect(MarkdownRenderer.render).toHaveBeenCalledWith(app,source,expect.any(HTMLElement),"wiki/index.md",expect.any(Component));
    const user=view.contentEl.querySelector<HTMLElement>(".lwa-user")!;
    getButton(user,"源码").click();
    expect(user.querySelector(".lwa-body")?.textContent).toBe(source);
    getButton(user,"预览").click();await view.onClose();
    expect(unload).toHaveBeenCalledTimes(3);
  });
  it("keeps the original draft on mobile and sends from preview",()=>{
    const done=vi.fn(),draft=vi.fn();
    const modal=new ComposerModal({} as App,{draft:source,onDraft:draft,onClose:done,canSend:()=>true});
    modal.open();getButton(modal.contentEl,"预览").click();
    expect(modal.contentEl.querySelector("textarea")!.hidden).toBe(true);
    getButton(modal.contentEl,"编辑").click();
    expect(modal.contentEl.querySelector("textarea")!.value).toBe(source);
    getButton(modal.contentEl,"预览").click();getButton(modal.contentEl,"发送").click();
    expect(done).toHaveBeenCalledWith(true);expect(draft).toHaveBeenLastCalledWith(source);
  });
  it("previews desktop drafts and falls back to text on render failure",async()=>{
    const app={} as App,plugin=new WikiPlugin(app,manifest);
    plugin.skillStore={exists:async()=>false} as any;
    const view=new WikiView({app} as unknown as WorkspaceLeaf,plugin);await view.onOpen();
    const editor=view.contentEl.querySelector("textarea")!;
    editor.value=source;getButton(view.contentEl,"预览").click();
    expect(editor.hidden).toBe(true);
    getButton(view.contentEl,"编辑").click();expect(editor.value).toBe(source);
    const root=document.createElement("div");
    vi.mocked(MarkdownRenderer.render).mockRejectedValueOnce(Error("renderer"));
    renderMarkdown(app,root,source);await vi.waitFor(()=>expect(root.textContent).toBe(source));
    release(root);await view.onClose();
  });
  it("displays embedded resources as links and fenced scripts as plain code",()=>{
    expect(displaySource("![[a.pdf]]\n![图片](https://example.org/a.png)")).toBe("[[a.pdf]]\n[图片](https://example.org/a.png)");
    expect(displaySource("~~~dataviewjs\ncode()\n~~~")).toBe("~~~text\ncode()\n~~~");
  });
});
