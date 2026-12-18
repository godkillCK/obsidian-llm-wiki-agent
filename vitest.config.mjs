import {defineConfig} from "vitest/config";
import {fileURLToPath} from "node:url";

// obsidian ships TypeScript declarations only. UI tests mock the actual host;
// resolving this placeholder makes the mock available to Vite's module loader.
export default defineConfig({
  resolve:{alias:{obsidian:fileURLToPath(new URL("./tests/obsidian-stub.ts",import.meta.url))}}
});
