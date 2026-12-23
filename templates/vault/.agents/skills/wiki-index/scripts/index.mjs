// Generated from src/index-cli.ts and src/knowledge-index.ts. No npm dependencies.

// src/index-cli.ts
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

// src/paths.ts
function safePath(input, write = false) {
  if (typeof input !== "string" || input.length > 500 || /[\\\x00-\x1f:*?"<>|]/.test(input) || input.split("/").some((p) => !p || p.startsWith(".") || p !== p.trim()) || !input.toLowerCase().endsWith(".md") || !(input === "AGENTS.md" || input.startsWith("raw/") || input.startsWith("wiki/"))) {
    throw new Error("\u4EC5\u5141\u8BB8 AGENTS.md\u3001raw/\u3001wiki/ \u4E0B\u7684 Markdown \u76F8\u5BF9\u8DEF\u5F84");
  }
  if (write && !input.startsWith("wiki/")) throw new Error("\u53EA\u5141\u8BB8\u5199\u5165 wiki/\uFF0Craw/ \u548C AGENTS.md \u53EA\u8BFB");
  return input;
}
function visiblePath(path) {
  try {
    safePath(path);
    return true;
  } catch {
    return false;
  }
}
function checkAbort(signal) {
  if (signal?.aborted) throw new Error("\u64CD\u4F5C\u5DF2\u53D6\u6D88");
}

// src/knowledge-index.ts
var clean = (s) => s.replace(/\s+/g, " ").trim();
function extract(path, body, stamp) {
  const lines = body.split(/\r?\n/);
  let from = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) from = end + 1;
  }
  const meta = lines.slice(0, from).join(" ");
  let title = path.split("/").pop().slice(0, -3);
  const sections = [];
  let start = from + 1, heading = title, summary = "", code = false;
  const finish = (end) => {
    if (start <= end && (summary || heading)) sections.push({ heading, start, end, summary: clean(summary).slice(0, 240) });
    summary = "";
  };
  for (let i = from; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/^(?:```|~~~)/.test(line)) {
      code = !code;
      continue;
    }
    if (code) continue;
    const h = /^(#{1,6})\s+(.+)/.exec(line);
    if (h) {
      finish(i);
      start = i + 1;
      heading = h[2].slice(0, 120);
      if (h[1] === "#" && !sections.length) title = heading;
    } else if (summary.length < 240 && line) summary += " " + line.slice(0, 240);
  }
  finish(lines.length);
  const explicit = lines.slice(0, from).find((l) => /^(summary|description):\s+/.test(l))?.replace(/^\w+:\s+/, "");
  return {
    path,
    folder: path.slice(0, path.lastIndexOf("/")),
    title,
    meta: meta.slice(0, 1200),
    summary: (explicit || sections.find((s) => s.summary)?.summary || title).slice(0, 180),
    sections,
    stamp
  };
}
function terms(q) {
  const words = q.toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\p{N}_+.\-]+/gu) ?? [];
  return [...new Set(words.flatMap((w) => /^[\p{Script=Han}]{3,}$/u.test(w) ? [w, ...Array.from({ length: w.length - 1 }, (_, i) => w.slice(i, i + 2))] : [w]))].slice(0, 48);
}
var root = ".agents/indexes";
var pageDir = root + "/pages";
function eligible(p) {
  return p.startsWith("wiki/") && visiblePath(p) && !/^wiki\/(index|log|overview)\.md$/i.test(p);
}
async function sha(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
var format = "llm-wiki-index/1";
var serialize = (value) => JSON.stringify(value) + "\n";
function parse(raw) {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function order(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
async function cached(raw, path, hash) {
  const data = parse(raw);
  if (data?.format !== format || data.hash !== hash || data.page?.path !== path || !Array.isArray(data.page.sections) || !data.page.sections.every((s) => s && typeof s.heading === "string" && typeof s.summary === "string" && Number.isInteger(s.start) && Number.isInteger(s.end)) || !["folder", "title", "summary", "meta"].every((k) => typeof data.page[k] === "string")) return;
  if (data.checksum === await sha(serialize(data.page))) return data.page;
}
var KnowledgeIndex = class {
  constructor(disk2) {
    this.disk = disk2;
  }
  disk;
  chain = Promise.resolve();
  hashes = /* @__PURE__ */ new Map();
  sync(port, mode = "update") {
    const task = this.chain.then(() => this.reconcile(port, mode));
    this.chain = task.then(() => {
    }, () => {
    });
    return task;
  }
  async reconcile(port, mode) {
    const disk2 = this.disk;
    if (!disk2) throw Error("\u7D22\u5F15\u5B58\u50A8\u672A\u914D\u7F6E");
    const check = mode === "check";
    const paths2 = [...new Set(port.list().filter(eligible))].sort(order);
    const expected = /* @__PURE__ */ new Set();
    const entries = [];
    const issues = [];
    let changed = 0, removed = 0;
    for (const path of paths2) {
      const known = this.hashes.get(path);
      const id = known?.id ?? await sha(path), file = pageDir + "/" + id + ".json";
      expected.add(file);
      const stamp = port.stamp?.(path);
      if (mode === "auto" && stamp && known?.stamp === stamp && this.pages.get(path)?.stamp === stamp) {
        entries.push({ path, id, hash: known.hash });
        continue;
      }
      const body = await port.read(path), hash = await sha(body);
      const raw2 = await disk2.read(file);
      const page = (mode === "update" || mode === "auto" ? await cached(raw2, path, hash) : void 0) ?? extract(path, body);
      const record = serialize({ format, hash, checksum: await sha(serialize(page)), page });
      if (stamp && port.stamp?.(path) !== stamp) throw Error("\u7D22\u5F15\u671F\u95F4\u6587\u4EF6\u53D8\u5316 " + path);
      if (raw2 !== record) {
        if (check) issues.push(path);
        else {
          await disk2.write(file, record);
          changed++;
        }
      }
      this.pages.set(path, { ...page, stamp });
      if (!check) this.hashes.set(path, { hash, id, stamp });
      else if (raw2 !== record) this.hashes.delete(path);
      entries.push({ path, id, hash });
    }
    const existing = new Set(paths2);
    const latest = port.list().filter(eligible);
    if (latest.length !== paths2.length || latest.some((p) => !existing.has(p))) throw Error("\u7D22\u5F15\u671F\u95F4\u6587\u4EF6\u5217\u8868\u5DF2\u53D8\u5316");
    for (const key of this.pages.keys()) if (!existing.has(key)) this.invalidate(key);
    const manifest = root + "/manifest.json";
    const raw = await disk2.read(manifest);
    const next = serialize({ format, entries });
    if (raw !== next) {
      if (check) issues.push(manifest);
      else await disk2.write(manifest, next);
    }
    const current = new Set(port.list());
    for (const file of await disk2.list()) {
      if (expected.has(file) || !/^\.agents\/indexes\/pages\/[0-9a-f]{64}\.json$/.test(file)) continue;
      const old = parse(await disk2.read(file));
      if (old?.format !== format || typeof old.page?.path !== "string" || !eligible(old.page.path) || file !== pageDir + "/" + await sha(old.page.path) + ".json") continue;
      if (check) issues.push(file);
      else if (!current.has(old.page.path)) {
        await disk2.remove(file);
        removed++;
      }
    }
    return { pages: paths2.length, changed, removed, issues };
  }
  pages = /* @__PURE__ */ new Map();
  clear() {
    this.pages.clear();
    this.hashes.clear();
  }
  invalidate(path) {
    this.pages.delete(path);
    this.hashes.delete(path);
  }
  async find(port, query = "", path = "", offset = 0, signal) {
    const paths2 = new Set(port.list().filter(eligible));
    for (const key of this.pages.keys()) if (!paths2.has(key)) this.invalidate(key);
    const pages = [];
    let failures = 0;
    for (const key of paths2) {
      checkAbort(signal);
      if (path && key !== path && !key.startsWith(path + "/")) continue;
      const stamp = port.stamp?.(key);
      let page = this.pages.get(key);
      if (!page || !stamp || stamp !== page.stamp) {
        try {
          const body = await port.read(key);
          let saved;
          if (this.disk) {
            try {
              saved = await cached(await this.disk.read(pageDir + "/" + await sha(key) + ".json"), key, await sha(body));
            } catch {
            }
          }
          page = saved ? { ...saved, stamp } : extract(key, body, stamp);
          if (stamp && stamp === port.stamp?.(key)) this.pages.set(key, page);
        } catch {
          failures++;
          this.pages.delete(key);
          continue;
        }
      }
      pages.push(page);
    }
    checkAbort(signal);
    pages.sort((a, b) => order(a.path, b.path));
    const slice = (items, size) => ({ total: items.length, failures, items: items.slice(offset, offset + size), next: offset + size < items.length ? offset + size : null });
    const exact = pages.find((p) => p.path === path);
    if (exact) return { level: "sections", path, ...slice(exact.sections, 10) };
    const keys = terms(query);
    if (!keys.length && !path) {
      const dirs = /* @__PURE__ */ new Map();
      for (const page of pages) {
        const group = dirs.get(page.folder) ?? [];
        group.push(page);
        dirs.set(page.folder, group);
      }
      return { level: "folders", ...slice([...dirs].sort(([a], [b]) => order(a, b)).map(([folder, group]) => ({
        folder,
        count: group.length,
        topics: group.slice(0, 4).map((p) => p.title.slice(0, 48))
      })), 16) };
    }
    const score = (s) => {
      const text = s.toLowerCase();
      return keys.reduce((n, k) => n + (text.includes(k) ? Math.min(8, k.length) : 0), 0);
    };
    const hits = pages.map((p) => {
      let best, top = 0;
      for (const section of p.sections) {
        const n = score(section.heading) * 2 + score(section.summary);
        if (n > top) {
          best = section;
          top = n;
        }
      }
      const rank = score(p.title + " " + p.path) * 5 + score(p.meta) * 2 + score(p.summary) + top;
      return { path: p.path, title: p.title, summary: p.summary, match: best, rank };
    }).filter((p) => !keys.length || p.rank).sort((a, b) => b.rank - a.rank || order(a.path, b.path));
    return { level: "pages", ...slice(hits, 6) };
  }
};

// src/index-cli.ts
var vault = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
var full = (p) => join(vault, p);
async function stat(p) {
  try {
    const s = await lstat(full(p));
    if (s.isSymbolicLink()) throw Error("\u62D2\u7EDD\u7B26\u53F7\u94FE\u63A5 " + p);
    return s;
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
async function paths(dir) {
  const result = [];
  for (const entry of await readdir(full(dir), { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
    const p = dir + "/" + entry.name;
    if (entry.isDirectory()) result.push(...await paths(p));
    else if (entry.isFile() && eligible(p)) result.push(p);
  }
  return result;
}
var disk = {
  async read(p) {
    return await stat(p) ? readFile(full(p), "utf8") : null;
  },
  async write(p, data) {
    await stat(p);
    const tmp = full(p) + "." + randomUUID() + ".tmp";
    await writeFile(tmp, data, { flag: "wx", mode: 384 });
    try {
      await rename(tmp, full(p));
    } finally {
      await unlink(tmp).catch(() => {
      });
    }
  },
  async list() {
    return await stat(pageDir) ? (await readdir(full(pageDir))).map((n) => pageDir + "/" + n) : [];
  },
  async remove(p) {
    if ((await stat(p))?.isFile()) await unlink(full(p));
  }
};
async function main() {
  const [cmd, arg = "", page = "0"] = process.argv.slice(2);
  if (!["build", "update", "check", "search", "sections", "catalog"].includes(cmd)) throw Error("index.mjs build | update | check | catalog | search <\u5173\u952E\u8BCD> [offset] | sections <wiki/\u8DEF\u5F84> [offset]");
  if (!(await stat("wiki"))?.isDirectory()) throw Error("\u7F3A\u5C11 wiki/\uFF0C\u8BF7\u4ECE Vault \u7684 .agents/skills/wiki-index/scripts \u8FD0\u884C");
  for (const dir of [".agents", ".agents/indexes", pageDir]) {
    const info = await stat(dir);
    if (info && !info.isDirectory()) throw Error("\u76EE\u5F55\u4E0D\u53EF\u7528 " + dir);
    if (!info && (cmd === "build" || cmd === "update")) await mkdir(full(dir), { recursive: true });
  }
  const files = await paths("wiki");
  const source = { list: () => files, read: (p) => readFile(full(p), "utf8") };
  const index = new KnowledgeIndex(disk);
  if (cmd === "check" || cmd === "build" || cmd === "update") {
    const report = await index.sync(source, cmd);
    if (report.issues.length) process.exitCode = 1;
    return report;
  }
  if (cmd === "sections" && !files.includes(arg)) throw Error("\u6CA1\u6709\u53EF\u7D22\u5F15\u7684\u77E5\u8BC6\u9875 " + arg);
  if (cmd === "search" && !arg.trim()) throw Error("\u8BF7\u8F93\u5165\u68C0\u7D22\u8BCD");
  const offset = Number(page);
  if (!Number.isSafeInteger(offset) || offset < 0) throw Error("\u65E0\u6548\u7684\u5206\u9875\u504F\u79FB");
  const result = await index.find(source, cmd === "search" ? arg : "", cmd === "search" ? "" : arg, offset);
  if (result.failures) process.exitCode = 1;
  return result;
}
main().then((result) => console.log(JSON.stringify(result, null, 2))).catch((e) => {
  console.error(e instanceof Error ? e.message : "\u7D22\u5F15\u64CD\u4F5C\u5931\u8D25");
  process.exitCode = 2;
});
