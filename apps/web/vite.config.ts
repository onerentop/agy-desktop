import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const remoteTarget = process.env.AGY_REMOTE_TARGET || "http://127.0.0.1:39393";
const remoteOrigin = new URL(remoteTarget).origin;

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": {
        target: remoteTarget,
        changeOrigin: true,
        ws: true,
        configure(proxy) {
          proxy.on("proxyReq", (proxyReq) => {
            if (proxyReq.getHeader("origin")) {
              proxyReq.setHeader("origin", remoteOrigin);
            }
            if (proxyReq.getHeader("referer")) {
              proxyReq.setHeader("referer", `${remoteOrigin}/`);
            }
          });
        },
      },
    },
  },
  build: {
    outDir: "dist",
    minify: true,
    sourcemap: false,
    target: "chrome134",
    rolldownOptions: {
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
});
