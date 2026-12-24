#!/usr/bin/env node
/**
 * Picks a theme colour from each episode cover and stores it as `cover_colour`
 * in the episode JSON.
 *
 * The dominant colour is chosen by prevalence: coloured pixels are grouped into
 * hue families in OKLCH, and the family covering the most pixels wins. Its
 * average colour is only then clamped to a lightness and chroma range that
 * reads well on the site's near-black background. Near-black and near-white
 * pixels are ignored, and mostly greyscale covers get a soft neutral instead.
 *
 * Usage: bun run colours [--check]
 *   --check  exit non-zero if any episode is missing or has a stale colour
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const root = path.resolve(import.meta.dirname, "..");
const episodesDir = path.join(root, "src/content/episodes");
const publicDir = path.join(root, "public");
const check = process.argv.includes("--check");

const SAMPLE_SIZE = 64;
const HUE_BINS = 24;
const MIN_CHROMA = 0.035;
// Dark tones carry little absolute chroma, so also count pixels that are colourful for their lightness.
const MIN_RELATIVE_CHROMA = 0.12;
const NOISE_CHROMA = 0.015;
// Share of usable pixels that must be coloured before a cover counts as colourful.
const MIN_COLOURED_SHARE = 0.05;
const TARGET_L = [0.6, 0.72];
const TARGET_C = [0.12, 0.2];
const NEUTRAL = { l: 0.78, c: 0.015 };

const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function rgbToOklab(r, g, b) {
  const [lr, lg, lb] = [r, g, b].map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

function oklabToLinearRgb({ L, a, b }) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function oklchToHex(L, C, h) {
  // Reduce chroma until the colour fits in sRGB rather than clipping channels.
  for (let c = C; c >= 0; c -= 0.002) {
    const rgb = oklabToLinearRgb({ L, a: c * Math.cos(h), b: c * Math.sin(h) });
    if (rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4)) {
      return `#${rgb
        .map((v) =>
          Math.round(fromLinear(Math.min(1, Math.max(0, v))) * 255)
            .toString(16)
            .padStart(2, "0")
        )
        .join("")}`;
    }
  }
  return "#808080";
}

const clamp = (v, [min, max]) => Math.min(max, Math.max(min, v));

export async function coverColour(file) {
  const { data, info } = await sharp(file)
    .resize(SAMPLE_SIZE, SAMPLE_SIZE, { fit: "cover" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const bins = Array.from({ length: HUE_BINS }, () => ({ weight: 0, L: 0, a: 0, b: 0 }));
  let neutralL = 0;
  let neutralCount = 0;
  let colouredCount = 0;

  for (let i = 0; i < data.length; i += info.channels) {
    const lab = rgbToOklab(data[i], data[i + 1], data[i + 2]);
    if (lab.L < 0.12 || lab.L > 0.98) continue;
    const chroma = Math.hypot(lab.a, lab.b);
    const coloured =
      chroma >= MIN_CHROMA || (chroma >= NOISE_CHROMA && chroma / lab.L >= MIN_RELATIVE_CHROMA);
    if (!coloured) {
      neutralL += lab.L;
      neutralCount++;
      continue;
    }
    const hue = (Math.atan2(lab.b, lab.a) + 2 * Math.PI) % (2 * Math.PI);
    const bin = bins[Math.floor((hue / (2 * Math.PI)) * HUE_BINS) % HUE_BINS];
    bin.weight++;
    bin.L += lab.L;
    bin.a += lab.a;
    bin.b += lab.b;
    colouredCount++;
  }

  if (!colouredCount || colouredCount < (colouredCount + neutralCount) * MIN_COLOURED_SHARE) {
    return oklchToHex(
      neutralCount ? Math.max(NEUTRAL.l, neutralL / neutralCount) : NEUTRAL.l,
      NEUTRAL.c,
      0
    );
  }

  // Count each bin with its neighbours so a hue split across a boundary is not penalised.
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < HUE_BINS; i++) {
    const score =
      bins[i].weight +
      0.5 * (bins[(i + 1) % HUE_BINS].weight + bins[(i + HUE_BINS - 1) % HUE_BINS].weight);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  const family = [best - 1, best, best + 1].map((i) => bins[(i + HUE_BINS) % HUE_BINS]);
  const total = family.reduce((sum, bin) => sum + bin.weight, 0);
  const L = family.reduce((sum, bin) => sum + bin.L, 0) / total;
  const a = family.reduce((sum, bin) => sum + bin.a, 0) / total;
  const b = family.reduce((sum, bin) => sum + bin.b, 0) / total;

  return oklchToHex(clamp(L, TARGET_L), clamp(Math.hypot(a, b) * 1.15, TARGET_C), Math.atan2(b, a));
}

async function main() {
  const files = (await readdir(episodesDir)).filter((file) => file.endsWith(".json")).sort();
  const stale = [];

  for (const file of files) {
    const jsonPath = path.join(episodesDir, file);
    const raw = await readFile(jsonPath, "utf8");
    const episode = JSON.parse(raw);
    if (!episode.image_cover) {
      console.warn(`${file}: no image_cover, skipping`);
      continue;
    }
    const colour = await coverColour(path.join(publicDir, episode.image_cover));
    if (episode.cover_colour === colour) continue;

    stale.push(file);
    console.log(`${episode.id}: ${episode.cover_colour ?? "none"} -> ${colour}`);
    if (check) continue;

    // Edit the text in place so hand-formatted JSON (e.g. one-line tracks) is left untouched.
    const updated = /"cover_colour":\s*"[^"]*"/.test(raw)
      ? raw.replace(/"cover_colour":\s*"[^"]*"/, `"cover_colour": "${colour}"`)
      : raw.replace(/^(\s*)("image_cover":\s*"[^"]*",)$/m, `$1$2\n$1"cover_colour": "${colour}",`);
    if (updated === raw) throw new Error(`${file}: could not place cover_colour`);
    await writeFile(jsonPath, updated);
  }

  if (check && stale.length) {
    console.error(`${stale.length} episode colour(s) out of date. Run \`bun run colours\`.`);
    process.exit(1);
  }
  console.log(
    stale.length ? `Updated ${stale.length} episode(s).` : "All cover colours are current."
  );
}

await main();
