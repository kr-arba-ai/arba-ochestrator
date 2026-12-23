import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const API = "http://127.0.0.1:18450";

export default defineConfig({
  plugins: [react()],
  server: { host: "127.0.0.1", port: 18451, strictPort: true, proxy: { "/api": { target: API, changeOrigin: true } } },
  build: { chunkSizeWarningLimit: 900 },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
