import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  root: path.resolve(__dirname, "web"),
  plugins: [react()],
  build: {
    outDir: path.resolve(__dirname, "dist-web"),
    emptyOutDir: true
  },
  server: {
    port: 5173,
    proxy: {
      "/admin": "http://127.0.0.1:8787",
      "/v1": "http://127.0.0.1:8787"
    }
  }
});
