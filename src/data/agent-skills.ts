import manifest from "../../public/.well-known/ard.json";
import { installCommand, site } from "./site";

export const agentGuide = "https://raw.githubusercontent.com/pH7Software/pH7-Social-Dating-CMS/20.x/AGENTS.md";
const tasks = {
  installation: {
    title: "Build a dating site",
    label: "Copy dating site prompt",
    brief: `Ask who the site is for and how two people should meet. Plan a local dating site using ${installCommand}. Check ${site.latestReleaseRequirements} and wait for my approval before installing. Use fictional members and a local mail sink. Test registration, profile visibility and a first message between two consenting test accounts. Keep payments and external email off.`,
  },
  "module-development": {
    title: "Customise a module",
    label: "Copy module prompt",
    brief: "Ask which module and which member action I want to change. Trace its routes, controller and views. Prefer an extension point and show me the smallest diff first. After approval, work on a local branch with synthetic data. Lint changed PHP files, run the relevant PHPUnit tests and check guest, authorised and denied access.",
  },
  "upgrade-preflight": {
    title: "Prepare a safe upgrade",
    label: "Copy upgrade prompt",
    brief: `Work read-only. Compare my installed version, custom modules and schema with the upgrade instructions for ${site.latestRelease}. Check for a supported upgrade path and an independently tested restore of the database, configuration and uploads. Give me blockers, a staging rehearsal for sign-in, messaging and permissions, and rollback steps. Stop before running any migration or changing production.`,
  },
};

export const skills = manifest.entries.map((entry) => {
  const id = entry.identifier.split(":").pop();
  if (!id || !Object.hasOwn(tasks, id)) throw new Error(`Missing task for ${entry.identifier}`);
  const task = tasks[id as keyof typeof tasks];
  const prompt = `Use pH7Builder ${site.latestRelease} as the reference. Read ${entry.url} and the local AGENTS.md if available. Check the actual version and flag any mismatch before proceeding. ${task.brief} Report each check as passed, failed or untested with evidence. Keep secrets and private member data out of the conversation.`;
  return { ...entry, ...task, prompt };
});
export const skillLinks = skills.map(({ displayName, url, description }) =>
  `- [${displayName}](${url}) — ${description}`
).join("\n");
export const starterPrompt = `Read ${site.origin}/llms.txt and check the instructions in my local pH7Builder project. Ask what I want to build, then choose the relevant official skill. Check it against my version and propose the smallest change and a way to test it. Wait for my approval before making changes.`;
