import { readdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// Expectations come from the episode files so new mixes or cue timings don't break the tests.
interface Track {
  artist: string;
  title: string;
  label: string;
  start?: string;
  startSeconds?: number;
}
interface Episode {
  id: string;
  type: string;
  title: string;
  length: string;
  hearthis_url?: string;
  tracks: Track[];
}

const episodesDir = "src/content/episodes";
const episodes: Episode[] = readdirSync(episodesDir)
  .filter((file) => file.endsWith(".json"))
  .map((file) => JSON.parse(readFileSync(`${episodesDir}/${file}`, "utf-8")));

const toSeconds = (value?: string) => {
  const parts = value?.split(":").map(Number);
  if (!parts || parts.some(Number.isNaN)) return null;
  return parts.reduce((total, part) => total * 60 + part, 0);
};
const getStart = (track: Track) => track.startSeconds ?? toSeconds(track.start);
const appearances = episodes.flatMap((episode) =>
  episode.tracks.map((track, index) => {
    const next = episode.tracks[index + 1];
    const start = getStart(track);
    const end = next ? getStart(next) : toSeconds(episode.length);
    const playable = Boolean(episode.hearthis_url) && start !== null && end !== null && end > start;
    return { episode, track, start: start ?? 0, end: end ?? 0, playable };
  })
);
const normalise = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();
const queryFor = ({ track }: { track: Track }) => normalise(`${track.artist} ${track.title}`);
const matches = (query: string, track: Track) =>
  query
    .split(" ")
    .every((term) => normalise(`${track.artist} ${track.title} ${track.label}`).includes(term));
const playable = appearances
  .filter(({ playable }) => playable)
  .sort((a, b) => a.end - b.end || a.episode.id.localeCompare(b.episode.id));
const apiUrlFor = (episode: Episode) =>
  `https://api-v2.hearthis.at${new URL(episode.hearthis_url!).pathname}`;
const playName = ({ episode, track }: (typeof appearances)[number]) =>
  `Play ${track.title.trim()} from ${episode.title}`;

const series = [...new Set(episodes.map(({ type }) => type))].sort(
  (a, b) =>
    episodes.filter(({ type }) => type === a).length -
    episodes.filter(({ type }) => type === b).length
);
const chooseSeries = (page: Page, type: string) =>
  page.locator(`[data-series-filter] label:has(input[value="${type}"])`).click();
const firstRanked = (page: Page, list: string, name: string) =>
  page.getByRole("list", { name: list }).getByRole("listitem").first().locator(name).first();

test("filters every chart by mix series and searches track appearances", async ({ page }) => {
  await page.goto("/?view=mixes");
  const nav = page.getByRole("navigation", { name: "Sections" });
  const wordmark = page.locator(".booklet-wordmark");
  await expect(wordmark).toBeVisible();
  const wordmarkMarkup = await wordmark.innerHTML();
  await expect(nav.getByRole("link")).toHaveText([/\d+ Mixes/, "Merch", "Stats"]);
  await nav.getByRole("link", { name: "Stats" }).click();
  await expect(nav.getByRole("link", { name: "Stats" })).toHaveAttribute("aria-current", "page");
  await expect(wordmark).toBeVisible();
  expect(await wordmark.innerHTML()).toBe(wordmarkMarkup);

  const totalTracks = page.locator('[data-total="tracks"]:visible');
  const covers = page.getByRole("list", { name: "Mixes by year" }).locator("a:visible");
  await expect(totalTracks).toHaveText(String(appearances.length));
  await expect(covers).toHaveCount(episodes.length);

  // The smallest series, plus a track that only appears outside it.
  const type = series[0];
  const inSeries = appearances.filter(({ episode }) => episode.type === type);
  const outsider = appearances.find(
    (appearance) =>
      appearance.episode.type !== type &&
      !inSeries.some(({ track }) => matches(queryFor(appearance), track))
  )!;
  const search = page.getByRole("searchbox", { name: "Search tracks" });
  const results = page.getByRole("list", { name: "Track appearances" });
  await search.fill(queryFor(outsider));
  await expect(
    results.getByRole("link", { name: outsider.episode.title, exact: true }).first()
  ).toHaveAttribute("href", `/episodes/${outsider.episode.id}`);

  await chooseSeries(page, type);
  await expect(page).toHaveURL(new RegExp(`series=${type}`));
  await expect(totalTracks).toHaveText(String(inSeries.length));
  await expect(covers).toHaveCount(episodes.filter((episode) => episode.type === type).length);
  await expect(page.locator(`[data-barcode-row]:visible:not([data-type="${type}"])`)).toHaveCount(
    0
  );
  const creditsFor = (track: Track) =>
    track.artist.split(/\s+(?:with|feat\.|vs\.|pres\.)\s+/i).map(normalise);
  const seriesArtists = inSeries.flatMap(({ track }) => creditsFor(track));
  const seriesLabels = inSeries.map(({ track }) => normalise(track.label));
  const topArtist = normalise(await firstRanked(page, "Most-played artists", "strong").innerText());
  expect(seriesArtists).toContain(topArtist);
  await expect(firstRanked(page, "Most-played artists", ".font-mono")).toHaveText(
    String(inSeries.filter(({ track }) => creditsFor(track).includes(topArtist)).length)
  );
  for (const name of await page
    .getByRole("list", { name: "Most-played artists" })
    .locator("strong:visible")
    .allInnerTexts()) {
    expect(name).not.toMatch(/\s(?:with|feat\.|vs\.|pres\.)\s/i);
  }
  expect(seriesLabels).toContain(
    normalise(await firstRanked(page, "Most-played labels", ".truncate").innerText())
  );
  await expect(page.getByText("No matching tracks in this selection.")).toBeVisible();

  await page.reload();
  await expect(page.locator(`[data-series-filter] input[value="${type}"]`)).toBeChecked();
  await expect(totalTracks).toHaveText(String(inSeries.length));
});

test("marks tracks without cue timings as unplayable", async ({ page }) => {
  const untimed = appearances.find(
    (appearance) =>
      !appearance.playable &&
      !appearances.some((other) => other.playable && matches(queryFor(appearance), other.track))
  );
  test.skip(!untimed, "Every track has a playable cue");
  await page.goto("/stats/");
  await page.getByRole("searchbox", { name: "Search tracks" }).fill(queryFor(untimed!));
  const results = page.getByRole("list", { name: "Track appearances" });
  await expect(results.getByText("No set timings available").first()).toBeVisible();
  await expect(results.getByRole("button", { name: /^Play / })).toHaveCount(0);
});

test("plays a cut straight from the cuesheet barcode", async ({ page }) => {
  await page.route("https://api-v2.hearthis.at/**", (route) => route.fulfill({ status: 503 }));
  await page.goto("/stats/");
  const focus = () =>
    page.evaluate(() => {
      const block = document.activeElement;
      const row = block?.closest("[data-barcode-row]");
      return {
        row: [...document.querySelectorAll("[data-barcode-row]")].indexOf(row!),
        label: block?.getAttribute("aria-label"),
        code: row?.querySelector("a")?.textContent?.trim(),
      };
    });
  await page.getByRole("list", { name: "Timed mixes" }).getByRole("button").first().focus();
  const first = await focus();
  await page.keyboard.press("ArrowRight");
  const next = await focus();
  expect(next.row).toBe(first.row);
  expect(next.label).not.toBe(first.label);
  await expect(page.locator("[data-barcode-readout]")).toContainText(first.code!);
  await page.keyboard.press("ArrowDown");
  expect((await focus()).row).toBe(first.row + 1);
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("complementary", { name: "Track playback" }).getByRole("status")
  ).toContainText("Couldn't play");
});

