import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const target = process.env.CM_API ?? "https://d25i0i5c2snk7t.cloudfront.net";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": { target, changeOrigin: true },
      "/voice": { target, changeOrigin: true, ws: true },
    },
  },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
});
