import type { Episode } from "../services/episodes";
import { SITE_TITLE } from "./constants";
import { formatTrackTime, getEpisodeDurationSeconds, getTrackStartSeconds } from "./episode";
import { bindScrobblePlayback } from "./scrobble";
import { escapeHtml } from "./utils";
import { renderTrackMarkers, setWaveform } from "./waveform";

export const getHearthisApiUrl = (episode: Pick<Episode, "hearthis_url">) => {
  if (!episode.hearthis_url) return null;
  try {
    const url = new URL(episode.hearthis_url);
    return `https://api-v2.hearthis.at${url.pathname}`;
  } catch {
    return null;
  }
};

export const fetchHearthisStream = async (apiUrl: string, signal?: AbortSignal) => {
  const response = await fetch(apiUrl, { signal });
  if (!response.ok) throw new Error(`hearthis API returned ${response.status}`);
  const data = (await response.json()) as { duration?: string; stream_url?: string };
  if (typeof data.stream_url !== "string" || !data.stream_url) {
    throw new Error("hearthis stream URL missing");
  }
  return { url: data.stream_url, duration: Number(data.duration) };
};

const renderHearthisEmbed = (container: HTMLElement, episode: Episode) => {
  const { hearthis_id, title } = episode;
  if (!hearthis_id) return false;

  container.innerHTML = `
    <iframe
      class="block h-37.5 w-full border-0"
      scrolling="no"
      src="https://app.hearthis.at/embed/${encodeURIComponent(hearthis_id)}/transparent_black/?hcolor=8c0a17&color=f0e4e4&style=2&block_size=2&block_space=1&background=1&waveform=0&cover=0&autoplay=0&css="
      title="${escapeHtml(title)}"
      allow="autoplay"
      loading="lazy"
      allowtransparency
    ></iframe>
  `;
  return true;
};

const renderHearthisAudioPlayer = async (
  container: HTMLElement,
  episode: Episode,
  apiUrl: string
) => {
  const fallbackDuration = getEpisodeDurationSeconds(episode);

  container.innerHTML = `
    <div class="grid grid-cols-[40px_minmax(0,1fr)] items-center gap-3" data-native-player>
      <button class="flex h-10 w-10 items-center justify-center rounded-full bg-(--primary) font-mono text-[14px] text-(--foreground) shadow-[0_4px_14px_rgba(0,0,0,0.28)] transition-[background,transform] duration-120 hover:scale-105 hover:bg-[color-mix(in_srgb,var(--accent)_85%,black)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--foreground)/70 disabled:cursor-wait disabled:opacity-45" type="button" data-player-toggle disabled aria-label="Play ${escapeHtml(episode.title)}">▶</button>
      <div class="grid gap-1.5">
        <button class="relative h-16 w-full overflow-hidden rounded-[3px] bg-[rgba(0,0,0,0.22)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_5%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--foreground)/70" type="button" data-player-waveform aria-label="Seek ${escapeHtml(episode.title)}">
          <canvas class="pointer-events-none text-[color-mix(in_srgb,var(--accent)_80%,white)] absolute inset-0 block h-full w-full" data-player-waveform-canvas aria-hidden="true"></canvas>
          <span class="absolute inset-0 z-10" data-player-markers>${renderTrackMarkers(episode, fallbackDuration)}</span>
        </button>
        <div class="flex items-center justify-between font-mono text-[9px] text-(--muted-foreground)">
          <span data-player-current>0:00</span>
          <span data-player-duration>${formatTrackTime(fallbackDuration)}</span>
        </div>
      </div>
      <audio class="sr-only" preload="metadata" title="${escapeHtml(episode.title)}"></audio>
    </div>
  `;

  const initialCanvas = container.querySelector<HTMLCanvasElement>("[data-player-waveform-canvas]");
  if (initialCanvas && episode.waveform?.length) setWaveform(initialCanvas, episode.waveform);

  const audio = container.querySelector<HTMLAudioElement>("audio");
  if (!audio) throw new Error("hearthis audio element missing");

  const cues = episode.tracks
    .flatMap((track) => {
      const start = getTrackStartSeconds(track);
      return start !== null && Number.isFinite(start) && start >= 0 ? [{ ...track, start }] : [];
    })
    .sort((a, b) => a.start - b.start);
  let streamDuration = fallbackDuration;
  bindScrobblePlayback(audio, () => {
    const end = Number.isFinite(audio.duration) ? audio.duration : streamDuration;
    for (let index = cues.length - 1; index >= 0; index--) {
      const cue = cues[index];
      if (audio.currentTime >= cue.start) {
        return { ...cue, end: cues[index + 1]?.start ?? end };
      }
    }
    return { artist: SITE_TITLE, title: episode.title, start: 0, end: cues[0]?.start ?? end };
  });

  const fallback = (error: unknown) => {
    if (!container.contains(audio)) return;
    console.warn(`HearThis audio failed for ${episode.id}`, error);
    renderEmbeddedPlayer(container, episode);
  };
  audio.addEventListener("error", () => fallback(audio.error), { once: true });

  try {
    const stream = await fetchHearthisStream(apiUrl);
    if (!container.contains(audio)) return;

    streamDuration =
      Number.isFinite(stream.duration) && stream.duration > 0 ? stream.duration : fallbackDuration;
    audio.src = stream.url;
    const toggle = container.querySelector<HTMLButtonElement>("[data-player-toggle]");
    const duration = container.querySelector<HTMLElement>("[data-player-duration]");
    if (toggle) toggle.disabled = false;
    if (duration) duration.textContent = formatTrackTime(streamDuration);
  } catch (error) {
    fallback(error);
  }
};

const renderEmbeddedPlayer = (container: HTMLElement, episode: Episode) => {
  const { mixcloud, title } = episode;

  if (renderHearthisEmbed(container, episode)) {
    return;
  }

  if (mixcloud) {
    container.innerHTML = `
      <iframe
        class="block h-15 w-full border-0"
        src="https://www.mixcloud.com/widget/iframe/?hide_cover=1&mini=1&light=1&feed=%2F${encodeURIComponent(mixcloud)}%2F"
        title="${escapeHtml(title)}"
        allow="autoplay"
        loading="lazy"
      ></iframe>
    `;
    return;
  }

  container.innerHTML = "";
};

export const renderPlayer = (container: HTMLElement, episode: Episode) => {
  const apiUrl = getHearthisApiUrl(episode);
  if (apiUrl) void renderHearthisAudioPlayer(container, episode, apiUrl);
  else renderEmbeddedPlayer(container, episode);
};
