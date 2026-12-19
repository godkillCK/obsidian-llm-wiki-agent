import {KnowledgeIndex} from "./knowledge-index";
import { DIRS, STARTER_FILES } from "./wiki-policy";

export interface VaultPort {
  stamp?(path:string):string|undefined;
  knowledge?:KnowledgeIndex;
  list(): string[];
  read(path: string): Promise<string>;
  exists(path: string): boolean;
  create(path: string, content: string): Promise<void>;
  process(path: string, transform: (text: string) => string): Promise<void>;
  mkdir(path: string): Promise<void>;
  resolveLink(link: string, from: string): string | null;
}
export type Change = { path: string; before: string | null; after: string };
export type Approve = (change: Change, signal?: AbortSignal) => Promise<boolean>;
export const directWrite=(active:()=>boolean):Approve=>async(_,signal)=>!signal?.aborted&&active();
export function safePath(input: string, write = false): string {
  if (typeof input !== "string" || input.length > 500 || /[\\\x00-\x1f:*?"<>|]/.test(input) ||
      input.split("/").some(p => !p || p.startsWith(".") || p !== p.trim()) ||
      !input.toLowerCase().endsWith(".md") ||
      !(input === "AGENTS.md" || input.startsWith("raw/") || input.startsWith("wiki/"))) {
    throw new Error("仅允许 AGENTS.md、raw/、wiki/ 下的 Markdown 相对路径");
  }
  if (write && !input.startsWith("wiki/")) throw new Error("只允许写入 wiki/，raw/ 和 AGENTS.md 只读");
  return input;
}
export function visiblePath(path: string): boolean {
  try { safePath(path); return true; } catch { return false; }
}
export function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("操作已取消");
}
export function replaceUnique(text: string, oldText: string, newText: string): string {
  if (!oldText) throw new Error("old_text 不能为空");
  const start = text.indexOf(oldText);
  if (start < 0 || text.indexOf(oldText, start + 1) >= 0) throw new Error("old_text 必须精确且唯一匹配，请重新读取");
  return text.slice(0, start) + newText + text.slice(start + oldText.length);
}
export async function initialize(vault: VaultPort) {
  for (const dir of DIRS) await vault.mkdir(dir);
  const created: string[] = [];
  for (const [path, content] of Object.entries(STARTER_FILES)) {
    if (!vault.exists(path)) { await vault.create(path, content); created.push(path); }
  }
  return created;
}
export class WikiVault {
  constructor(private vault: VaultPort, private approve: Approve, private writable: boolean) {}
  index(query="",path="",offset=0,signal?:AbortSignal){
    return (this.vault.knowledge??new KnowledgeIndex()).find(this.vault,query,path,offset,signal);
  }
  list(scope: "wiki"|"raw"|"all", offset = 0, limit = 100) {
    const paths = this.vault.list().filter(visiblePath).filter(p => scope === "all" || p.startsWith(scope + "/")).sort();
    return { paths: paths.slice(offset, offset + Math.min(limit, 100)), total: paths.length, offset };
  }
  async read(input: string, start = 1, limit = 200) {
    const path = safePath(input);
    const lines = (await this.vault.read(path)).split("\n");
    const selection = lines.slice(start - 1, start - 1 + Math.min(limit, 200));
    const text = selection.join("\n");
    return { path, start, totalLines: lines.length, lines: text.slice(0, 16000), truncated: text.length > 16000 || start - 1 + selection.length < lines.length };
  }
  async search(query: string, scope: "wiki"|"raw"|"all", signal?: AbortSignal) {
    const term = query.trim().toLocaleLowerCase();
    if (!term) throw new Error("搜索词不能为空");
    const paths = this.vault.list().filter(visiblePath).filter(p => scope === "all" || p.startsWith(scope + "/")).sort();
    const results: {path:string; line:number; excerpt:string}[] = [];
    // Bounded scan for mobile memory and model context. Return actual coverage.
    let scanned = 0; let failures = 0;
    for (const path of paths.slice(0, 500)) {
      checkAbort(signal); scanned++;
      if (path.toLocaleLowerCase().includes(term)) results.push({path, line:0, excerpt:"路径匹配"});
      try {
        const lines = (await this.vault.read(path)).slice(0, 200000).split("\n");
        for (let i = 0; i < lines.length && results.length < 40; i++) {
          const at = lines[i].toLocaleLowerCase().indexOf(term);
          if (at >= 0) results.push({path, line:i+1, excerpt:lines[i].slice(Math.max(0,at-80),at+220)});
        }
      } catch { failures++; }
      if (results.length >= 40) break;
    }
    return { results:results.slice(0,40), scanned, total:paths.length, failures, bounded:true };
  }
  async create(input: string, content: string, signal?: AbortSignal) {
    const path = safePath(input,true); this.assertWrite(content); checkAbort(signal);
    if (this.vault.exists(path)) throw new Error("文件已存在，请用 edit_note");
    if (path === "wiki/log.md") throw new Error("请先初始化 Wiki，再用 append_log");
    if (!await this.approve({path,before:null,after:content},signal)) throw new Error("写入条件不满足，请检查来源是否已读取或任务是否已停止");
    checkAbort(signal);
    if (this.vault.exists(path)) throw new Error("文件已创建");
    await this.vault.mkdir(path.slice(0,path.lastIndexOf("/")));
    checkAbort(signal);
    await this.vault.create(path,content);
    return {path, status:"created"};
  }
  async edit(input: string, oldText: string, newText: string, signal?: AbortSignal) {
    const path = safePath(input,true); this.assertWrite(newText); checkAbort(signal);
    if (path === "wiki/log.md") throw new Error("log 只允许 append_log");
    const before = await this.vault.read(path);
    return this.apply(path,before,replaceUnique(before,oldText,newText),signal);
  }
  async appendLog(entry: string, signal?: AbortSignal) {
    this.assertWrite(entry); checkAbort(signal);
    const path = "wiki/log.md";
    const before = await this.vault.read(path);
    return this.apply(path,before,before + (before.endsWith("\n") ? "\n" : "\n\n") + entry.trim() + "\n",signal);
  }
  async lint(signal?: AbortSignal) {
    const paths = this.vault.list().filter(p => visiblePath(p) && p.startsWith("wiki/"));
    const baseNames = new Map<string,string[]>(), linked = new Set<string>(), missing: string[] = [], stale: string[] = [], evidence: string[] = [], failures: string[] = [];
    const index = this.vault.exists("wiki/index.md") ? await this.vault.read("wiki/index.md") : "";
    const indexed = new Set<string>();
    for (const match of index.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) {
      const resolved = this.vault.resolveLink(match[1], "wiki/index.md"); if(resolved) indexed.add(resolved);
    }
    const navigation = new Set(["wiki/index.md","wiki/overview.md","wiki/log.md"]);
    for (const path of paths.slice(0,500)) {
      checkAbort(signal);
      const name = path.split("/").at(-1)!.toLocaleLowerCase();
      baseNames.set(name,[...(baseNames.get(name) ?? []),path]);
      let body:string; try {body=await this.vault.read(path);}catch{failures.push(path);continue;}
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body)?.[1] ?? "";
      if (/^status:\s*(outdated|deprecated)\b/m.test(fm)) stale.push(path);
      if (!navigation.has(path) && !/^type:\s*topic\b/m.test(fm) &&
          !/^\s*(sources|raw):\s*(?:\[[^\]\n]+\]|["']?\[\[|\n\s*-)/m.test(fm)) evidence.push(path);
      for (const match of body.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) {
        const resolved = this.vault.resolveLink(match[1],path);
        if (resolved) { if(resolved!==path) linked.add(resolved); }
        else if (missing.length < 100) missing.push(path+" → "+match[1]);
      }
    }
    const truncated = paths.length > 500, scanned = paths.slice(0,500);
    return { scanned:scanned.length,total:paths.length,truncated,missing:missing.slice(0,50),
      duplicateNames:[...baseNames.values()].filter(group => group.length>1).slice(0,30),
      missingEvidence:evidence.slice(0,50), markedStale:stale.slice(0,50),
      unindexed:scanned.filter(p=>!navigation.has(p)&&!indexed.has(p)).slice(0,50),
      orphanCandidates:scanned.filter(p=>!navigation.has(p)&&!linked.has(p)).slice(0,50), failures:failures.slice(0,30),
      note:"启发式检查，仅检查 Wiki 内 Markdown/同名/双链及属性；语义重复、冲突、过时性需模型回溯证据。孤立仅指未发现 Wiki 入链。结果最多列出指定条数。" };
  }
  private assertWrite(text: string) {
    if (!this.writable) throw new Error("当前工作流只读");
    if (typeof text !== "string" || text.length > 40000) throw new Error("单次写入不得超过 40000 字符");
  }
  private async apply(path: string,before: string,after: string,signal?:AbortSignal) {
    if (before===after) return {path,status:"unchanged"};
    checkAbort(signal);
    if (!await this.approve({path,before,after},signal)) throw new Error("写入条件不满足，请检查来源是否已读取或任务是否已停止");
    checkAbort(signal);
    // The compare-and-swap is done inside Obsidian's atomic process callback.
    await this.vault.process(path,current=>{
      checkAbort(signal);
      if (current!==before) throw new Error("文件已改变，请重新读取后再修改");
      return after;
    });
    return {path,status:"updated"};
  }
}