test("plays from the selected cue and stops at the next cue", async ({ page }) => {
  const cut = playable[0];
  // Silent PCM long enough to contain both cue positions for the shortest-ending cut.
  const rate = 8000;
  const bytes = Math.ceil(cut.end + 3) * rate;
  const wave = Buffer.alloc(44 + bytes, 128);
  wave.write("RIFF", 0);
  wave.writeUInt32LE(36 + bytes, 4);
  wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate, 28);
  wave.writeUInt16LE(1, 32);
  wave.writeUInt16LE(8, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(bytes, 40);

  await page.route(apiUrlFor(cut.episode), (route) =>
    route.fulfill({ json: { stream_url: "https://example.com/cue-test.wav" } })
  );
  await page.route("https://example.com/cue-test.wav", (route) => {
    const range = route
      .request()
      .headers()
      .range?.match(/^bytes=(\d+)-(\d*)$/);
    if (!range) {
      return route.fulfill({
        contentType: "audio/wav",
        headers: { "accept-ranges": "bytes" },
        body: wave,
      });
    }
    const start = Number(range[1]);
    const end = range[2] ? Math.min(Number(range[2]), wave.length - 1) : wave.length - 1;
    return route.fulfill({
      status: 206,
      contentType: "audio/wav",
      headers: {
        "content-range": `bytes ${start}-${end}/${wave.length}`,
        "accept-ranges": "bytes",
      },
      body: wave.subarray(start, end + 1),
    });
  });
  await page.goto("/stats/");
  await page.getByRole("searchbox").fill(queryFor(cut));
  await page
    .getByRole("list", { name: "Track appearances" })
    .getByRole("button", { name: playName(cut), exact: true })
    .first()
    .click();
  const dock = page.getByRole("complementary", { name: "Track playback" });
  await expect(dock.getByRole("status")).toContainText("Playing:");
  const audio = page.locator("audio");
  const startsAt = await audio.evaluate((element) => (element as HTMLAudioElement).currentTime);
  expect(startsAt).toBeGreaterThanOrEqual(cut.start);
  expect(startsAt).toBeLessThan(cut.start + 2);
  await audio.evaluate((element, end) => {
    (element as HTMLAudioElement).currentTime = end + 0.8;
  }, cut.end);
  await expect(dock.getByRole("status")).toContainText("Finished:");
  await expect(audio).toHaveJSProperty("paused", true);
});

