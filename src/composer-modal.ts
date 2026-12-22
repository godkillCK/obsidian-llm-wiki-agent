import {draftPreview,releaseAll} from "./markdown";
import {App, Modal} from "obsidian";
import {bindVisibleViewport} from "./viewport";

export interface ComposerOptions {
  draft:string;
  onDraft:(value:string)=>void;
  onClose:(send:boolean)=>void;
  canSend:()=>boolean;
}

/** Mobile full-screen editor. Closing without Send always keeps the draft. */
export class ComposerModal extends Modal {
  private editor?:HTMLTextAreaElement;
  private sendButton?:HTMLButtonElement;
  private unbind?:()=>void;
  private sendRequested=false;
  private settled=false;
  constructor(app:App,private options:ComposerOptions){super(app);}

  onOpen(){
    this.containerEl.addClass("lwa-editor-container");
    this.modalEl.addClass("lwa-editor-modal");
    this.titleEl.setText("编辑消息");
    this.titleEl.addClass("lwa-editor-native-title");
    // We supply a dedicated Done button instead of an overlapping modal X.
    this.contentEl.empty();
    this.contentEl.addClass("lwa-editor-content");
    const header=this.contentEl.createDiv({cls:"lwa-editor-header"});
    const done=header.createEl("button",{text:"完成",cls:"lwa-editor-done",attr:{"aria-label":"完成编辑并保留草稿"}});
    done.onclick=()=>this.close();
    const toggle=header.createEl("button",{text:"预览"});
    this.sendButton=header.createEl("button",{text:"发送",cls:"mod-cta lwa-editor-send"});
    const editor=this.editor=this.contentEl.createEl("textarea",{cls:"lwa-editor-input",attr:{
      "aria-label":"全屏消息编辑器",
      placeholder:"输入任务…",
      spellcheck:"true",
      autocapitalize:"sentences",
      enterkeyhint:"enter"
    }});
    editor.value=this.options.draft;
    draftPreview(this.app,editor,toggle);
    const update=()=>{
      this.options.onDraft(editor.value);
      if(this.sendButton)this.sendButton.disabled=!editor.value.trim()||!this.options.canSend();
    };
    editor.addEventListener("input",update);
    this.sendButton.onclick=()=>this.requestSend();
    editor.addEventListener("keydown",event=>{
      if(event.key==="Enter"&&!event.isComposing&&(event.metaKey||event.ctrlKey)){
        event.preventDefault();this.requestSend();
      }
    });
    update();
    const win=this.containerEl.ownerDocument.defaultView;
    if(win)this.unbind=bindVisibleViewport(this.containerEl,win);
    // Must happen in the initiating tap handler on iOS, not a deferred timer.
    editor.focus({preventScroll:true});
    editor.setSelectionRange(editor.value.length,editor.value.length);
  }

  private requestSend(){
    if(this.settled||!this.editor?.value.trim()||!this.options.canSend())return;
    this.sendRequested=true;
    this.close();
  }

  onClose(){
    if(this.settled)return;
    this.settled=true;
    const draft=this.editor?.value??this.options.draft;
    this.options.onDraft(draft);
    this.editor?.blur();releaseAll(this.contentEl);
    this.unbind?.();this.unbind=undefined;
    this.contentEl.empty();
    this.options.onClose(this.sendRequested);
  }
}
