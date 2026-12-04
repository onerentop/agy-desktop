import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const desktopRemoteTarget = process.env.AGY_REMOTE_TARGET || "http://127.0.0.1:39393";
const desktopRemoteOrigin = new URL(desktopRemoteTarget).origin;

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 5178,
    proxy: {
      "/api": {
        target: desktopRemoteTarget,
        changeOrigin: true,
        configure(proxy) {
          proxy.on("proxyReq", (proxyReq) => {
            if (proxyReq.getHeader("origin")) {
              proxyReq.setHeader("origin", desktopRemoteOrigin);
            }
            if (proxyReq.getHeader("referer")) {
              proxyReq.setHeader("referer", `${desktopRemoteOrigin}/`);
            }
          });
        },
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
    target: "es2022",
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "vendor-react",
              test: /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:react|react-dom|scheduler|zustand)[\\/]/,
              priority: 30,
            },
            {
              name: "vendor-zod",
              test: /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?zod[\\/]/,
              priority: 20,
            },
            {
              name: "vendor-ui",
              test: /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:lucide-react|@capacitor[\\/])/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
});
