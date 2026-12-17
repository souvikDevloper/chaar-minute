// Bundle each Lambda entry point into backend/dist/<name>/index.mjs with esbuild.
// One small file per function, no node_modules shipped, fast cold starts.
import { build } from "esbuild";
import { rmSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));
const fns = {
  api: "src/handlers/api.ts",
  dispatch: "src/handlers/dispatch.ts",
  bot: "src/handlers/bot.ts",
  small: "src/handlers/small.ts",
};

rmSync(path.join(root, "dist"), { recursive: true, force: true });
for (const [name, entry] of Object.entries(fns)) {
  const out = path.join(root, "dist", name);
  mkdirSync(out, { recursive: true });
  await build({
    entryPoints: [path.join(root, entry)],
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    outfile: path.join(out, "index.mjs"),
    minify: true,
    sourcemap: false,
    // ESM bundles need a real require() for the few CommonJS deps that use it.
    banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
    logLevel: "warning",
  });
  writeFileSync(path.join(out, "package.json"), '{"type":"module"}');
  console.log(`built ${name}`);
}
