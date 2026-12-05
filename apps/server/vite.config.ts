import { builtinModules } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const currentDir = dirname(fileURLToPath(import.meta.url));
const nodeBuiltins = builtinModules.flatMap((mod) =>
  mod.startsWith("node:") ? [mod] : [mod, `node:${mod}`],
);
const nativeExternals = ["transcribe-cpp", "koffi", "opencc-js"];

export default defineConfig({
  ssr: {
    noExternal: true,
    external: [...nodeBuiltins, ...nativeExternals],
  },
  build: {
    ssr: resolve(currentDir, "src/headlessServer.ts"),
    outDir: resolve(currentDir, "dist"),
    emptyOutDir: true,
    target: "node22",
    minify: true,
    sourcemap: false,
    rolldownOptions: {
      external: [...nodeBuiltins, ...nativeExternals],
      output: {
        format: "esm",
        entryFileNames: "index.mjs",
        codeSplitting: false,
        banner: [
          "#!/usr/bin/env node",
          'import { createRequire as __agyCreateRequire } from "node:module";',
          'import { fileURLToPath as __agyFileURLToPath } from "node:url";',
          'import { dirname as __agyDirname } from "node:path";',
          "const require = __agyCreateRequire(import.meta.url);",
          "const __filename = __agyFileURLToPath(import.meta.url);",
          "const __dirname = __agyDirname(__filename);",
        ].join("\n"),
      },
    },
  },
});
