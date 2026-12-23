import {pdfKey,figuresKey} from "./deepseek";
import {attachmentKey} from "./attachments";
import { updatePanel } from "./update";
import { Notice, App, PluginSettingTab, Setting } from "obsidian";
import type WikiPlugin from "./main";
export interface WikiSettings {
  baseUrl:string;model:string;contextWindow:number;maxTokens:number;maxSteps:number;
}
export const DEFAULT_SETTINGS:WikiSettings={baseUrl:"https://api.openai.com/v1",model:"",contextWindow:32768,maxTokens:4096,maxSteps:24};
export const SECRET_ID="llm-wiki-agent-api-key";
export class WikiSettingsTab extends PluginSettingTab {
  constructor(app:App,private plugin:WikiPlugin){super(app,plugin);}
  display(){
    const {containerEl}=this;containerEl.empty();
    containerEl.createEl("h2",{text:"LLM Wiki Agent"});
    if(this.plugin.manifest?.version)updatePanel(containerEl,this.plugin);
    containerEl.createEl("p",{text:"Agent 与文件操作在 Obsidian 本地运行。所读资料与会话内容会发送至你配置的 OpenAI-compatible API，请仅使用可信端点。API Key 使用 Obsidian SecretStorage，不写入 data.json。聊天及工具记录自动以明文保存在 .agents/sessions/，可能包含资料摘录，并随 Vault 同步。请勿在聊天中输入密码或其他密钥。"});
    new Setting(containerEl).setName("Token 用量").setDesc("统计本地聊天与摄入记录，不请求模型。").addButton(b=>b.setButtonText("查看用量").onClick(()=>this.plugin.openUsage()));
    new Setting(containerEl).setName("Codex 共享索引").setDesc("安装 wiki-index 和独立 Node 脚本，向已有 AGENTS.md 与四个 Wiki Skill 追加缺失的维护规则，保留原文。").addButton(b=>b.setButtonText("启用共享索引").onClick(()=>this.plugin.setupIndex()));
    const inbox=this.plugin.inboxControl;
    if(inbox)new Setting(containerEl).setName("摄入任务管理").setDesc("查看本机 Inbox 状态、失败原因和重试操作").addButton(b=>b.setButtonText("查看任务").setCta().onClick(inbox.panel));
    if(inbox)new Setting(containerEl).setName("原件直传").setDesc("允许聊天引用 raw/ 下的 PDF 和图片。若同时开启本机自动摄入，将自动把本平台 Inbox 中已有和新增的原件完整发送给模型 API。单件最多 10 MiB，多步任务会重复发送。").addToggle(t=>t.setValue(this.app.loadLocalStorage(attachmentKey)===true).onChange(v=>this.app.saveLocalStorage(attachmentKey,v)));
    if(inbox)new Setting(containerEl).setName("本机自动摄入").setDesc(inbox.root+" · 开启后自动向模型发送该目录的笔记和相关 Wiki 内容。直接写入 wiki/，不弹窗确认。同一平台只在一台设备启用。").addToggle(t=>t.setValue(inbox.enabled()).onChange(async value=>{try{await inbox.toggle(value);}catch{t.setValue(inbox.enabled());new Notice("无法保存 Inbox 设置");}}));
    new Setting(containerEl).setName("打开聊天").setDesc("打开 LLM Wiki Agent 的工作区标签，关闭设置即可查看。也可使用左侧书本图标、桌面底部状态栏或命令面板。").addButton(b=>b.setButtonText("打开 LLM Wiki").setCta().onClick(()=>void this.plugin.openWiki()));
    if(inbox)new Setting(containerEl).setName("DeepSeek PDF 解析").setDesc("仅适用于 api.deepseek.com。原件上传至 DeepSeek Files，服务端按页收费。任务完成后尝试删除临时上传。请使用支持文档的模型，例如 deepseek-flash。").addToggle(t=>t.setValue(this.app.loadLocalStorage(pdfKey)===true).onChange(v=>this.app.saveLocalStorage(pdfKey,v)));
    if(inbox)new Setting(containerEl).setName("识别 PDF 中的图片").setDesc("DeepSeek PDF 解析默认启用图文模式，识别照片、图表和示意图。图片额外消耗输入 Token。关闭后只提取文字，下次任务生效。").addToggle(t=>t.setValue(this.app.loadLocalStorage(figuresKey)!==false).onChange(v=>this.app.saveLocalStorage(figuresKey,v)));
    const s=this.plugin.settings;
    new Setting(containerEl).setName("Base URL").setDesc("例如 https://api.openai.com/v1；插件自动附加 /chat/completions。").addText(t=>t.setValue(s.baseUrl).onChange(async v=>{s.baseUrl=v.trim();await this.plugin.saveSettings()}));
    new Setting(containerEl).setName("API Key").addText(t=>{t.inputEl.type="password";t.setPlaceholder("输入新 Key（已有 Key 不展示）").onChange(v=>{this.app.secretStorage.setSecret(SECRET_ID,v.trim())})});
    new Setting(containerEl).setName("模型 ID").setDesc("使用支持 function/tool calling 的模型。").addText(t=>t.setValue(s.model).onChange(async v=>{s.model=v.trim();await this.plugin.saveSettings()}));
    const number=(name:string,key:"contextWindow"|"maxTokens"|"maxSteps",min:number,max:number)=>new Setting(containerEl).setName(name).addText(t=>{t.inputEl.type="number";t.inputEl.min=String(min);t.inputEl.max=String(max);t.setValue(String(s[key])).onChange(async v=>{const n=Number(v);if(Number.isInteger(n)&&n>=min&&n<=max){s[key]=n;await this.plugin.saveSettings()}})});
    new Setting(containerEl).setName("长文档预设").setDesc("128K 上下文、8192 最大输出、40 次工具调用。应用前请确认模型支持。").addButton(b=>b.setButtonText("应用预设").onClick(async()=>{
      Object.assign(s,{contextWindow:131072,maxTokens:8192,maxSteps:40});
      await this.plugin.saveSettings();this.display();new Notice("已应用长文档预设");
    }));
    number("上下文窗口（Tokens）","contextWindow",4096,2000000);
    number("最大输出 Tokens","maxTokens",256,32768);
    number("单次任务最大工具调用","maxSteps",1,80);
    new Setting(containerEl).setName("初始化 LLM Wiki").setDesc("只新建缺失目录及 AGENTS.md、CLAUDE.md、Wiki 导航、.agents/skills 内置工作流，不覆盖既有文件。").addButton(b=>b.setButtonText("初始化").onClick(()=>void this.plugin.initializeWiki()));
    new Setting(containerEl).setName("安装缺失 Wiki Skills").setDesc("将五个内置工作流写入 .agents/skills/<name>/SKILL.md。已有 Skill 不覆盖；修改后在聊天栏刷新。").addButton(b=>b.setButtonText("安装 Skills").onClick(()=>void this.plugin.installSkills()));
  }
}
