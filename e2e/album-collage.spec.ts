import { expect, type Page, test } from "@playwright/test";
import { readScrobbler, routeSilentAudio } from "./playback";

type BrowserEpisode = {
  id: string;
  title: string;
  description: string;
  image_bg?: string;
  image_cover?: string;
  tracks: unknown[];
};

const getEpisodes = async (page: Page) => {
  return page.evaluate(() => (globalThis as unknown as { episodes: BrowserEpisode[] }).episodes);
};

const openBooklet = async (page: Page) => {
  await page.goto("/");
  await page.locator("#enter-btn").click();
  await expect(page.locator("#landing")).toBeHidden();
  await expect(page.locator("#booklet")).toBeVisible();
};

const getPathname = (page: Page) => new URL(page.url()).pathname;

test.describe("Render Mix collage", () => {
  test("loads the landing video and opens the collage", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator("#video_background")).toBeVisible();
    await expect(page.locator("#enter-btn")).toBeVisible();
    await page.waitForFunction(() => {
      const video = document.querySelector("#video_background");
      return video instanceof HTMLVideoElement && !video.paused && video.currentTime > 0;
    });
    await expect(page.locator("#booklet")).toBeHidden();

    await page.locator("#enter-btn").click();
    await expect(page.locator("#landing")).toBeHidden();
    await expect(page.locator("#booklet")).toBeVisible();
  });

  test("uses an iris transition when opening the booklet", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");

    await page.locator("#enter-btn").click();
    await expect(page.locator("#landing")).toHaveClass(/is-iris-transition/);
    await expect(page.locator("#landing")).toHaveCSS("--iris-target-x", /px/);
    await expect(page.locator("#landing")).toHaveCSS("--iris-target-y", /px/);
    await expect(page.locator("#landing")).toBeHidden();
    await expect(page.locator("#booklet")).toBeVisible();
  });

  test("renders tiles in the current episode order", async ({ page }) => {
    await openBooklet(page);

    const episodes = await getEpisodes(page);
    const firstTileSummary = await page.evaluate(() => {
      const firstTile = document.querySelector<HTMLElement>(".album-tile");
      return {
        id: firstTile?.dataset.id,
        title: firstTile?.textContent,
      };
    });

    await expect(page.locator(".album-tile")).toHaveCount(episodes.length);
    expect(firstTileSummary.id).toBe(episodes[0]?.id);
    expect(firstTileSummary.title).toContain(episodes[0]?.title);
  });

  test("lays out a masonry-style square tile grid on desktop", async ({ page }) => {
    await openBooklet(page);

    const gridSummary = await page.evaluate(() => {
      const grid = document.querySelector<HTMLElement>(".collage-grid");
      const tile = document.querySelector<HTMLElement>(".album-tile");
      const gridStyles = grid ? getComputedStyle(grid) : null;
      const tileRect = tile?.getBoundingClientRect();
      const wrap = document.querySelector<HTMLElement>(".booklet-grid-wrap");
      const wrapStyles = wrap ? getComputedStyle(wrap) : null;
      return {
        columns: gridStyles?.gridTemplateColumns.split(" ").length,
        tileWidth: tileRect?.width,
        tileHeight: tileRect?.height,
        wrapOverflowY: wrapStyles?.overflowY,
      };
    });

    expect(gridSummary.columns).toBeGreaterThan(1);
    expect(gridSummary.columns).toBeLessThan(10);
    expect(Math.round(gridSummary.tileWidth || 0)).toBe(Math.round(gridSummary.tileHeight || 0));
    expect(gridSummary.tileWidth || 0).toBeGreaterThan(130);
    expect(gridSummary.wrapOverflowY).toBe("auto");
  });

  test("expands hovered tiles without reflowing neighboring tiles", async ({ page, isMobile }) => {
    test.skip(isMobile, "hover behavior only applies to pointer devices");
    await openBooklet(page);

    await page.mouse.move(5, 5);
    const hoverStart = await page.evaluate(() => {
      const firstTile = document.querySelector<HTMLElement>(".album-tile");
      const secondTile = document.querySelectorAll<HTMLElement>(".album-tile")[1];
      const firstRect = firstTile?.getBoundingClientRect();
      const secondRect = secondTile?.getBoundingClientRect();
      return {
        firstWidth: firstRect?.width,
        secondLeft: secondRect?.left,
      };
    });

    await page.locator(".album-tile").first().hover();
    await page.waitForFunction(
      () => getComputedStyle(document.querySelector(".album-tile") as HTMLElement).scale !== "none"
    );
    const hoverEnd = await page.evaluate(() => {
      const firstTile = document.querySelector<HTMLElement>(".album-tile");
      const image = firstTile?.querySelector("img");
      const secondTile = document.querySelectorAll<HTMLElement>(".album-tile")[1];
      const firstRect = firstTile?.getBoundingClientRect();
      const secondRect = secondTile?.getBoundingClientRect();
      return {
        firstWidth: firstRect?.width,
        secondLeft: secondRect?.left,
        imageScale: image ? getComputedStyle(image).scale : "none",
        scale: firstTile ? getComputedStyle(firstTile).scale : "none",
      };
    });

    expect(hoverEnd.firstWidth || 0).toBeGreaterThan(hoverStart.firstWidth || 0);
    expect(Math.round(hoverEnd.secondLeft || 0)).toBe(Math.round(hoverStart.secondLeft || 0));
    expect(hoverEnd.scale).not.toBe("none");
    expect(hoverEnd.imageScale).toBe("none");
  });

  test("reflows the tile grid on mobile", async ({ page, isMobile }) => {
    test.skip(isMobile, "test requires a desktop viewport before resizing to mobile");
    await openBooklet(page);

    const desktopColumns = await page.evaluate(() => {
      const grid = document.querySelector<HTMLElement>(".collage-grid");
      return getComputedStyle(grid as HTMLElement).gridTemplateColumns.split(" ").length;
    });

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileSummary = await page.evaluate(() => {
      const grid = document.querySelector<HTMLElement>(".collage-grid");
      const tile = document.querySelector<HTMLElement>(".album-tile");
      const gridStyles = grid ? getComputedStyle(grid) : null;
      const tileRect = tile?.getBoundingClientRect();
      return {
        columns: gridStyles?.gridTemplateColumns.split(" ").length,
        tileWidth: tileRect?.width,
        tileHeight: tileRect?.height,
      };
    });

    expect(mobileSummary.columns).toBeLessThan(desktopColumns);
    expect(Math.round(mobileSummary.tileWidth || 0)).toBe(
      Math.round(mobileSummary.tileHeight || 0)
    );
    expect(mobileSummary.tileWidth || 0).toBeGreaterThan(130);
  });

  test("loads visible album artwork", async ({ page }) => {
    await openBooklet(page);

    const brokenVisibleArt = await page.evaluate(() => {
      const albumImages = Array.from(
        document.querySelectorAll<HTMLImageElement>(".album-tile img")
      );
      return albumImages
        .filter((image) => image.getBoundingClientRect().top < window.innerHeight)
        .filter((image) => image.complete && image.naturalWidth === 0).length;
    });
    expect(brokenVisibleArt).toBe(0);
  });

  test("opens an overlay sourced from the selected album JSON", async ({ page }) => {
    await openBooklet(page);

    const [firstEpisode] = await getEpisodes(page);
    await page.locator(".album-tile").first().click();

    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");
    await expect(page.locator("#overlay-title")).toHaveText(firstEpisode.title);
    await expect(page.locator("#overlay-description")).toHaveText(firstEpisode.description);
    await expect(page.locator("#overlay-tracks .track-row")).toHaveCount(
      firstEpisode.tracks.length
    );
    await expect(page.locator("#overlay-tracks .track-row").first().locator("b")).toBeVisible();
    await expect(
      page.locator("#overlay-player iframe, #overlay-player [data-native-player]")
    ).toHaveCount(1);
    const playerLayout = await page.locator("#overlay-player").evaluate((player) => {
      const panel = player.closest("#overlay-track-panel");
      const heading = panel?.querySelector<HTMLElement>(".tracklist-heading");
      return {
        isInTrackPanel: Boolean(panel),
        playerTop: player.getBoundingClientRect().top,
        headingTop: heading?.getBoundingClientRect().top,
      };
    });
    expect(playerLayout.isInTrackPanel).toBe(true);
    expect(playerLayout.playerTop).toBeLessThan(playerLayout.headingTop || 0);
  });

  test("opens an episode overlay from a direct deep link", async ({ page }) => {
    await page.goto("/episodes/ah001");

    const episodes = await getEpisodes(page);
    const episode = episodes.find(({ id }) => id === "ah001");

    expect(episode).toBeTruthy();
    await expect(page.locator("#landing")).toBeHidden();
    await expect(page.locator("#booklet")).toBeVisible();
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");
    await expect(page.locator("#overlay-title")).toHaveText(episode?.title || "");
    await expect(page).toHaveTitle(`${episode?.title} | The Invigilators`);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /\/episodes\/ah001$/
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      /\/img\/episode-/
    );
  });

  test("shows the mix format setup in the left panel and updates it on navigation", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/episodes/ah005");

    const format = page.locator(".mix-detail-left #overlay-format");
    const visibleIcons = format.locator("[data-format-icon]:visible");
    const next = page.getByRole("button", { name: "Next album" });
    const expectFormat = async (label: string, icons: string[]) => {
      await expect(format).toBeVisible();
      await expect(format).toHaveAccessibleName(`Mix format: ${label}`);
      await expect(page.locator("#overlay-format-label")).toHaveText(label);
      await expect(visibleIcons).toHaveCount(icons.length);
      for (const [index, icon] of icons.entries()) {
        await expect(visibleIcons.nth(index)).toHaveAttribute("data-format-icon", icon);
      }
    };

    await expectFormat("Digital", ["digital"]);
    await next.click();
    await expectFormat("Vinyl + CDJ", ["vinyl", "mixer", "cdj"]);
    await next.click();
    await expectFormat("CDJ", ["cdj", "mixer", "cdj"]);
    await next.click();
    await expectFormat("Vinyl + CDJ", ["vinyl", "mixer", "cdj"]);
    await next.click();
    await expectFormat("Vinyl", ["vinyl", "mixer", "vinyl"]);
  });

  test("shows the mix format in the tile hover strip", async ({ page, isMobile }) => {
    test.skip(isMobile, "hover behavior only applies to pointer devices");
    await openBooklet(page);

    const tile = page.locator('.album-tile[data-id="ah002"]');
    const strip = tile.locator(".album-tile-overlay");
    await expect(strip).toHaveCSS("opacity", "0");
    await expect(strip).toContainText("Vinyl + CDJ");
    await expect(strip.locator("[data-format-icon]")).toHaveCount(3);

    await tile.scrollIntoViewIfNeeded();
    await tile.hover();
    await expect(strip).toHaveCSS("opacity", "1");
  });

  test("uses timestamped tracks to seek the native hearthis player", async ({ page, isMobile }) => {
    await page.route("https://www.googletagmanager.com/**", (route) => route.abort());
    await routeSilentAudio(page, "https://example.com/ah002.wav", 1);
    await page.route("https://api-v2.hearthis.at/theinvigilators/ah002/", async (route) => {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          stream_url: "https://example.com/ah002.wav",
          waveform_url:
            "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1000' height='200'%3E%3Cpath fill='%23e8e8e8' d='M0 90h100v-40h100v80h100V20h100v160h100V60h100v80h100V35h100v130h100V75h100v50H0z'/%3E%3C/svg%3E",
        }),
      });
    });

    await page.goto("/episodes/ah002", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");
    await expect(page.locator("#overlay-player [data-native-player]")).toBeVisible();
    await expect(page.locator("#overlay-player iframe")).toHaveCount(0);
    await expect(page.locator("#overlay-player audio")).toHaveAttribute("src", /ah002\.wav/);
    const scrobbler = await readScrobbler(page);
    await expect.poll(scrobbler).toEqual({ watching: true, playing: false, track: null });
    await expect(page.locator("#overlay-tracks .track-row").first()).toHaveAttribute(
      "data-start-seconds",
      "54"
    );
    await expect(page.locator(".tracklist-columns span").last()).toHaveText("Length");
    await expect(page.locator("#overlay-tracks .track-row").first().locator("b")).toHaveText(
      "7:07"
    );
    await expect(page.locator("[data-track-marker]")).toHaveCount(12);
    await expect(page.locator("[data-player-waveform-canvas]")).toHaveAttribute(
      "data-waveform-rendered",
      "true"
    );

    await page.locator("#overlay-player audio").evaluate((element) => {
      const audio = element as HTMLAudioElement;
      let currentTime = 0;
      Object.defineProperty(audio, "currentTime", {
        configurable: true,
        get: () => currentTime,
        set: (value) => {
          currentTime = value;
        },
      });
      let paused = true;
      Object.defineProperty(audio, "paused", {
        configurable: true,
        get: () => paused,
      });
      audio.play = () => {
        paused = false;
        audio.dispatchEvent(new Event("play", { bubbles: true }));
        audio.dispatchEvent(new Event("playing"));
        return Promise.resolve();
      };
      audio.pause = () => {
        paused = true;
        audio.dispatchEvent(new Event("pause", { bubbles: true }));
      };
    });

    const track = page.locator('#overlay-tracks [data-start-seconds="481"]');
    const playIcon = track.locator(".track-play-icon");
    const pauseIcon = track.locator(".track-pause-icon");
    const activateTrack = () => (isMobile ? track.tap() : track.click());
    if (isMobile) {
      await expect(playIcon).toHaveCSS("opacity", "1");
      const row = (await track.boundingBox())!;
      const title = (await track.locator("strong").boundingBox())!;
      const artist = (await track.locator("em").boundingBox())!;
      const icon = (await playIcon.boundingBox())!;
      expect(artist.y - (title.y + title.height)).toBeLessThanOrEqual(3);
      expect(
        Math.abs((title.y + artist.y + artist.height) / 2 - (row.y + row.height / 2))
      ).toBeLessThanOrEqual(1);
      expect(Math.abs(icon.y + icon.height / 2 - (row.y + row.height / 2))).toBeLessThanOrEqual(1);
      expect(icon.x + icon.width).toBeLessThan(title.x);
    }

    await activateTrack();
    await expect(track).toHaveAttribute("aria-current", "true");
    await expect(track).toHaveAttribute("data-playing", "true");
    await expect.poll(scrobbler).toEqual({
      watching: true,
      playing: true,
      track: { artist: "Ferry Corsten", track: "Radio Crash", duration: 320, currentTime: 0 },
    });
    if (isMobile) {
      await expect(playIcon).toBeHidden();
    } else {
      await page.mouse.move(0, 0);
      await expect(playIcon).toBeVisible();
      await track.hover();
    }
    await expect(pauseIcon).toBeVisible();
    await expect(pauseIcon).toHaveCSS("opacity", "1");

    await activateTrack();
    await expect(track).not.toHaveAttribute("data-playing");
    await expect.poll(scrobbler).toMatchObject({ playing: false, track: { track: "Radio Crash" } });
    await page.mouse.move(0, 0);
    await expect(playIcon).toBeVisible();
    await expect(pauseIcon).toBeHidden();

    await activateTrack();
    await page.locator("#overlay-player audio").evaluate((element) => {
      const audio = element as HTMLAudioElement;
      audio.currentTime = 810;
      audio.dispatchEvent(new Event("timeupdate", { bubbles: true }));
    });
    await expect(page.locator('#overlay-tracks [data-start-seconds="801"]')).toHaveAttribute(
      "aria-current",
      "true"
    );

    const currentTime = await page.locator("#overlay-player audio").evaluate((element) => {
      const audio = element as HTMLAudioElement;
      return audio.currentTime;
    });
    expect(currentTime).toBe(810);
    await expect.poll(scrobbler).toEqual({
      watching: true,
      playing: true,
      track: { artist: "Adymus", track: "Kaleidoscope Eyes", duration: 395, currentTime: 9 },
    });
    await page.locator("#overlay-close").click();
    await expect.poll(scrobbler).toEqual({ watching: true, playing: false, track: null });
  });

  test("reports an untimed set during native playback and clears it on close", async ({ page }) => {
    await routeSilentAudio(page, "https://example.com/full-set.wav", 60);
    await page.route("https://api-v2.hearthis.at/theinvigilators/ah021/", (route) =>
      route.fulfill({ json: { stream_url: "https://example.com/full-set.wav", duration: "60" } })
    );
    await page.goto("/episodes/ah021", { waitUntil: "domcontentloaded" });
    const scrobbler = await readScrobbler(page);
    await expect.poll(scrobbler).toEqual({ watching: true, playing: false, track: null });
    await page.locator("[data-player-toggle]").click();
    await expect.poll(scrobbler).toMatchObject({
      playing: true,
      track: { artist: "The Invigilators", track: "Aural Homework 021", duration: 60 },
    });
    await page.locator("#overlay-close").click();
    await expect.poll(scrobbler).toEqual({ watching: true, playing: false, track: null });
  });

  test("falls back to the embed when native audio fails", async ({ page }) => {
    await page.route("https://api-v2.hearthis.at/theinvigilators/ah021/", (route) =>
      route.fulfill({ json: { stream_url: "https://example.com/unavailable.wav" } })
    );
    await page.route("https://example.com/unavailable.wav", (route) => route.abort());
    await page.route("https://app.hearthis.at/embed/**", (route) => route.fulfill({ body: "" }));
    await page.goto("/episodes/ah021", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#overlay-player iframe")).toHaveAttribute(
      "src",
      /^https:\/\/app\.hearthis\.at\/embed\//
    );
    const scrobbler = await readScrobbler(page);
    await expect.poll(scrobbler).toEqual({ watching: true, playing: false, track: null });
  });

  test("pins the mobile mix navigation and waveform above the scrolling tracklist", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "the desktop overlay scrolls its tracklist separately");
    await page.setViewportSize({ width: 390, height: 680 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("https://www.googletagmanager.com/**", (route) => route.abort());
    await routeSilentAudio(page, "https://example.com/ah002.wav", 1);
    await page.route("https://api-v2.hearthis.at/theinvigilators/ah002/", (route) =>
      route.fulfill({ json: { stream_url: "https://example.com/ah002.wav" } })
    );
    await page.goto("/episodes/ah002", { waitUntil: "domcontentloaded" });

    const overlay = page.locator("#mix-overlay");
    const navigation = overlay.locator(".mix-detail-topbar");
    const player = overlay.locator(".detail-player-panel");
    const waveform = overlay.getByRole("button", { name: "Seek Aural Homework 002" });
    const firstTrack = overlay.locator(".track-row").first();
    const counter = overlay.locator("#overlay-counter");
    await expect(waveform).toBeVisible();
    expect((await player.boundingBox())!.y).toBeGreaterThan((await navigation.boundingBox())!.height);
    await overlay.evaluate((element) => {
      element.scrollTop = element.scrollHeight - element.clientHeight - 100;
    });

    await expect.poll(async () => (await navigation.boundingBox())?.y).toBeCloseTo(0, 0);
    const navBox = (await navigation.boundingBox())!;
    const playerBox = (await player.boundingBox())!;
    expect(playerBox.y).toBeCloseTo(navBox.y + navBox.height, 0);
    expect((await firstTrack.boundingBox())!.y).toBeLessThan(playerBox.y + playerBox.height);
    expect(
      await waveform.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      })
    ).toBe(true);

    const previousCount = await counter.textContent();
    await overlay.getByRole("button", { name: "Previous album" }).tap();
    await expect(counter).not.toHaveText(previousCount!);
    await expect.poll(() => overlay.evaluate((element) => element.scrollTop)).toBe(0);
  });

  test("updates the URL when opening and closing an episode", async ({ page }) => {
    await openBooklet(page);

    const [firstEpisode] = await getEpisodes(page);
    await page.locator(".album-tile").first().click();

    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");
    await expect(page).toHaveTitle(`${firstEpisode.title} | The Invigilators`);
    expect(getPathname(page)).toBe(`/episodes/${firstEpisode.id}`);

    await page.locator("#overlay-close").click();
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "true");
    await expect(page).toHaveTitle("The Invigilators");
    expect(getPathname(page)).toBe("/");
  });

  test("resets the URL and title when closing a direct episode deep link", async ({ page }) => {
    await page.goto("/episodes/ah033");

    const episodes = await getEpisodes(page);
    const episode = episodes.find(({ id }) => id === "ah033");

    expect(episode).toBeTruthy();
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");
    await expect(page).toHaveTitle(`${episode?.title} | The Invigilators`);
    expect(getPathname(page)).toBe("/episodes/ah033");

    await page.locator("#overlay-close").click();
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "true");
    await expect(page).toHaveTitle("The Invigilators");
    expect(getPathname(page)).toBe("/");
  });

  test("keeps the deep link current while navigating overlay albums", async ({ page }) => {
    await openBooklet(page);

    const episodes = await getEpisodes(page);
    await page.locator(".album-tile").first().click();
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");
    await expect(page).toHaveTitle(`${episodes[0].title} | The Invigilators`);

    await page.locator("#overlay-next").click();
    await expect(page.locator("#overlay-title")).toHaveText(episodes[1].title);
    await expect(page).toHaveTitle(`${episodes[1].title} | The Invigilators`);
    expect(getPathname(page)).toBe(`/episodes/${episodes[1].id}`);

    await page.locator("#overlay-prev").click();
    await expect(page.locator("#overlay-title")).toHaveText(episodes[0].title);
    await expect(page).toHaveTitle(`${episodes[0].title} | The Invigilators`);
    expect(getPathname(page)).toBe(`/episodes/${episodes[0].id}`);
  });

  test("handles browser back and forward for episode overlays", async ({ page }) => {
    await openBooklet(page);

    const [firstEpisode] = await getEpisodes(page);
    await page.locator(".album-tile").first().click();
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");
    expect(getPathname(page)).toBe(`/episodes/${firstEpisode.id}`);

    await page.goBack();
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "true");
    expect(getPathname(page)).toBe("/");

    await page.goForward();
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");
    await expect(page.locator("#overlay-title")).toHaveText(firstEpisode.title);
    expect(getPathname(page)).toBe(`/episodes/${firstEpisode.id}`);
  });

  test("uses a WebP background behind the shaded tracklist", async ({ page }) => {
    await page.goto("/episodes/ah001");

    const panel = page.locator("#overlay-track-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS("background-image", /\/img\/episode-bg\/ah001\.webp/);
    await expect(panel.locator("video")).toBeHidden();
    expect(
      await panel.evaluate((el) => getComputedStyle(el, "::before").backgroundImage)
    ).toContain("linear-gradient");
  });

  test("plays a WebM behind the tracklist and unloads it on navigation or close", async ({
    page,
  }) => {
    await page.goto("/episodes/myk006");

    const panel = page.locator("#overlay-track-panel");
    const video = panel.locator("video");
    const expectPlaying = async () => {
      await expect(video).toBeVisible();
      await expect(video).toHaveAttribute("src", "/img/episode-bg/myk006.webm");
      await expect(video).toHaveJSProperty("muted", true);
      await expect(video).toHaveJSProperty("loop", true);
      await expect(video).toHaveJSProperty("paused", false);
      await expect
        .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime))
        .toBeGreaterThan(0);
    };

    await expectPlaying();
    await expect(page.locator("#overlay-image")).toHaveAttribute(
      "src",
      "/img/episode-cover/myk006.webp"
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      /myk006\.webp$/
    );

    const tracks = page.locator("#overlay-tracks");
    await expect(tracks).toBeVisible();
    await page.keyboard.press("h");
    await expect(tracks).toBeHidden();
    await expect(video).toBeVisible();
    expect(await panel.evaluate((el) => getComputedStyle(el, "::before").backgroundImage)).toBe(
      "none"
    );
    await page.keyboard.press("h");
    await expect(tracks).toBeVisible();

    const episodes = await getEpisodes(page);
    const index = episodes.findIndex((episode) => episode.id === "myk006");
    const next = index < episodes.length - 1;
    await page.getByRole("button", { name: next ? "Next album" : "Previous album" }).click();
    await expect(video).toBeHidden();
    await expect(video).not.toHaveAttribute("src");
    await expect(panel).toHaveCSS("background-image", /\/img\/episode-bg\/.+\.webp/);

    await page.getByRole("button", { name: next ? "Previous album" : "Next album" }).click();
    await expectPlaying();
    await page.getByRole("button", { name: "Close album detail" }).click();
    await expect(video).not.toHaveAttribute("src");
    await expect(video).toHaveJSProperty("paused", true);
  });

  test("uses still artwork without requesting the WebM when motion is reduced", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const requested: string[] = [];
    page.on("request", (request) => requested.push(new URL(request.url()).pathname));
    await page.goto("/episodes/myk006");

    const panel = page.locator("#overlay-track-panel");
    const video = panel.locator("video");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS("background-image", /\/img\/episode-cover\/myk006\.webp/);
    await expect(video).toBeHidden();
    expect(requested).not.toContain("/img/episode-bg/myk006.webm");

    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(video).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(video).toBeHidden();
    await expect(video).not.toHaveAttribute("src");
  });

  test("keeps still artwork when the WebM cannot load", async ({ page }) => {
    await page.route("**/img/episode-bg/myk006.webm", (route) => route.abort());
    const failure = page.waitForEvent("console", (message) =>
      message.text().includes("Episode background video could not play:")
    );
    await page.goto("/episodes/myk006");
    await failure;

    const panel = page.locator("#overlay-track-panel");
    await expect(panel).toHaveCSS("background-image", /\/img\/episode-cover\/myk006\.webp/);
    await expect(panel.locator("video")).toBeHidden();
    await expect(panel.locator("video")).not.toHaveAttribute("src");
    await expect(page.locator("#overlay-tracks .track-row").first()).toBeVisible();
  });

  test("keeps long desktop tracklists scrollable with the player visible", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await openBooklet(page);

    const longestEpisode = await page.evaluate(() => {
      const episodes = (globalThis as unknown as { episodes: BrowserEpisode[] }).episodes;
      return episodes.reduce(
        (longest, episode, index) => {
          if (episode.tracks.length > longest.trackCount) {
            return { index, trackCount: episode.tracks.length };
          }

          return longest;
        },
        { index: 0, trackCount: 0 }
      );
    });
    await page.locator(`.album-tile[data-index="${longestEpisode.index}"]`).click();
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");

    const overlayMetrics = await page.evaluate(() => {
      const tracks = document.getElementById("overlay-tracks");
      const playerPanel = document.querySelector<HTMLElement>(".detail-player-panel");
      const playerRect = playerPanel?.getBoundingClientRect();
      if (tracks) tracks.scrollTop = 160;

      return {
        tracksClientHeight: tracks?.clientHeight,
        tracksScrollHeight: tracks?.scrollHeight,
        tracksScrollTop: tracks?.scrollTop,
        playerTop: playerRect?.top,
        viewportHeight: window.innerHeight,
      };
    });

    expect(overlayMetrics.tracksScrollHeight || 0).toBeGreaterThan(
      overlayMetrics.tracksClientHeight || 0
    );
    expect(overlayMetrics.tracksScrollTop).toBe(160);
    expect(overlayMetrics.playerTop || 0).toBeLessThan(overlayMetrics.viewportHeight);
  });

  test("navigates overlay albums and closes with Escape", async ({ page }) => {
    await openBooklet(page);

    const episodes = await getEpisodes(page);
    await page.locator(".album-tile").first().click();
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");

    await page.locator("#overlay-next").click();
    await expect(page.locator("#overlay-title")).toHaveText(episodes[1].title);

    await page.locator("#overlay-prev").click();
    await expect(page.locator("#overlay-title")).toHaveText(episodes[0].title);

    await page.keyboard.press("Escape");
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "true");
  });

  test("uses an iris transition when opening and closing an episode overlay", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openBooklet(page);

    await page.locator(".album-tile").first().click();
    await expect(page.locator("#mix-overlay")).toHaveClass(/is-iris-opening/);
    await expect(page.locator("#mix-overlay")).toHaveCSS("--iris-tile-x", /px/);
    await expect(page.locator("#mix-overlay")).toHaveCSS("--iris-tile-y", /px/);
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");

    await page.locator("#overlay-close").click();
    await expect(page.locator("#mix-overlay")).toHaveClass(/is-iris-closing/);
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "true");
  });

  test("supports swipe nav between episodes on mobile", async ({ page, isMobile }) => {
    test.skip(!isMobile, "swipe nav only enabled on mobile widths");
    await openBooklet(page);

    const episodes = await getEpisodes(page);
    await page.locator(".album-tile").first().click();
    await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");
    await expect(page.locator("#overlay-title")).toHaveText(episodes[0].title);

    const overlayBox = await page.locator("#mix-overlay").boundingBox();
    if (!overlayBox) throw new Error("overlay not visible");
    const centerY = overlayBox.y + overlayBox.height / 2;
    const startX = overlayBox.x + overlayBox.width - 30;
    const endX = overlayBox.x + 30;

    await page.locator("#mix-overlay").dispatchEvent("touchstart", {
      touches: [{ identifier: 0, clientX: startX, clientY: centerY }],
      changedTouches: [{ identifier: 0, clientX: startX, clientY: centerY }],
    });
    await page.locator("#mix-overlay").dispatchEvent("touchend", {
      touches: [],
      changedTouches: [{ identifier: 0, clientX: endX, clientY: centerY }],
    });

    await expect(page.locator("#overlay-title")).toHaveText(episodes[1].title);

    await page.locator("#mix-overlay").dispatchEvent("touchstart", {
      touches: [{ identifier: 1, clientX: endX, clientY: centerY }],
      changedTouches: [{ identifier: 1, clientX: endX, clientY: centerY }],
    });
    await page.locator("#mix-overlay").dispatchEvent("touchend", {
      touches: [],
      changedTouches: [{ identifier: 1, clientX: startX, clientY: centerY }],
    });

    await expect(page.locator("#overlay-title")).toHaveText(episodes[0].title);
  });
});
