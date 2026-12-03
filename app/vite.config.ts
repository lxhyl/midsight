import { defineConfig } from "vite";

export default defineConfig({
  // Preact's JSX runtime.
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  server: {
    // The app loads this address during `mygo dev` (devUrl in mygo.json).
    port: 5173,
    strictPort: true,
    // The development app and the packaged builds are not the page's.
    watch: { ignored: ["**/.mygo/**", "**/build/**"] },
  },
});
