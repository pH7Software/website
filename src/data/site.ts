// Supported PHP series, newest first. Updated from the stable tag by sync-latest-release.
export const phpVersions = ["8.5", "8.4", "8.3"] as const;
export const phpRange = phpVersions.at(-1) === phpVersions[0] ? phpVersions[0] : `${phpVersions.at(-1)}–${phpVersions[0]}`;

export const site = {
  name: "pH7Builder",
  formerName: "pH7CMS",
  origin: "https://ph7builder.com",
  description:
    "Open-source, self-hosted PHP software for building white-label dating websites, matchmaking platforms, social networks and online communities.",
  githubUrl: "https://github.com/pH7Software/pH7-Social-Dating-CMS",
  githubOrganizationUrl: "https://github.com/pH7Software",
  documentationUrl: "https://ph7builder.com/doc/",
  docsUrl: "https://github.com/pH7Software/pH7-Social-Dating-CMS/tree/20.x/docs",
  licence: {
    name: "MIT",
    url: "https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/20.x/LICENSE.md",
  },
  author: {
    name: "Pierre-Henry Soria",
    firstName: "Pierre-Henry",
    url: "https://github.com/pH-7",
    linkedinUrl: "https://www.linkedin.com/in/ph7enry/",
  },
  sponsorUrl: "https://github.com/sponsors/pH-7",
  patreonUrl: "https://www.patreon.com/c/ph7cms",
  koFiUrl: "https://ko-fi.com/phenry",
  contactEmail: "hello@ph7builder.com",
  latestRelease: "20.3.0",
  latestReleaseDate: "28 December 2026",
  latestReleaseUrl: "https://github.com/pH7Software/pH7-Social-Dating-CMS/releases/tag/v20.3.0",
  latestReleaseRequirements: `PHP ${phpRange}, MySQL (8.4 LTS recommended for new sites), HTTPS, URL rewriting, and Apache or nginx`,
} as const;

export const releaseSourceUrl = `${site.githubUrl}/blob/v${site.latestRelease}`;
export const releaseZipUrl = `${site.githubUrl}/releases/download/v${site.latestRelease}/pH7Builder-v${site.latestRelease}.zip`;
export const installCommand = `composer create-project ph7software/ph7builder:${site.latestRelease} my-dating-app --no-dev --prefer-dist`;
export const productionGuide = `${releaseSourceUrl}/docs/QUICK_START.md`;
export const hostingGuide = `${productionGuide}#1-confirm-the-requirements`;
export const tokenCommand = "php _install/create-install-token.php";
export const hostingRequest = `Can I run pH7Builder ${site.latestRelease} on this plan?`;
export const hostingQuestions = [
  `Can I use PHP ${phpRange} on the web and command line, with all the extensions in the linked guide?`,
  "Can I create a MySQL 8.4 LTS database with utf8mb4 support?",
  "Does the plan support HTTPS and URL rewriting on Apache or nginx?",
  `Can I run ${tokenCommand} in a private terminal from the site folder?`,
  "Can I send activation emails using the local mail service or set PH7_MAILER_DSN for web requests?",
  "Can I schedule four cron jobs that call HTTPS URLs?",
];
export const trialCommand = `git clone --depth 1 ${site.githubUrl}.git ph7-trial &&
cd ph7-trial &&
docker compose up --build --wait &&
docker compose exec php php _install/create-install-token.php`;

export const primaryNavigation = [
  { label: "Build", href: "/build/" },
  { label: "AI builders", href: "/ai-builders/" },
  { label: "Marketplace", href: "/marketplace/" },
  { label: "Services", href: "/services/" },
  { label: "Get started", href: "/get-started/" },
  { label: "Changelog", href: "/changelog/" },
] as const;

export const agentMarkdown = { href: "/ai-builders/index.md", download: "ph7builder-agent-guide.md" };

export const footerNavigation = [
  {
    title: "Build",
    links: [
      { label: "Create a blueprint", href: "/build/" },
      { label: "For vibe coders", href: "/vibe-coders/" },
      { label: "Nomad Connections", href: "/blueprints/nomad-connections/" },
      { label: "Community showcase", href: "/showcase/" },
      { label: "Official marketplace", href: "/marketplace/" },
      { label: "Services and pricing", href: "/services/" },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "Launch checklist", href: "/tools/dating-site-launch-checklist/" },
      { label: "Articles", href: "/articles/" },
      { label: "Changelog", href: "/changelog/" },
      { label: "Marketplace support", href: "/marketplace/support/" },
      { label: "Documentation", href: "/doc/" },
    ],
  },
  {
    title: "For AI agents",
    links: [
      { label: "AI builder guide", href: "/ai-builders/" },
      { label: "Agent skills", href: "/ai-builders/#skills" },
      { label: "Download guide (.md)", ...agentMarkdown },
      { label: "llms.txt", href: "/llms.txt" },
      { label: "Skills manifest (JSON)", href: "/.well-known/ard.json" },
    ],
  },
  {
    title: "pH7Builder",
    links: [
      { label: "Get pH7Builder", href: "/get-started/" },
      { label: "About", href: "/about/" },
      { label: "Brand kit", href: "/brand/" },
      { label: "GitHub", href: site.githubUrl, external: true },
      { label: "Privacy", href: "/privacy/" },
    ],
  },
] as const;

export const siteCosts = {
  title: "What does it cost to run a site?",
  core: "You can run a community and sell memberships with the free core. pH7Builder charges no per-member fee and takes no cut of your sales.",
  services: "Budget for your domain, hosting, email and backups. Your payment provider may charge processing fees. Marketplace modules are optional.",
} as const;
