import { defineConfig } from "astro/config";
import { generatePagePreviews } from "./scripts/generate-page-previews.mjs";

export default defineConfig({
  integrations: [{
    name: "page-previews",
    hooks: { "astro:build:done": generatePagePreviews },
  }],
  output: "static",
  site: "https://ph7builder.com",
  trailingSlash: "always",
});
