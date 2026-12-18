import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";

// A build stamp shown in the footer, so anyone can see which version they have.
const sha = (() => { try { return execSync("git rev-parse --short HEAD").toString().trim(); } catch { return "dev"; } })();
const BUILD = `${sha} · ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })} IST`;

const target = process.env.CM_API ?? "https://d25i0i5c2snk7t.cloudfront.net";

export default defineConfig({
  plugins: [react()],
  define: { __BUILD__: JSON.stringify(BUILD) },
  server: {
    proxy: {
      "/api": { target, changeOrigin: true },
      "/voice": { target, changeOrigin: true, ws: true },
    },
  },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
});
