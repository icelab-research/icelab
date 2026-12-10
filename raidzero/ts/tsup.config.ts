import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm"],
    platform: "browser",
    target: "es2020",
    dts: true,
    sourcemap: true,
    clean: true,
  },
  {
    entry: { "node/index": "src/node/index.ts", "node/register": "src/node/register.ts" },
    format: ["esm"],
    platform: "node",
    target: "node20",
    dts: { entry: { "node/index": "src/node/index.ts" } },
    sourcemap: true,
  },
]);
