import { publicationIssue, hasPrivateHeading } from "./publication-policy.mjs";
import { createHash } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { formatUsd } from "../src/lib/marketplace.mjs";
import { supportGaps } from "./review-marketplace-support.mjs";
import { productManifests } from "../marketplace/catalog/index.mjs";
import { monthlyHelp } from "../src/data/services.ts";
import { phpRange, phpVersions, site } from "../src/data/site.ts";
import { buildMapAreas } from "../src/data/build-map.ts";
import marketplace from "../marketplace/config.json" with { type: "json" };
import { checkModulePage, checkRecoveryPage } from "./verify-marketplace-storefront.mjs";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const sandboxAllowed = marketplace.checkout.enabled && marketplace.checkout.environment === "sandbox";
const productionOrigin = "https://ph7builder.com";
const failures = new Set();
const correctLicence = "https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/20.x/LICENSE.md";
const retiredDestinations = /(?:clients\.hizup\.com|hizup\.net\/clients|paypal\.com\/cgi-bin\/webscr|goo\.gl\/forms|mailto:hi@ph7\.me|http:\/{3})/i;

// Page-builder fragments can survive independently of their link labels.
const editorLabel = /\b(?:Add New Row|(?:Add|Edit|Clone|Remove) Element|Advanced Element Options)\b/i;
const editorLink = /#(?:op-le-advanced|clone-element|add_element|add-new-row|delete-row|clone-row|copy-row|paste-row)\b/i;
const shortcode = /(?:\[|&#0*91;|&#x0*5b;)\/?(?:headline|custom_html|text_block|give_form)\b/i;

function checkLegacyContent(content, relative) {
  const residue = content.match(editorLabel) ?? content.match(editorLink) ?? content.match(shortcode);
  if (residue) failures.add(`Legacy editor markup in ${relative}: ${residue[0]}`);
}

// The shared header and footer can make an empty article look complete.
function checkArticleBody(html, relative) {
  const body = html.match(/<div\b[^>]*class="article-content prose"[^>]*>(.*?)<\/div>\s*<(?:aside|footer)\b/s)?.[1];
  if (!body) {
    failures.add("Missing article body: " + relative);
    return;
  }
  const text = body.replace(/<[^>]*>/g, " ").replace(/&nbsp;|\s+/gi, " ").trim();
  if (!text || /^(?:This entry is retained so links from the former |coming soon[.!]?\s*$|lorem ipsum dolor sit amet)/i.test(text)) {
    failures.add("Empty or placeholder article: " + relative);
  }
  if (/<a\b[^>]*\shref\s*=[^>]*>(?:\s|&nbsp;)*<\/a>/i.test(body)) failures.add("Empty article link: " + relative);
  if (/<p\b[^>]*>(?:\s|&nbsp;)*<\/p>/i.test(body)) failures.add("Empty article paragraph: " + relative);
  if (/\b(?:this video (?:explains|shows)|short video showing|first screenshot of|tutorial video, you will see)\b/i.test(text) &&
      !/<(?:video|iframe|img)\b|href=["'][^"']*(?:youtube\.com|youtu\.be|vimeo\.com|\.mp4|\.webm)\b/i.test(body)) {
    failures.add("Article refers to missing media: " + relative);
  }
  const missingForm = /(?:newsletter (?:box|form) below|(?:the )?(?:form|box) below to subscribe|below ["“]Keep in Touch["”] form)/i;
  if (missingForm.test(text) && !/<form\b/i.test(body)) failures.add("Missing subscription form: " + relative);
  if (/\shref=["']\/(?:memberships|order|pro|startup-kit-social-business|coupon-promo-code|contact|get)\/?["']/i.test(body)) {
    failures.add("Retired order or contact link in article: " + relative);
  }
}

const requiredFiles = [
  ".nojekyll",
  ".well-known/ard.json",
  "CNAME",
  "404.html",
  "favicon.svg",
  "index.html",
  "index.md",
  "launch-checklist/index.html",
  "llms.txt",
  "robots.txt",
  "rss.xml",
  "sitemap.xml",
  "social-card.png",
  "social-card.svg",
  "about/index.html",
  "about/index.md",
  "ai-builders/index.html",
  "ai-builders/index.md",
  "agents.md",
  "articles/index.html",
  "blueprints/nomad-connections/index.html",
  "blueprints/nomad-connections/index.md",
  "build/index.html",
  "build/index.md",
  "changelog/index.html",
  "get-started/index.html",
  "get-started/index.md",
  "doc/index.html",
  "doc/en/code-convention/index.html",
  "doc/en/create-your-module/index.html",
  "doc/en/cron-list/index.html",
  "doc/en/how-to-translate-to-another-language/index.html",
  "doc/en/requirements/index.html",
  "doc/en/nginx-configuration/index.html",
  "privacy/index.html",
  "privacy/index.md",
  "release-notes-19-4-0/index.html",
  "release-notes-20-0-0/index.html",
  "services/index.html",
  "services/index.md",
  "services/ai-prototype-to-production/index.html",
  "services/ai-prototype-to-production/index.md",
  "services/custom-development/index.html",
  "services/migration/index.html",
  "services/migration/index.md",
  "showcase/index.html",
  "showcase/index.md",
  "social-dating-features/index.html",
  "dating-startup-by-step/index.html",
  "tools/operator-review/index.html",
  "tools/dating-site-launch-checklist/index.html",
  "tools/dating-site-launch-checklist/index.md",
  "vibe-coders/index.html",
  "vibe-coders/index.md",
  ...buildMapAreas.flatMap((area) => [
    `build-map/${area.id}/index.html`,
    `build-map/${area.id}.png`,
  ]),
];

const exists = async (file) => {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
};

const walk = async (directory) => {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const item = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(item) : [item];
  }));
  return nested.flat();
};

const pageUrlFor = (file) => {
  const relative = path.relative(dist, file).split(path.sep).join("/");
  if (relative === "index.html") return `${productionOrigin}/`;
  if (relative.endsWith("/index.html")) return `${productionOrigin}/${relative.slice(0, -"index.html".length)}`;
  return `${productionOrigin}/${relative}`;
};

const pathCandidates = (pathname) => {
  const raw = pathname.replace(/^\/+/, "");
  const variants = new Set([raw]);
  try { variants.add(decodeURIComponent(raw)); } catch { /* retain the encoded path */ }
  const candidates = [];
  for (const value of variants) {
    if (!value) candidates.push(path.join(dist, "index.html"));
    else if (value.endsWith("/")) candidates.push(path.join(dist, value, "index.html"));
    else if (path.extname(value)) candidates.push(path.join(dist, value));
    else candidates.push(path.join(dist, value), path.join(dist, `${value}.html`), path.join(dist, value, "index.html"));
  }
  return candidates;
};

for (const relative of requiredFiles) {
  if (!(await exists(path.join(dist, relative)))) failures.add(`Missing required output: ${relative}`);
}

if (await exists(path.join(dist, "CNAME"))) {
  const cname = (await readFile(path.join(dist, "CNAME"), "utf8")).trim();
  if (cname !== "ph7builder.com") failures.add(`CNAME must be ph7builder.com, found: ${cname || "empty"}`);
}

const allFiles = await walk(dist);
for (const file of allFiles) {
  const relative = path.relative(dist, file).split(path.sep).join("/");
  const issue = publicationIssue(relative, { generated: true });
  if (issue) failures.add(`Unexpected file in the Pages upload: ${relative} (${issue})`);
}
const htmlFiles = allFiles.filter((file) => file.endsWith(".html"));
let internalLinks = 0;
let articlePages = 0;
const titles = new Map();
const descriptions = new Map();
const canonicals = new Map();
const previewUrls = new Map();
const previewDigests = new Map();

async function checkPreview(html, relative) {
  const image = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  recordUniqueValue(previewUrls, image, relative, "preview URL");
  if (!image) return;
  if (!image.startsWith(productionOrigin + "/") || !html.includes(`<meta name="twitter:image" content="${image}">`)) {
    failures.add(`Expected matching local social previews: ${relative}`);
    return;
  }
  const candidates = pathCandidates(new URL(image).pathname);
  const file = candidates.find(candidate => allFiles.includes(candidate));
  if (!file) {
    failures.add(`Missing preview for ${relative}: ${image}`);
    return;
  }
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== 1200 || info.height !== 630) failures.add(`Expected a 1200×630 preview: ${relative}`);
  recordUniqueValue(previewDigests, createHash("sha256").update(data).digest("hex"), relative, "preview artwork");
}

