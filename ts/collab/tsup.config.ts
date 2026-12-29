import { copyFileSync } from "node:fs";
import { defineConfig } from "tsup";

// `dist` is cleaned by the build script: two configs cleaning in parallel would race.
export default defineConfig([
  {
    entry: ["src/index.ts"],
    format: ["esm", "cjs"],
    dts: true,
    sourcemap: true,
    splitting: false,
    external: ["react", "react-dom"],
    banner: {
      js: '"use client";',
    },
    onSuccess: async () => {
      copyFileSync("src/styles.css", "dist/styles.css");
    },
  },
  {
    // the server entry runs outside react, so no "use client" banner.
    entry: ["src/server.ts"],
    format: ["esm", "cjs"],
    dts: true,
    sourcemap: true,
    splitting: false,
    external: ["bun:sqlite"],
  },
]);
