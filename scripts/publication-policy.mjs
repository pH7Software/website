// The repository and the Pages upload are separate publication surfaces.
const publicDocs = new Set([
  "AGENTS.md",
  "README.md",
  "docs/BRAND.md",
  "docs/LEGACY_URL_MIGRATION.md",
  "docs/MARKETPLACE.md",
  "marketplace-worker/README.md",
]);

const article = /^src\/content\/articles\/(?:\d{4}-[a-z0-9-]+|release-notes-[\d-]+)\.md$/;
const privateDirectory = /(?:^|\/)\.?(?:private|internal|confidential|staff-only|marketing-ledger)(?:\/|$)/i;
const workingLabels = [
  /\b(?:sales|support|outreach|marketing|customer|client|lead|business|product|pricing) (?:scripts?|playbooks?|workflows?|strategy|pipeline|procedures?|runbooks?|follow up|notes?|process)\b/i,
  /\b(?:reply|response|email|outreach|answer) templates?\b/i,
  /\b(?:internal|confidential|private) (?:use|only|notes?|templates?|process|operations|drafts?|workflows?|handbook|runbook)\b/i,
  /\b(?:strictly confidential|do not (?:publish|distribute|forward))\b/i,
];

const isWorkingLabel = (value) => {
  const words = value.replace(/[\/._ -]+/g, " ");
  return workingLabels.some((pattern) => pattern.test(words));
};

const restrictedExtension = /\.(?:md(?:own|x)?|markdown|rst|txt|rtf|docx?|odt|pdf|xlsx?|ods|pptx?|pages|numbers|keynote|zip|tar|tar\.gz|tgz|7z|rar|bak|patch|diff|map|eml|msg|mbox)$/i;

export function publicationIssue(file, { generated = false } = {}) {
  if (privateDirectory.test(file) || isWorkingLabel(file)) return "non-public working file";
  if (!restrictedExtension.test(file)) return;
  if (generated) {
    // Astro emits these readers' editions alongside their corresponding HTML pages.
    if (/^(?:agents|(?:[^/]+\/)*index)\.md$/.test(file) || file === "robots.txt" || file === "llms.txt") return;
  } else if (publicDocs.has(file) || article.test(file) || file === "public/robots.txt") {
    return;
  }
  return "unreviewed document or archive";
}

// Check headings and front matter without printing the matched text in CI.
export function hasPrivateHeading(text) {
  if (/^[ \t]*(?:strictly confidential|(?:for )?internal use only|do not (?:publish|distribute|forward))\b/im.test(text)) return true;
  const headings = /(?:^[ \t]*(?:#{1,6}[ \t]+|title:[ \t]*|\/{2}[ \t]+)|<h[1-6]\b[^>]*>)([^\r\n<]{1,128})/gim;
  for (const [, heading] of text.matchAll(headings)) {
    if (isWorkingLabel(heading)) return true;
  }
  return false;
}