const recordUniqueValue = (values, value, relative, label) => {
  if (!value) {
    failures.add(`Missing ${label}: ${relative}`);
    return;
  }
  values.set(value, [...(values.get(value) ?? []), relative]);
};

for (const file of htmlFiles) {
  const html = await readFile(file, "utf8");
  const relative = path.relative(dist, file).split(path.sep).join("/");
  if (hasPrivateHeading(html)) failures.add(`Non-public heading in ${relative}`);
  const isRedirect = /http-equiv=["']refresh["']/i.test(html);
  const isIndexable = !isRedirect && !/<meta\s+[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html);

  if (!/<link\s+[^>]*rel=["']canonical["'][^>]*>/i.test(html)) failures.add(`Missing canonical link: ${relative}`);
  if (!isRedirect && !/<meta\s+[^>]*name=["']description["'][^>]*>/i.test(html)) failures.add(`Missing meta description: ${relative}`);
  if (!isRedirect && !/<meta\s+[^>]*name=["']author["'][^>]*content=["']Pierre-Henry Soria["'][^>]*>/i.test(html)) failures.add(`Missing creator metadata: ${relative}`);
  if (!isRedirect && !/<link\s+[^>]*rel=["']describedby["'][^>]*href=["']https:\/\/ph7builder\.com\/llms\.txt["'][^>]*>/i.test(html)) failures.add(`Missing llms.txt discovery link: ${relative}`);
  if (!isRedirect && !/<link\s+[^>]*rel=["']ard["'][^>]*href=["']https:\/\/ph7builder\.com\/\.well-known\/ard\.json["'][^>]*>/i.test(html)) failures.add(`Missing ARD discovery link: ${relative}`);
  if (!isRedirect && !html.includes("Pierre-Henry Soria")) failures.add(`Missing creator attribution: ${relative}`);
  if (/AGPL-3\.0|gnu\.org\/licenses\/agpl/i.test(html)) failures.add(`Incorrect AGPL licence reference: ${relative}`);
  if (!isRedirect && (!html.includes(correctLicence) || !html.includes("MIT licence"))) failures.add(`Missing MIT licence in markup or structured data: ${relative}`);
  if (/fonts\.googleapis\.com|googletagmanager|google-analytics|client\.crisp\.chat/i.test(html)) failures.add(`Contains an unapproved remote font, tracker or chat widget: ${relative}`);
  if (/<script\s+[^>]*src=["']https?:\/\//i.test(html)) failures.add(`Contains an external script: ${relative}`);
  if (/\/wp-content\/|\/wp-admin\/|socialdaringbuildersoftware\.WordPress/i.test(html)) failures.add(`Contains WordPress runtime or export residue: ${relative}`);
  checkLegacyContent(html, relative);
  if (retiredDestinations.test(html)) failures.add(`Contains a retired commercial or contact destination: ${relative}`);
  if (/^release-notes-\d+-\d+-\d+\/index\.html$/.test(relative)) {
    if (!/<figure\b[^>]*>[\s\S]*?<(?:img|video)\b/.test(html)) failures.add(`${relative} needs release media`);
    for (const target of [site.patreonUrl, site.sponsorUrl, site.koFiUrl, "/changelog/"]) {
      if (!html.includes(`"${target}"`)) failures.add(`${relative} is missing ${target}`);
    }
    if (!html.includes('id="release-history"') || !html.includes('id="notes"')) {
      failures.add(`${relative} is missing a release navigation target`);
    }
  }
  if (html.includes("class=\"article-byline\"")) {
    articlePages += 1;
    checkArticleBody(html, relative);
  }

  if (!isRedirect) {
    await checkPreview(html, relative);
    const title = html.match(/<title>(.*?)<\/title>/s)?.[1];
    const description = html.match(/<meta\s+[^>]*name=["']description["'][^>]*content="([^"]*)"/i)?.[1];
    const canonical = html.match(/<link\s+[^>]*rel=["']canonical["'][^>]*href=["']([^"']*)["']/i)?.[1];
    if (isIndexable) {
      recordUniqueValue(titles, title, relative, "title");
      recordUniqueValue(descriptions, description, relative, "meta description");
      recordUniqueValue(canonicals, canonical, relative, "canonical URL");
    }
    const headings = html.match(/<h1\b/gi) ?? [];
    if (headings.length !== 1) failures.add(`Expected one h1 in ${relative}, found ${headings.length}`);

    const jsonLdBlocks = [...html.matchAll(/<script\s+[^>]*type=["']application\/ld\+json["'][^>]*>(.*?)<\/script>/gis)];
    if (jsonLdBlocks.length === 0) failures.add(`Missing JSON-LD: ${relative}`);
    for (const block of jsonLdBlocks) {
      try {
        JSON.parse(block[1]);
      } catch (error) {
        failures.add(`Invalid JSON-LD in ${relative}: ${error instanceof Error ? error.message : "unknown parse error"}`);
      }
    }
  }

  const markdownFile = relative === "index.html"
    ? path.join(dist, "index.md")
    : relative.endsWith("/index.html")
      ? path.join(dist, relative.slice(0, -"index.html".length), "index.md")
      : undefined;
  if (markdownFile && await exists(markdownFile) && !/<link\s+[^>]*rel=["']alternate["'][^>]*type=["']text\/markdown["'][^>]*>/i.test(html)) {
    failures.add(`Missing Markdown alternate link: ${relative}`);
  }

  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const src = tag.match(/\ssrc=["']([^"']+)["']/i)?.[1];
    if (!/\salt=["'][^"']*["']/i.test(tag)) failures.add("Missing image alt attribute: " + relative);
    if (!src) {
      failures.add("Missing image source: " + relative);
      continue;
    }
    let image;
    try {
      image = new URL(src, pageUrlFor(file));
    } catch {
      failures.add("Invalid image URL in " + relative + ": " + src);
      continue;
    }
    if (image.origin !== productionOrigin) continue;
    const found = pathCandidates(image.pathname).some(candidate => !candidate.endsWith(".html") && allFiles.includes(candidate));
    if (!found) failures.add("Broken image in " + relative + ": " + src);
  }

  const hrefPattern = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  for (const match of html.matchAll(hrefPattern)) {
    const href = match[1] ?? match[2] ?? "";
    if (!href || href === "#") {
      if (href === "#") failures.add(`Empty anchor target: ${relative}`);
      continue;
    }
    if (/^(?:mailto:|tel:|javascript:|data:)/i.test(href) || href.startsWith("#")) continue;
    let destination;
    try {
      destination = new URL(href, pageUrlFor(file));
    } catch {
      failures.add(`Invalid link in ${relative}: ${href}`);
      continue;
    }
    if (destination.origin !== productionOrigin) continue;
    internalLinks += 1;
    const candidates = pathCandidates(destination.pathname);
    const found = await Promise.any(candidates.map(async (candidate) => {
      if (await exists(candidate)) return true;
      throw new Error("missing");
    })).catch(() => false);
    if (!found) failures.add(`Broken internal link in ${relative}: ${destination.pathname}`);
  }
}

for (const [label, values] of [["title", titles], ["meta description", descriptions], ["canonical URL", canonicals], ["preview URL", previewUrls], ["preview artwork", previewDigests]]) {
  for (const [value, pages] of values) {
    if (pages.length > 1) failures.add(`Duplicate ${label} in ${pages.join(", ")}: ${value}`);
  }
}

if (htmlFiles.length < 235) failures.add(`Expected the migrated website to build at least 235 HTML pages, found ${htmlFiles.length}`);
if (articlePages < 220) failures.add(`Expected at least 220 article/release pages, found ${articlePages}`);
if (internalLinks < 500) failures.add(`Expected a connected static site, found only ${internalLinks} internal links`);

const markdownFiles = allFiles.filter((file) => file.endsWith(".md"));
if (markdownFiles.length < 230) failures.add(`Expected Markdown alternatives for the article archive and key pages, found ${markdownFiles.length}`);
for (const file of markdownFiles) {
  const markdown = await readFile(file, "utf8");
  const relative = path.relative(dist, file).split(path.sep).join("/");
  if (hasPrivateHeading(markdown)) failures.add(`Non-public heading in ${relative}`);
  if (relative !== "agents.md" && !allFiles.includes(file.replace(/\.md$/, ".html"))) {
    failures.add(`Markdown without a public HTML page: ${relative}`);
  }
  checkLegacyContent(markdown, relative);
  if (!markdown.startsWith("# ")) failures.add(`Markdown alternative does not start with a title: ${relative}`);
  if (!markdown.includes("Canonical page:")) failures.add(`Markdown alternative does not identify its canonical page: ${relative}`);
}

for (const file of allFiles.filter(file => /\.(?:xml|json|txt)$/i.test(file))) {
  checkLegacyContent(await readFile(file, "utf8"), path.relative(dist, file));
}

if (await exists(path.join(dist, "robots.txt"))) {
  const robots = await readFile(path.join(dist, "robots.txt"), "utf8");
  if (!robots.includes("Sitemap: https://ph7builder.com/sitemap.xml")) failures.add("robots.txt does not advertise the production sitemap");
  if (!robots.includes("Agentmap: https://ph7builder.com/.well-known/ard.json")) failures.add("robots.txt does not advertise the ARD manifest");
  for (const crawler of ["Googlebot", "Bingbot", "OAI-SearchBot", "PerplexityBot"]) {
    const group = new RegExp(`User-agent: ${crawler}\\nAllow: /`, "i");
    if (!group.test(robots)) failures.add(`robots.txt does not explicitly allow ${crawler}`);
  }
}

if (await exists(path.join(dist, "sitemap.xml"))) {
  const sitemap = await readFile(path.join(dist, "sitemap.xml"), "utf8");
  for (const route of ["/", "/build/", "/ai-builders/", "/doc/", "/marketplace/", "/marketplace/community-events-mini/", "/services/", "/services/ai-prototype-to-production/", "/services/migration/", "/changelog/", "/social-dating-features/", "/dating-startup-by-step/", "/tools/dating-site-launch-checklist/", "/tools/operator-review/"]) {
    if (!sitemap.includes(`<loc>${productionOrigin}${route}</loc>`)) failures.add(`Sitemap is missing: ${route}`);
  }
  const urls = (sitemap.match(/<url>/g) ?? []).length;
  if (urls < 230) failures.add(`Sitemap contains too few public URLs: ${urls}`);
  for (const value of sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value[1]) || Number.isNaN(Date.parse(`${value[1]}T00:00:00Z`))) {
      failures.add(`Sitemap contains an invalid lastmod date: ${value[1]}`);
    }
  }
}

// Owners must be able to reach the free renewal review from either entry point.
const reviewPage = await readFile(path.join(dist, "tools/operator-review/index.html"), "utf8");
const accessPage = await readFile(path.join(dist, "marketplace/membership-reconciliation/index.html"), "utf8");
if (!accessPage.includes('href="/tools/operator-review/#access"') || !reviewPage.includes('id="access"') || !reviewPage.includes('value="access"') || !reviewPage.includes('id="payment-cases"')) {
  failures.add("Membership Reconciliation needs a working link to the free access check");
}
if (!reviewPage.includes('id="renewal"') || !reviewPage.includes('value="renewal"')) {
  failures.add("The renewal link needs a visible destination and a renewal option");
}
for (const file of ["index.html", "marketplace/index.html"]) {
  const page = await readFile(path.join(dist, file), "utf8");
  if (!page.includes('href="/tools/operator-review/#renewal"')) failures.add(file + " lost the free renewal check");
}

const recoveryPath = "marketplace/recover/index.html";
if (await exists(path.join(dist, recoveryPath))) {
  try {
    checkRecoveryPage(await readFile(path.join(dist, recoveryPath), "utf8"));
  } catch (error) {
    failures.add(`/marketplace/recover/ ${error.message}`);
  }
} else {
  failures.add("Missing Marketplace recovery page: /marketplace/recover/");
}

const showcase = await readFile(path.join(dist, "showcase/index.html"), "utf8");
if (/#(?:settings|move|delete)\b|href="\/(?:packages|get|startup-kit-social-business)\/?"/i.test(showcase)) {
  failures.add("Retired showcase controls or promotions in showcase/index.html");
}
const cover = showcase.match(/<img[^>]*src="(\/images\/showcase\/[^"]+)"/)?.[1];
if (!cover || !(await exists(path.join(dist, cover)))) {
  failures.add("Missing showcase cover");
}
const polls = productManifests.find(product => product.id === "community-polls");
const showPoll = polls?.verification.status === "verified" && polls.purchasable;
if (showcase.includes("data-poll-preview") !== Boolean(showPoll) ||
    showcase.includes('href="/marketplace/community-polls/"') !== Boolean(showPoll)) {
  failures.add("The showcase vote and its module link must follow the verified catalogue.");
}

const marketplaceIndex = path.join(dist, "marketplace/index.html");
const marketplaceMarkdown = path.join(dist, "marketplace/index.md");
if (await exists(marketplaceIndex) && await exists(marketplaceMarkdown)) {
  const catalogue = await readFile(marketplaceIndex, "utf8");
  const guide = await readFile(marketplaceMarkdown, "utf8");
  const options = catalogue.match(/<section class="owner-options"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? "";
  for (const destination of ["/tools/operator-review/#brand", "#check-compatibility", "/services/#monthly-support", site.sponsorUrl]) {
    if (!options.includes(`href="${destination}"`)) {
      failures.add(`Missing Marketplace owner option for ${destination}`);
    }
  }
  for (const destination of ["/marketplace/recover/", "/marketplace/support/"]) {
    if (!catalogue.split('<section class="owner-options"', 1)[0].includes(`href="${destination}"`)) {
      failures.add(`Buyer help must come before paid plans: ${destination}`);
    }
  }
  const catalogueProducts = productManifests.filter((item) => item.verification.status !== "retired");
  const defaults = [...catalogue.matchAll(/<option value="([^"]+)" selected\b/g)].map(option => option[1]);
  if (defaults[0] !== site.latestRelease || defaults[1] !== phpVersions[0] ||
      !catalogue.includes("data-summary") || !catalogue.includes("data-compatibility-outcome")) {
    failures.add("Marketplace must show the latest release and its supported PHP default with an immediate result.");
  }
  const cards = catalogue.match(/<article\b[^>]*class="marketplace-card"[^>]*>.*?<\/article>/gs) ?? [];
  if ((catalogue.match(/<div class="marketplace-grid"/g) ?? []).length !== 1
    || cards.length !== catalogueProducts.length) {
    failures.add("Marketplace catalogue must render every module once in a single grid.");
  }
  const hasUpdateCheck = (html, startMarker, endMarker) => {
    const start = html.indexOf(startMarker);
    const end = html.indexOf(endMarker, start);
    return start >= 0 && end > start && html.slice(start, end).includes('href="/marketplace/support/#existing-module"');
  };
  const receiptHasUpdateCheck = (html) => hasUpdateCheck(html, "data-package-filename", "data-package-setup");
  const support = await readFile(path.join(dist, "marketplace/support/index.html"), "utf8");
  const recovery = await readFile(path.join(dist, "marketplace/recover/index.html"), "utf8");
  if (!support.includes('id="existing-module"') || !receiptHasUpdateCheck(recovery)) {
    failures.add("Recovered purchases need an update check before the first installation command.");
  }

  for (const product of catalogueProducts) {
    const route = `/marketplace/${product.id}/`;
    const productPage = path.join(dist, route.slice(1), "index.html");
    const card = cards.find(item => item.includes(`href="${route}"`));
    if (!card?.includes(`id="version-result-${product.id}"`) || !catalogue.includes(`data-module-id="${product.id}"`)) {
      failures.add(`Missing version feedback on the catalogue card for ${product.id}`);
    }
    if (!catalogue.includes(route) || !guide.includes(product.name) || !guide.includes(route)) {
      failures.add(`Marketplace catalogue or agent guide omits ${product.id}`);
    }
    if (await exists(productPage)) {
      const html = await readFile(productPage, "utf8");
      const eligible = product.verification.status === "verified" && product.purchasable;
      try {
        checkModulePage(product, html, sandboxAllowed);
      } catch (error) {
        failures.add(`${route} ${error.message}`);
      }
      if (eligible) {
        if (!html.includes('href="/marketplace/recover/"') || !html.includes('href="/marketplace/support/"')) {
          failures.add(`Missing buyer help for ${product.id}`);
        }
        if (!html.includes('id="check-compatibility"') || !html.includes('data-compatibility-outcome')
          || !html.includes('data-version-reminder hidden') || !html.includes('href="#check-compatibility"')) {
          failures.add(`Missing version check or reminder for ${product.id}`);
        }
        const priceCard = card ?? "";
        const { minimum, suggested } = product.pricing;
        const amounts = priceCard.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
        const presets = html.match(/<fieldset\b[^>]*aria-describedby="contribution-feedback"[^>]*>([\s\S]*?)<\/fieldset>/)?.[1] ?? "";
        if (!amounts.includes(`${formatUsd(minimum)} USD minimum`)
          || (suggested > minimum && !amounts.includes(`${formatUsd(suggested)} USD suggested`))
          || !html.includes(`${formatUsd(suggested)} USD suggested`)
          || [minimum, ...product.pricing.options].some(amount => !presets.includes(`>${formatUsd(amount)} USD</strong>`))
          || !html.includes(`name="contribution" value="${suggested}" checked`)
          || !html.includes(`data-minimum="${minimum}"`)) {
          failures.add(`Marketplace price disclosure differs from the checkout for ${product.id}`);
        }
      }
      const previewAttribute = product.id === "community-events-mini" ? "data-event-preview"
        : product.id === "community-polls" ? "data-poll-preview"
          : ["member-activation", "membership-reconciliation", "moderation-casework", "release-rehearsal"].includes(product.id) ? "data-workflow-preview" : null;
      if (eligible && previewAttribute) {
        const target = previewAttribute.slice("data-".length);
        if (!html.includes(previewAttribute) || !html.includes(`id="${target}"`)
          || !card?.includes(`href="${route}#${target}"`)) {
          failures.add(`Missing interactive example or direct demo link for ${product.id}`);
        }
        if (!catalogue.includes(`href="#module-${product.id}"`) || !card?.includes(`id="module-${product.id}"`)) {
          failures.add(`Missing task shortcut or matching module title for ${product.id}`);
        }
      }
      if (!hasUpdateCheck(html, 'id="installation-title"', "<ol") || (eligible && !receiptHasUpdateCheck(html))) {
        failures.add(`Marketplace must distinguish updates from a first install on the product page and receipt: ${product.id}`);
      }
      if (!html.includes(`${product.installation.target}config/config.ini`) || !html.includes('id="installation-title"')) {
        failures.add(`Marketplace installation guide is missing the expected module folder: ${product.id}`);
      }
    } else {
      failures.add(`Missing Marketplace module page: ${route}`);
    }
  }
}

const siteSource = await readFile(new URL("../src/data/site.ts", import.meta.url), "utf8");
const currentRelease = siteSource.match(/latestRelease:\s*"([^"]+)"/)?.[1];
const currentReleaseDate = siteSource.match(/latestReleaseDate:\s*"([^"]+)"/)?.[1];
if (!currentRelease || !currentReleaseDate) failures.add("Missing release metadata in site.ts");

// An older module can remain useful on supported sites while the core moves on.
if (currentRelease) {
  for (const gap of supportGaps(productManifests, currentRelease)) {
    console.warn(`::warning::${gap} Retest the exact archive before changing its published range.`);
  }
}

if (currentRelease && await exists(path.join(dist, "doc/index.html"))) {
  const documentation = await readFile(path.join(dist, "doc/index.html"), "utf8");
  const releaseDocs = `https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/v${currentRelease}/docs`;
  if (!/<h1(?:\s[^>]*)?>pH7Builder documentation<\/h1>/.test(documentation) || documentation.includes('http-equiv="refresh"')) {
    failures.add("The documentation hub must render as a public page");
  }
  for (const guide of ["QUICK_START.md", "UPGRADING.md", "DATA_MIGRATION.md", "LAUNCH_CHECKLIST.md", "PAYMENT_INTEGRATIONS.md"]) {
    if (!documentation.includes(`href="${releaseDocs}/${guide}"`)) {
      failures.add(`Documentation hub must link to the release version of ${guide}`);
    }
  }
  const releaseSource = releaseDocs.slice(0, -"/docs".length);
  for (const guide of ["AGENTS.md#coding-conventions", "CONTRIBUTING.md", ".agents/skills/ph7builder-module-development/SKILL.md"]) {
    if (!documentation.includes(`href="${releaseSource}/${guide}"`)) {
      failures.add(`Documentation hub must expose ${guide}`);
    }
  }
}

if (currentRelease) {
  const archive = `https://github.com/pH7Software/pH7-Social-Dating-CMS/releases/download/v${currentRelease}/pH7Builder-v${currentRelease}.zip`;
  for (const file of ["get-started/index.html", "get-started/index.md"]) {
    const page = path.join(dist, file);
    if (!(await exists(page))) continue;
    const guide = await readFile(page, "utf8");
    for (const step of [
      `Can I run pH7Builder ${currentRelease} on this plan?`,
      `/blob/v${currentRelease}/docs/QUICK_START.md#1-confirm-the-requirements`,
      "php _install/create-install-token.php",
      "PH7_MAILER_DSN",
      "four cron jobs",
      "MySQL 8.4 LTS",
    ]) {
      if (!guide.includes(step)) failures.add(`${file} is missing the hosting check for ${step}`);
    }
    if (file.endsWith(".html") && !guide.includes(`data-copy-value="Can I run pH7Builder ${currentRelease} on this plan?`)) {
      failures.add("The hosting questions need a copy button for the current release");
    }
    const tokenCommand = "php _install/create-install-token.php";
    const startStep = file.endsWith(".html") ? `data-copy-value="${tokenCommand}"` : `\n${tokenCommand}\n`;
    const start = guide.indexOf(startStep);
    const finish = guide.indexOf("Remove the installer", start);
    if (start < 0 || finish < 0 || !guide.includes("/tools/operator-review/#setup", finish)) {
      failures.add(`${file} needs a fresh installation command, installer removal and a link to setup help`);
    }
    for (const asset of [archive, `${archive}.sha256`]) {
      const link = file.endsWith(".html") ? `href="${asset}"` : `](${asset})`;
      if (!guide.includes(link)) failures.add(`${file} is missing the official release link for ${asset}`);
    }
  }

  const installCommand = `ph7software/ph7builder:${currentRelease} my-dating-app --no-dev --prefer-dist`;
  for (const route of ["get-started", "ai-builders"]) {
    const pagePath = path.join(dist, route, "index.html");
    if (await exists(pagePath)) {
      const html = await readFile(pagePath, "utf8");
      if (!html.includes(installCommand)) failures.add(`${route} does not provide the published release install command with production flags`);
    }
  }
}

if (await exists(path.join(dist, "llms.txt"))) {
  const llms = await readFile(path.join(dist, "llms.txt"), "utf8");
  if (!llms.startsWith("# pH7Builder\n\n> pH7Builder is")) failures.add("llms.txt does not begin with the canonical identity and summary");
  if (currentRelease && currentReleaseDate && (!llms.includes(`latest published release is ${currentRelease}`) || !llms.includes(`released on ${currentReleaseDate}`))) failures.add("llms.txt does not match the release metadata in site.ts");
  if (!llms.includes("/get-started/index.md")) failures.add("llms.txt does not link to the Markdown installation guide");
  if (!llms.includes("/AGENTS.md") || !llms.includes("/SKILL.md")) failures.add("llms.txt does not expose the public agent instructions");
  if (!llms.includes("/.well-known/ard.json")) failures.add("llms.txt does not expose the ARD manifest");

  const internalUrls = [...llms.matchAll(/\]\((https:\/\/ph7builder\.com\/[^)]+)\)/g)].map((match) => match[1]);
  for (const url of internalUrls) {
    const destination = new URL(url);
    const candidates = pathCandidates(destination.pathname);
    const found = await Promise.any(candidates.map(async (candidate) => {
      if (await exists(candidate)) return true;
      throw new Error("missing");
    })).catch(() => false);
    if (!found) failures.add(`Broken internal resource in llms.txt: ${destination.pathname}`);
  }
}

if (await exists(path.join(dist, ".well-known/ard.json"))) {
  const manifestPath = path.join(dist, ".well-known/ard.json");
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    failures.add("ARD manifest is not valid JSON");
  }
  if (manifest) {
    if (!Array.isArray(manifest.entries) || manifest.entries.length !== 3) {
      failures.add("ARD manifest must catalogue the three official pH7Builder skills");
    } else {
      const identifiers = new Set();
      const [html, markdown, index, guide] = await Promise.all(
        ["ai-builders/index.html", "ai-builders/index.md", "llms.txt", "agents.md"].map((file) => readFile(path.join(dist, file), "utf8"))
      );
      if (guide !== markdown || !index.includes("(https://ph7builder.com/agents.md)") || !html.includes('href="/agents.md"')) {
        failures.add("The downloadable task guide must match the AI builder Markdown and be discoverable in HTML and llms.txt");
      }
      const prompts = guide.split("\n").filter((line) => line.startsWith("> Use pH7Builder "));
      for (const entry of manifest.entries) {
        if (entry["@context"] !== "https://agenticresourcediscovery.org/context/v1") failures.add(`ARD entry has an invalid context: ${entry.displayName ?? "unnamed"}`);
        if (typeof entry.identifier !== "string" || !entry.identifier.startsWith("urn:air:ph7builder.com:skills:")) failures.add(`ARD entry has an invalid publisher identifier: ${entry.displayName ?? "unnamed"}`);
        if (identifiers.has(entry.identifier)) failures.add(`ARD entry identifier is duplicated: ${entry.identifier}`);
        identifiers.add(entry.identifier);
        if (typeof entry.displayName !== "string" || entry.displayName.length === 0) failures.add("ARD entry is missing a display name");
        if (entry.type !== "application/agent-skills+md") failures.add(`ARD entry has an invalid media type: ${entry.displayName ?? "unnamed"}`);
        if ((typeof entry.url === "string") === (typeof entry.data === "string")) failures.add(`ARD entry must provide exactly one of url or data: ${entry.displayName ?? "unnamed"}`);
        if (typeof entry.url !== "string" || !entry.url.startsWith("https://")) failures.add(`ARD entry must use an HTTPS skill URL: ${entry.displayName ?? "unnamed"}`);
        if (!html.includes(`href="${entry.url}"`) || !markdown.includes(`](${entry.url})`) || !index.includes(`](${entry.url})`)) {
          failures.add(`Missing agent skill link in HTML, Markdown or llms.txt for ${entry.displayName}`);
        }
        const prompt = prompts.find((line) => line.includes(entry.url))?.slice(2);
        if (!prompt?.includes(`pH7Builder ${currentRelease} `) || !html.includes(`data-copy-value="${prompt}"`)) {
          failures.add(`Missing current, copyable prompt for ${entry.displayName}`);
        }
        if (!Array.isArray(entry.representativeQueries) || entry.representativeQueries.length < 2 || entry.representativeQueries.length > 5) failures.add(`ARD entry needs two to five representative queries: ${entry.displayName ?? "unnamed"}`);
      }
    }
  }
}

if (await exists(path.join(dist, "index.html"))) {
  const homepage = await readFile(path.join(dist, "index.html"), "utf8");
  if (!homepage.includes("Build it yourself") || !homepage.includes("Work with the creator")) failures.add("Homepage does not expose the independent and professional paths");
  if (!homepage.includes("pH7Builder, formerly pH7CMS") || !homepage.includes("PHP " + phpRange) || !homepage.includes("MySQL (8.4 LTS recommended)")) failures.add("Homepage does not expose the current product identity and requirements");
  if (!homepage.includes("data-map-card") || !homepage.includes(`/blob/v${currentRelease}/_protected/app/system/`)) failures.add("Homepage build map is missing its visual card or version-pinned source links");
  for (const area of buildMapAreas) {
    const guideLinks = homepage.match(new RegExp(`<a [^>]*href="/build-map/${area.id}/"[^>]*>`, "g")) ?? [];
    if (!guideLinks.some((link) => link.includes("data-share-area")) || !guideLinks.some((link) => !link.includes("data-share-area"))) {
      failures.add(`${area.label} needs a direct guide link and a share action on the homepage`);
    }
  }
  if (!homepage.includes('"SoftwareApplication"') || !homepage.includes('"SoftwareSourceCode"') || !homepage.includes('"Organization"')) failures.add("Homepage structured data does not identify the software and publisher entities");
  if (!homepage.includes('"alternateName":"pH7CMS"') || !currentRelease || !homepage.includes(`"softwareVersion":"${currentRelease}"`)) failures.add("Homepage structured data does not identify the former name and published version");
}

for (const area of buildMapAreas) {
  const buildMapPagePath = path.join(dist, "build-map", area.id, "index.html");
  const buildMapImagePath = path.join(dist, "build-map", `${area.id}.png`);
  if (!(await exists(buildMapPagePath))) continue;
  const buildMapPage = await readFile(buildMapPagePath, "utf8");
  const expectedCanonical = `${productionOrigin}/build-map/${area.id}/`;
  const expectedImage = `${productionOrigin}/build-map/${area.id}.png`;
  if (!buildMapPage.includes(`<link rel="canonical" href="${expectedCanonical}">`)) failures.add(`${area.label} build-map page has the wrong canonical URL`);
  if (!buildMapPage.includes(`<meta property="og:image" content="${expectedImage}">`)) failures.add(`${area.label} build-map page has the wrong social image`);
  if (!area.sourcePaths.every((sourcePath) => buildMapPage.includes(sourcePath))) failures.add(`${area.label} build-map page is missing a source boundary`);
  if (!buildMapPage.includes(`/#build-map-tab-${area.id}`)) failures.add(`${area.label} build-map page does not return to its interactive panel`);
  if (await exists(buildMapImagePath)) {
    const image = await sharp(buildMapImagePath).metadata();
    if (image.width !== 1200 || image.height !== 630 || image.format !== "png") failures.add(`${area.label} build-map social image must be a 1200 x 630 PNG`);
  }
}

if (await exists(path.join(dist, "build/index.html"))) {
  const buildPage = await readFile(path.join(dist, "build/index.html"), "utf8");
  if (!buildPage.includes('href="/services/#monthly-support"')) {
    failures.add("The blueprint service options must link to monthly help");
  }
  if (!buildPage.includes("No account. No AI API. No idea stored or transmitted.")) failures.add("Build page is missing its local-only privacy disclosure");
  if (!buildPage.includes("A customised production business takes further engineering")) failures.add("Build page is missing the production-readiness boundary");
  if (!buildPage.includes("data-share-card-canvas") || !buildPage.includes("Only the public product name and audience above can appear")) failures.add("Build page is missing the privacy-conscious share card");
}

if (await exists(path.join(dist, "services/index.html"))) {
  const servicesPage = await readFile(path.join(dist, "services/index.html"), "utf8");
  const plans = servicesPage.match(/<section id="monthly-support"[^>]*>(.*?)<\/section>/s)?.[1] ?? "";
  const servicesGuide = await readFile(path.join(dist, "services/index.md"), "utf8");
  const catalogue = await readFile(path.join(dist, "marketplace/index.html"), "utf8");
  const ownerPlans = catalogue.match(/<div id="maintainer"[^>]*>(.*?)<\/section>/s)?.[1] ?? "";
  for (const { name, price } of Object.values(monthlyHelp)) {
    if (![ownerPlans, plans, servicesGuide].every(content => content.includes(name) && content.includes(price + " USD/month"))) {
      failures.add("Monthly tier missing from the marketplace, services comparison or Markdown: " + name);
    }
  }
  if (!plans.includes(`href="${site.sponsorUrl}"`) || !servicesGuide.includes(site.sponsorUrl)) {
    failures.add("Monthly plans must link to the project’s GitHub Sponsors page");
  }
  const includedHelp = await readFile(path.join(dist, "marketplace/support/index.html"), "utf8");
  if (!servicesPage.includes('href="/marketplace/support/#contact-support"') || !includedHelp.includes('id="contact-support"')) {
    failures.add("Module buyers need a direct path to included support");
  }
  for (const price of ["Free", "From $3,000 USD", "From $15,000 USD", "Custom pricing"]) {
    if (!servicesPage.includes(price)) failures.add(`Services page is missing the proposed price: ${price}`);
  }
}

if (failures.size > 0) {
  console.error("Production build verification failed:");
  for (const failure of [...failures].sort()) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`Production build verified (${htmlFiles.length} HTML pages, ${articlePages} article/release pages, ${internalLinks} internal links).`);
