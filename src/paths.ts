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
