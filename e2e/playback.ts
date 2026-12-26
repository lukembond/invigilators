import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { ModuleKind, transpileModule } from "typescript";

export const routeSilentAudio = async (page: Page, url: string, seconds: number) => {
  const rate = 8000;
  const bytes = Math.ceil(seconds) * rate;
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

  await page.route(url, (route) => {
    const range = route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), wave.length - 1) : wave.length - 1;
    return route.fulfill({
      status: range ? 206 : 200,
      contentType: "audio/wav",
      headers: {
        "accept-ranges": "bytes",
        ...(range ? { "content-range": `bytes ${start}-${end}/${wave.length}` } : {}),
      },
      body: wave.subarray(start, end + 1),
    });
  });
};

const connectorSource = readFileSync("integrations/web-scrobbler/invigilators.ts", "utf8");

export const readScrobbler = async (page: Page) => {
  // Run the shipped connector against the page with a stand-in for the extension's API.
  const { outputText } = transpileModule(connectorSource, {
    compilerOptions: { module: ModuleKind.CommonJS },
  });
  await page.addScriptTag({ content: `(() => {
    const exports = {};
    const Connector = {};
    ${outputText}
    window.readScrobbler = () => ({
      watching: Boolean(document.querySelector(Connector.playerSelector)),
      playing: Connector.isPlaying(),
      track: Connector.getTrackInfo(),
    });
  })();` });
  return () => page.evaluate("window.readScrobbler()");
};
