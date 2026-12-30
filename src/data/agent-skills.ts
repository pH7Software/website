import manifest from "../../public/.well-known/ard.json";
import { site } from "./site";

export const agentGuide = "https://raw.githubusercontent.com/pH7Software/pH7-Social-Dating-CMS/20.x/AGENTS.md";
export const skills = manifest.entries;
export const skillLinks = skills.map(({ displayName, url, description }) =>
  `- [${displayName}](${url}) — ${description}`
).join("\n");
export const starterPrompt = `Read ${site.origin}/llms.txt and check the instructions in my local pH7Builder project. Ask what I want to build, then choose the relevant official skill. Check it against my version and propose the smallest change and a way to test it. Wait for my approval before making changes.`;
