import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    strictPort: true,
    host: "127.0.0.1",
    // Rust's build output (src-tauri/target, tens of thousands of files) is
    // rewritten on every cargo build; watching it stalled page loads for
    // ~30 s at `tauri dev` startup.
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    sourcemap: false,
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    css: true,
    // The VS Code extension has its own tests (node --test, in its folder).
    exclude: ["**/node_modules/**", "vscode-extension/**"],
  },
});
