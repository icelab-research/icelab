// bundles the browser entry the way an app would (minified, all deps in)
// and prints its gzip size. keep an eye on this number in review.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const result = await build({
  stdin: { contents: 'import { init } from "./src/index.ts"; init({ key: "", service: "size" });', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: "es2020",
  write: false,
  metafile: true,
});
const code = result.outputFiles[0].contents;
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(`browser bundle: ${kb(code.length)} minified, ${kb(gzipSync(code, { level: 9 }).length)} gzip`);
if (process.argv.includes("--top")) {
  const inputs = Object.entries(Object.values(result.metafile.outputs)[0].inputs)
    .map(([file, { bytesInOutput }]) => [file.replace(/.*node_modules\//, ""), bytesInOutput])
    .sort((a, b) => b[1] - a[1]);
  const byPackage = new Map();
  for (const [file, bytes] of inputs) {
    const name = file.startsWith("@") ? file.split("/").slice(0, 2).join("/") : file.split("/")[0];
    byPackage.set(name, (byPackage.get(name) ?? 0) + bytes);
  }
  for (const [name, bytes] of [...byPackage].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${kb(bytes)}  ${name}`);
}
