import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// STUDIO_BASE is the URL path the app is served from, e.g. /SchroSIM/studio/ on GitHub Pages.
export default defineConfig({
  base: process.env.STUDIO_BASE ?? "/",
  plugins: [react()],
  test: { include: ["tests/**/*.test.ts"] },
});
