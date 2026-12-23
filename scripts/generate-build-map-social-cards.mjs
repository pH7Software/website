import { mkdir } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

import { buildMapAreas, buildMapToneColours } from "../src/data/build-map.ts";

const outputDirectory = path.resolve("public/build-map");

const escapeXml = (value) => value
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&apos;");

const fitText = (value, maximumLength) => value.length <= maximumLength
  ? value
  : `${value.slice(0, Math.max(1, maximumLength - 1)).trimEnd()}…`;

const wrapText = (value, maximumLength, maximumLines = 2) => {
  const lines = [];
  let line = "";
  for (const word of value.split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length <= maximumLength) line = candidate;
    else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maximumLines) return lines;
  return [
    ...lines.slice(0, maximumLines - 1),
    fitText(lines.slice(maximumLines - 1).join(" "), maximumLength),
  ];
};

const textLines = (lines, x, y, lineHeight) => lines
  .map((line, index) => `<tspan x="${x}" y="${y + (index * lineHeight)}">${escapeXml(line)}</tspan>`)
  .join("");

const cardSvg = (area) => {
  const accent = buildMapToneColours[area.tone];
  const titleLines = wrapText(area.title, 31);
  const titleStart = titleLines.length === 1 ? 244 : 218;
  const controlY = titleLines.length === 1 ? 342 : 360;
  const firstSource = fitText(area.sourcePaths[0], 78);
  const secondSource = fitText(area.sourcePaths[1], 78);

  return `
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#111628"/>
  <g opacity="0.08" stroke="#ffffff">
    <path d="M0 48h1200M0 96h1200M0 144h1200M0 192h1200M0 240h1200M0 288h1200M0 336h1200M0 384h1200M0 432h1200M0 480h1200M0 528h1200M0 576h1200"/>
    <path d="M48 0v630M96 0v630M144 0v630M192 0v630M240 0v630M288 0v630M336 0v630M384 0v630M432 0v630M480 0v630M528 0v630M576 0v630M624 0v630M672 0v630M720 0v630M768 0v630M816 0v630M864 0v630M912 0v630M960 0v630M1008 0v630M1056 0v630M1104 0v630M1152 0v630"/>
  </g>
  <rect width="18" height="630" fill="${accent}"/>
  <rect x="1038" width="162" height="18" fill="${accent}"/>
  <circle cx="1110" cy="86" r="11" fill="${accent}"/>

  <rect x="72" y="58" width="72" height="54" rx="9" fill="#c8ef5a" stroke="#fffdf7" stroke-width="3"/>
  <text x="86" y="94" fill="#111628" font-family="ui-monospace, monospace" font-size="24" font-weight="800">pH7</text>
  <text x="166" y="95" fill="#fffdf7" font-family="ui-sans-serif, sans-serif" font-size="29" font-weight="800">pH7Builder</text>
  <text x="1128" y="94" fill="#aeb4c8" text-anchor="end" font-family="ui-monospace, monospace" font-size="18" font-weight="700">PUBLISHED SOURCE MAP</text>

  <text x="72" y="166" fill="${accent}" font-family="ui-monospace, monospace" font-size="22" font-weight="800">${escapeXml(`${area.number} · ${area.label.toUpperCase()}`)}</text>
  <text fill="#fffdf7" font-family="ui-sans-serif, sans-serif" font-size="57" font-weight="800" letter-spacing="-1.6">${textLines(titleLines, 72, titleStart, 64)}</text>

  <text x="72" y="${controlY}" fill="#aeb4c8" font-family="ui-monospace, monospace" font-size="18" font-weight="700">START IN THE PRODUCT</text>
  <text x="72" y="${controlY + 38}" fill="#fffdf7" font-family="ui-sans-serif, sans-serif" font-size="24" font-weight="700">${escapeXml(fitText(area.control, 76))}</text>

  <text x="72" y="${controlY + 92}" fill="#aeb4c8" font-family="ui-monospace, monospace" font-size="18" font-weight="700">SOURCE BOUNDARIES</text>
  <text x="72" y="${controlY + 126}" fill="${accent}" font-family="ui-monospace, monospace" font-size="19" font-weight="700">${escapeXml(firstSource)}</text>
  <text x="72" y="${controlY + 157}" fill="${accent}" font-family="ui-monospace, monospace" font-size="19" font-weight="700">${escapeXml(secondSource)}</text>

  <text x="72" y="582" fill="#aeb4c8" font-family="ui-monospace, monospace" font-size="17" font-weight="700">CUSTOMISE WITH EVIDENCE · KEEP THE UPGRADE BOUNDARY</text>
  <text x="1128" y="582" fill="${accent}" text-anchor="end" font-family="ui-monospace, monospace" font-size="17" font-weight="700">ph7builder.com/build-map/${escapeXml(area.id)}/</text>
</svg>`;
};

await mkdir(outputDirectory, { recursive: true });
for (const area of buildMapAreas) {
  await sharp(Buffer.from(cardSvg(area)))
    .png({ compressionLevel: 9, palette: true })
    .toFile(path.join(outputDirectory, `${area.id}.png`));
}

console.log(`Generated ${buildMapAreas.length} build-map social cards.`);
