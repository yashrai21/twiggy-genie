import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Fonts stay real files: the server's CSP allows font-src 'self' only, not data: URLs.
  build: { assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined) },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8787", "/mcp": "http://localhost:8787" },
  },
});
