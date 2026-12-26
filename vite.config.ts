import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// @ts-expect-error The build helper is plain JavaScript.
import { buildDrawings } from "./scripts/drawings/build.mjs";
// @ts-expect-error The build helper is plain JavaScript.
import { buildGraphics } from "./scripts/graphics/build.mjs";
import { filingNames } from "./scripts/filing-index/names.ts";

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: "filing-comparison-labels",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "filing-names.js", source: filingNames() });
    },
  }, {
    name: "drawings",
    apply: "build",
    async generateBundle() {
      for (const { name, source } of await buildDrawings() as { name: string; source: string }[]) this.emitFile({ type: "asset", fileName: name, source });
    },
  }, {
    name: "commons-graphics",
    apply: "build",
    async generateBundle() {
      for (const { name, source } of await buildGraphics() as { name: string; source: string }[]) {
        this.emitFile({ type: "asset", fileName: name, source });
      }
    },
  }, {
    name: "worker-provided-editorial-catalog",
    apply: "build",
    enforce: "pre",
    transform(_code, id) {
      // The Worker selects the catalog for each page. A shared browser chunk
      // must not embed the retired editorial records from the signed seed.
      if (id.endsWith("/src/content/published-catalog.json")) return "[]";
    },
  }],
});
