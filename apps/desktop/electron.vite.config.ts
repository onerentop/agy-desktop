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
      externalizeDeps: {
        exclude: ["@agy-desktop/shared"],
      },
      rollupOptions: {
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
    root: resolve(__dirname, "."),
    build: {
      minify: true,
      sourcemap: false,
      target: "chrome134",
      rollupOptions: {
        input: {
          index: resolve(__dirname, "index.html"),
        },
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (
              id.includes("/react/") ||
              id.includes("/react-dom/") ||
              id.includes("/scheduler/") ||
              id.includes("/zustand/") ||
              id.includes("/i18next/") ||
              id.includes("/react-i18next/")
            ) {
              return "vendor-react";
            }
            // Keep KaTeX / math plugins out of manualChunks so Vite emits them strictly as
            // lazy dynamic-import chunks (never preloaded in index.html on initial boot).
            if (
              id.includes("/katex/") ||
              id.includes("/rehype-katex/") ||
              id.includes("/remark-math/") ||
              id.includes("/micromark-extension-math/") ||
              id.includes("/mdast-util-math/")
            ) {
              return undefined;
            }
            if (
              id.includes("/react-markdown/") ||
              id.includes("/remark-") ||
              id.includes("/rehype-") ||
              id.includes("/micromark") ||
              id.includes("/unified/") ||
              id.includes("/mdast-") ||
              id.includes("/hast-") ||
              id.includes("/unist-")
            ) {
              return "vendor-markdown";
            }
            return undefined;
          },
        },
      },
    },
    plugins: [react(), tailwindcss()],
  },
});