test("keeps the full mix link when a stream cannot be loaded", async ({ page }) => {
  const cut = playable[0];
  await page.route(apiUrlFor(cut.episode), (route) => route.fulfill({ status: 503 }));
  await page.goto("/stats/");
  await page.getByRole("searchbox").fill(queryFor(cut));
  const results = page.getByRole("list", { name: "Track appearances" });
  await results
    .getByRole("button", { name: playName(cut), exact: true })
    .first()
    .click();
  await expect(page.getByRole("complementary").getByRole("status")).toContainText("Couldn't play");
  await expect(
    results.getByRole("link", { name: cut.episode.title, exact: true }).first()
  ).toHaveAttribute("href", `/episodes/${cut.episode.id}`);
});

test("shows mix details in place and returns to stats from the full episode", async ({ page }) => {
  const cut = playable[0];
  await page.route(apiUrlFor(cut.episode), (route) => route.fulfill({ status: 503 }));
  await page.goto("/stats/");
  await page.getByRole("searchbox").fill(queryFor(cut));
  const link = page
    .getByRole("list", { name: "Track appearances" })
    .getByRole("link", { name: cut.episode.title, exact: true })
    .first();
  await link.click();

  const view = page.getByRole("dialog", { name: cut.episode.title });
  await expect(view).toBeVisible();
  await expect(page).toHaveURL(/\/stats\/$/);
  await expect(view.getByRole("list", { name: "Tracklist" }).getByRole("listitem")).toHaveCount(
    cut.episode.tracks.length
  );
  await expect(view.locator('[aria-current="true"]')).toContainText(cut.track.title.trim());
  await view.locator('[aria-current="true"]').getByRole("button").click();
  await expect(
    page.getByRole("complementary", { name: "Track playback" }).getByRole("status")
  ).toContainText("Couldn't play");
  await page.keyboard.press("Escape");
  await expect(view).toBeHidden();
  await expect(link).toBeFocused();

  const cover = page.getByRole("list", { name: "Mixes by year" }).getByRole("link").first();
  const coverTitle = await cover.getByRole("img").getAttribute("alt");
  await cover.click();
  const coverView = page.getByRole("dialog", { name: coverTitle! });
  await expect(coverView).toBeVisible();
  await coverView.getByRole("link", { name: "Open full episode" }).click();
  await expect(page).toHaveURL(/\/episodes\//);
  await page.getByRole("button", { name: "Back to stats" }).click();
  await expect(page).toHaveURL(/\/stats\/$/);
});
