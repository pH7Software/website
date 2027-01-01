import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const covers = {
  "/showcase/": "photo-walk-club",
  "/promote-mobile-app/": "running-club-app",
  "/promote-your-social-business/": "harbour-walk",
};

const ink = "#18132d";
const paper = "#fffdf9";
const accents = ["#c9f45b", "#ff6d85", "#b9b1ff", "#ffb67e", "#8aead7"];

// Build an individual network of member tiles for each route. The same page
// always gets the same illustration, regardless of render order.
function network(pathname) {
  const seed = createHash("sha256").update(pathname).digest();
  const tiles = Array.from(seed.subarray(0, 16), (value, index) => {
    const x = (index % 4) * 100;
    const y = Math.floor(index / 4) * 100;
    const colour = accents[value % accents.length];
    const shapes = [
      '<circle cx="46" cy="46" r="45"/>',
      '<path d="M0 92V0h92a92 92 0 0 1-92 92"/>',
      '<path d="M46 84 10 50C-18 20 25-9 46 17 67-9 110 20 82 50Z"/>',
      '<rect width="92" height="92" rx="17"/><circle cx="46" cy="46" r="22" fill="' + ink + '"/>',
    ];
    return `<g transform="translate(${x} ${y}) rotate(${90 * (value % 4)} 46 46)" fill="${colour}">${shapes[(value >> 2) % shapes.length]}</g>`;
  });
  return `<g transform="translate(746 120)">${tiles.join("")}</g>`;
}

async function preview({ name, url }) {
  const pathname = new URL(url).pathname;
  const cover = covers[pathname];
  if (cover) {
    const input = new URL(`../public/images/showcase/${cover}.webp`, import.meta.url);
    return sharp(fileURLToPath(input)).resize(1200, 630).png();
  }

  const title = name.replace(/ \| pH7Builder$/, "").replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").trim();
  const safeTitle = title.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const heading = await sharp({ text: {
    text: `<span foreground="${paper}">${safeTitle}</span>`,
    font: "sans bold 64", width: 645, wrap: "word-char", rgba: true, spacing: 5,
  }}).png().toBuffer();
  const { data, info } = await sharp(heading).resize(645, 344, { fit: "inside", withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
  const art = `<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg">
    <rect width="1200" height="630" fill="${ink}"/>
    <g font-family="sans-serif" font-weight="bold">
      <text x="62" y="93" font-size="41" fill="${paper}">pH7Builder</text>
      <circle cx="330" cy="80" r="9" fill="#ff6d85"/>
      <text x="62" y="563" font-size="26" fill="#c9f45b">ph7builder.com</text>
    </g>
    ${network(pathname)}
  </svg>`;
  return sharp(Buffer.from(art)).composite([{ input: data, left: 62, top: Math.floor((630 - info.height) / 2) }]).png();
}

// Use the rendered WebPage metadata so collection pages, tools and nested
// routes share one source of truth. Hand-designed cards keep their own paths.
export async function generatePagePreviews({ dir, logger }) {
  const root = fileURLToPath(dir);
  const files = await readdir(root, { recursive: true });
  let count = 0;
  for (const file of files.filter(name => name.endsWith(".html"))) {
    const html = await readFile(path.join(root, file), "utf8");
    const schema = html.match(/<script type="application\/ld\+json">(.+?)<\/script>/s)?.[1];
    if (!schema) continue;
    const page = JSON.parse(schema)["@graph"]?.find(item => item["@type"] === "WebPage");
    if (!page) continue;
    const filename = path.basename(new URL(page.primaryImageOfPage.url).pathname);
    if (filename !== "preview.png" && filename !== "404.png") continue;
    const image = await preview(page);
    await image.toFile(path.join(root, path.dirname(file), filename));
    count++;
  }
  logger.info(`Generated ${count} page previews`);
}
