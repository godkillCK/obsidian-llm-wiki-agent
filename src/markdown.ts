import {Component,MarkdownRenderer,type App} from "obsidian";

// Keep embedded resources as links and avoid dispatching arbitrary fenced
// languages to third-party code block processors in generated answers.
export function displaySource(source:string){
  let fence="";
  return source.split("\n").map(line=>{
    const match=/^(\s*(?:>\s*)*)(`{3,}|~{3,})(.*)$/.exec(line);
    if(fence){
      if(match&&match[2].startsWith(fence)&&!match[3].trim())fence="";
      return line;
    }
    if(match){
      fence=match[2];
      return match[1]+fence+(match[3].trim()?"text":"");
    }
    return line.replace(/!\[/g,"[").replace(/<(?=\/?[a-zA-Z])/g,"&lt;").replace(/`(?==|\$=)/g,"\\`");
  }).join("\n");
}
const active=new WeakMap<HTMLElement,Component>();
export function release(root:HTMLElement){
  const component=active.get(root);
  active.delete(root);
  component?.unload();
  root.classList.remove("lwa-markdown");
}
export function releaseAll(root:HTMLElement){
  root.querySelectorAll<HTMLElement>(".lwa-markdown").forEach(release);
}
export function renderMarkdown(app:App,root:HTMLElement,source:string,after?:()=>void){
  release(root);
  const component=new Component();
  component.load();active.set(root,component);
  root.classList.add("lwa-markdown");
  const target=root.ownerDocument.createElement("div");
  target.className="markdown-rendered";
  root.replaceChildren(target);
  const path="wiki/index.md";
  target.addEventListener("click",event=>{
    const a=(event.target as Element)?.closest?.("a.internal-link");
    const href=a?.getAttribute("data-href")||a?.getAttribute("href");
    if(!href||event.defaultPrevented)return;
    event.preventDefault();event.stopPropagation();
    void app.workspace.openLinkText(href,path,event.ctrlKey||event.metaKey);
  });
  void (async()=>{
    try{await MarkdownRenderer.render(app,displaySource(source),target,path,component);}
    catch{
      if(active.get(root)!==component)return;
      release(root);root.textContent=source;after?.();return;
    }
    if(active.get(root)===component)after?.();
  })();
}

export function draftPreview(app:App,editor:HTMLTextAreaElement,button:HTMLButtonElement){
  const preview=editor.ownerDocument.createElement("div");
  preview.className="lwa-draft";preview.hidden=true;editor.after(preview);
  function edit(focus=true){
    release(preview);
    preview.hidden=true;editor.hidden=false;preview.replaceChildren();
    button.textContent="预览";button.setAttribute("aria-pressed","false");
    if(focus)editor.focus({preventScroll:true});
  }
  button.setAttribute("aria-pressed","false");
  button.onclick=()=>{
    if(!preview.hidden){edit();return;}
    editor.blur();editor.hidden=true;preview.hidden=false;
    renderMarkdown(app,preview,editor.value||"暂无内容");
    preview.scrollTop=0;button.textContent="编辑";button.setAttribute("aria-pressed","true");
  };
  return edit;
}
