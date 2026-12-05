import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

export default defineConfig({
  main: {
    build: {
      minify: true,
      sourcemap: false,
      // Bundle all pure-JS main-process dependencies (including @larksuiteoapi/node-sdk,
      // msedge-tts, zod, @agentclientprotocol/sdk, workspace packages) into out/main/index.js
      // because electron-builder.yml strips node_modules/** except the explicit native/data list.
      externalizeDeps: false,
      rollupOptions: {
        external: ["electron", "transcribe-cpp", "koffi", "opencc-js"],
        input: {
          index: resolve(__dirname, "electron/main/index.ts"),
        },
      },
    },
  },
  preload: {
    build: {
      minify: true,
      sourcemap: false,
      // Sandboxed Electron preload scripts may ONLY require("electron"); never emit
      // external require("<npm-pkg>") calls (e.g. require("zod")) into out/preload/index.cjs.
      externalizeDeps: false,
      rollupOptions: {
        external: ["electron"],
        input: {
          index: resolve(__dirname, "electron/preload/index.ts"),
        },
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, "../web"),
    build: {
      outDir: resolve(__dirname, "out/renderer"),
      minify: true,
      sourcemap: false,
      target: "chrome134",
      rolldownOptions: {
        input: {
          index: resolve(__dirname, "../web/index.html"),
        },
        output: {
          codeSplitting: {
            groups: [
              {
                name: "vendor-react",
                test: /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:react|react-dom|scheduler|zustand|i18next|react-i18next)[\\/]/,
                priority: 40,
              },
              {
                name: "vendor-zod",
                test: /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?zod[\\/]/,
                priority: 30,
              },
              {
                name: "vendor-icons",
                test: /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?lucide-react[\\/]/,
                priority: 20,
              },
              {
                name: "vendor-markdown",
                // Keep KaTeX / math plugins out of static vendor chunks so Vite emits them
                // strictly as lazy dynamic-import chunks (never preloaded on initial boot).
                test(id) {
                  const normalized = id.replaceAll("\\", "/");
                  if (!normalized.includes("/node_modules/")) return false;
                  if (
                    normalized.includes("/katex/") ||
                    normalized.includes("/rehype-katex/") ||
                    normalized.includes("/remark-math/") ||
                    normalized.includes("/micromark-extension-math/") ||
                    normalized.includes("/mdast-util-math/")
                  ) {
                    return false;
                  }
                  return (
                    normalized.includes("/react-markdown/") ||
                    normalized.includes("/remark-") ||
                    normalized.includes("/rehype-") ||
                    normalized.includes("/micromark") ||
                    normalized.includes("/unified/") ||
                    normalized.includes("/mdast-") ||
                    normalized.includes("/hast-") ||
                    normalized.includes("/unist-")
                  );
                },
                priority: 10,
              },
            ],
          },
        },
      },
    },
    plugins: [react(), tailwindcss()],
  },
});
