import { defineConfig } from "vite";

export default defineConfig({
  build: {
    target: "es2022",
  },
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
});
