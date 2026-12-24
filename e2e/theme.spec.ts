import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const coverColour = (id: string): string =>
  JSON.parse(readFileSync(`src/content/episodes/${id}.json`, "utf-8")).cover_colour;

const toRgb = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
};

const theme = (page: Page) =>
  page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--theme").trim()
  );

test("fades to the episode cover colour and keeps it on other pages", async ({ page }) => {
  const first = coverColour("ah036");
  const second = coverColour("ah035");
  expect(first).toMatch(/^#[0-9a-f]{6}$/i);

  await page.addInitScript(() => {
    const w = window as unknown as { themeFades: number };
    w.themeFades = 0;
    document.addEventListener("transitionrun", (event) => {
      if (event.target === document.documentElement && event.propertyName === "--theme")
        w.themeFades++;
    });
  });
  await page.goto("/episodes/ah036");
  await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");
  // The colour eases in through a CSS transition rather than snapping to the cover colour.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { themeFades: number }).themeFades))
    .toBeGreaterThan(0);
  await expect.poll(() => theme(page), { timeout: 8_000 }).toBe(toRgb(first));

  await page.locator("#overlay-next").click();
  await expect(page).toHaveURL(/\/episodes\/ah035$/);
  await expect.poll(() => theme(page), { timeout: 8_000 }).toBe(toRgb(second));

  for (const path of ["/stats/", "/shop/", "/"]) {
    await page.goto(path);
    expect(await theme(page)).toBe(toRgb(second));
  }
});

test("fades to a mix's cover colour when it opens in the stats quick view", async ({ page }) => {
  await page.goto("/stats/");
  const cover = page.getByRole("list", { name: "Mixes by year" }).getByRole("link").first();
  const id = (await cover.getAttribute("href"))!.split("/").filter(Boolean).pop()!;
  const colour = coverColour(id);
  await cover.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect.poll(() => theme(page), { timeout: 8_000 }).toBe(toRgb(colour));

  await page.reload();
  expect(await theme(page)).toBe(toRgb(colour));
});

test("switches colour instantly when motion is reduced", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/episodes/ah036");
  await expect(page.locator("#mix-overlay")).toHaveAttribute("aria-hidden", "false");
  expect(await theme(page)).toBe(toRgb(coverColour("ah036")));
});
