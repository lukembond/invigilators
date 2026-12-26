import type { MixIndex } from "../services/stats";
import { MIX_FORMAT_NAMES } from "./constants";
import { formatTrackTime, shouldHandleTileClick } from "./episode";
import { fetchHearthisStream } from "./player";
import { bindScrobblePlayback } from "./scrobble";
import { setThemeColour } from "./theme";
import { escapeHtml } from "./utils";

type Mix = MixIndex[number];
type Cue = NonNullable<Mix["tracks"][number]["cue"]>;

const RESULT_LIMIT = 40;

const waitFor = (target: HTMLMediaElement, event: string, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      target.removeEventListener(event, done);
      target.removeEventListener("error", failed);
      signal.removeEventListener("abort", aborted);
    };
    const done = () => {
      cleanup();
      resolve();
    };
    const failed = () => {
      cleanup();
      reject(new Error("audio failed to load"));
    };
    const aborted = () => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    target.addEventListener(event, done, { once: true });
    target.addEventListener("error", failed, { once: true });
    signal.addEventListener("abort", aborted, { once: true });
  });

const initClipPlayer = (dock: HTMLElement) => {
  const audio = dock.querySelector<HTMLAudioElement>("audio");
  const status = dock.querySelector<HTMLElement>("[data-clip-status]");
  const stop = dock.querySelector<HTMLButtonElement>("[data-clip-stop]");
  const close = dock.querySelector<HTMLButtonElement>("[data-clip-close]");
  if (!audio || !status || !stop || !close) return null;

  const streams = new Map<string, string>();
  let controller: AbortController | null = null;
  let active: (Cue & { artist: string; title: string; name: string }) | null = null;
  let timer = 0;
  const updateScrobble = bindScrobblePlayback(audio, () => active);

  const setStatus = (message: string, playing = false) => {
    status.textContent = message;
    stop.hidden = !playing;
    dock.dataset.playing = String(playing);
  };

  const end = (prefix: string) => {
    window.clearTimeout(timer);
    audio.pause();
    if (active) setStatus(`${prefix}: ${active.name}`);
    active = null;
    updateScrobble();
    document.dispatchEvent(new CustomEvent("stats:clip", { detail: null }));
  };

  const scheduleStop = () => {
    window.clearTimeout(timer);
    if (!active || audio.paused) return;
    const remaining = active.end - audio.currentTime;
    if (remaining <= 0) end("Finished");
    else timer = window.setTimeout(scheduleStop, Math.min(remaining, 1) * 1000);
  };

  audio.addEventListener("timeupdate", scheduleStop);
  audio.addEventListener("play", scheduleStop);
  audio.addEventListener("ended", () => active && end("Finished"));
  stop.addEventListener("click", () => {
    controller?.abort();
    end("Stopped");
  });
  close.addEventListener("click", () => {
    controller?.abort();
    end("Stopped");
    dock.hidden = true;
  });

  return async (mix: Mix, trackIndex: number) => {
    const track = mix.tracks[trackIndex];
    const cue = track?.cue as Cue | null;
    if (!mix.apiUrl || !cue) return;

    controller?.abort();
    window.clearTimeout(timer);
    audio.pause();
    active = null;
    updateScrobble();
    const request = new AbortController();
    controller = request;
    const name = `${track.artist} – ${track.title} (${mix.title}, ${formatTrackTime(cue.start)})`;
    dock.hidden = false;
    setStatus(`Loading: ${name}`);
    document.dispatchEvent(new CustomEvent("stats:clip", { detail: { mix, trackIndex } }));

    try {
      let url = streams.get(mix.apiUrl);
      if (!url) {
        url = (await fetchHearthisStream(mix.apiUrl, request.signal)).url;
        streams.set(mix.apiUrl, url);
      }
      if (audio.src !== url) {
        audio.src = url;
        await waitFor(audio, "loadedmetadata", request.signal);
      }
      if (Math.abs(audio.currentTime - cue.start) > 0.25) {
        const seeked = waitFor(audio, "seeked", request.signal);
        audio.currentTime = cue.start;
        await seeked;
      }
      if (request.signal.aborted) return;
      active = { ...cue, artist: track.artist, title: track.title, name };
      await audio.play();
      if (request.signal.aborted) return;
      setStatus(`Playing: ${name}`, true);
      scheduleStop();
    } catch (error) {
      if (request.signal.aborted) return;
      active = null;
      updateScrobble();
      console.error(error);
      setStatus(`Couldn't play ${track.title}. Try the full mix instead.`);
      document.dispatchEvent(new CustomEvent("stats:clip", { detail: null }));
    }
  };
};

const normalise = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();

const renderResults = (
  container: HTMLElement,
  summary: HTMLElement,
  mixes: MixIndex,
  query: string,
  series: string
) => {
  const terms = normalise(query).split(" ").filter(Boolean);
  if (!terms.length) {
    container.innerHTML = "";
    summary.textContent = "Type an artist, title or label to dig through every cue sheet.";
    return;
  }

  const results = mixes.flatMap((mix, mixIndex) =>
    !series || mix.type === series
      ? mix.tracks.flatMap((track, trackIndex) => {
          const haystack = normalise(`${track.artist} ${track.title} ${track.label}`);
          return terms.every((term) => haystack.includes(term))
            ? [{ mix, mixIndex, track, trackIndex }]
            : [];
        })
      : []
  );

  summary.textContent = results.length
    ? `${results.length} ${results.length === 1 ? "appearance" : "appearances"}${
        results.length > RESULT_LIMIT ? `, showing the first ${RESULT_LIMIT}` : ""
      }.`
    : "No matching tracks in this selection.";

  container.innerHTML = results
    .slice(0, RESULT_LIMIT)
    .map(({ mix, mixIndex, track, trackIndex }) => {
      const play = track.cue
        ? `<button class="stats-play shrink-0 cursor-pointer rounded-full border border-(--accent) bg-transparent px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-(--foreground) transition-colors hover:bg-(--accent) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--foreground)" type="button" data-play-mix="${mixIndex}" data-play-track="${trackIndex}" aria-label="Play ${escapeHtml(track.title)} from ${escapeHtml(mix.title)}">▶ Play track <span class="text-(--muted-foreground)">${formatTrackTime(track.cue.end - track.cue.start)}</span></button>`
        : `<span class="shrink-0 font-mono text-[10px] uppercase tracking-[0.12em] text-(--muted-foreground)">No set timings available</span>`;
      return `<li class="flex items-center gap-4 border-b border-(--border) py-3 max-[560px]:flex-wrap">
        <span class="w-14 shrink-0 font-mono text-[10px] text-(--muted-foreground)">${escapeHtml(mix.code)}<br />#${trackIndex + 1}</span>
        <span class="min-w-0 flex-1">
          <strong class="block truncate text-sm">${escapeHtml(track.artist)} – ${escapeHtml(track.title)}</strong>
          <span class="block truncate font-mono text-[10px] text-(--muted-foreground)">${escapeHtml(track.label || "Unknown label")} · <a class="text-(--foreground) underline decoration-(--accent) underline-offset-2 hover:text-(--accent)" href="${escapeHtml(mix.path)}" data-mix-id="${escapeHtml(mix.id)}" data-mix-track="${trackIndex}">${escapeHtml(mix.title)}</a></span>
        </span>
        ${play}
      </li>`;
    })
    .join("");
};

const initBarcode = (barcode: HTMLElement, mixes: MixIndex) => {
  const readout = barcode.querySelector<HTMLElement>("[data-barcode-readout]");
  const defaultReadout = readout?.textContent ?? "";
  const blocks = () =>
    [...barcode.querySelectorAll<HTMLButtonElement>("[data-play-mix]")].filter(
      (block) => !block.closest<HTMLElement>("[hidden]")
    );

  const describe = (block: HTMLElement) => {
    const mix = mixes[Number(block.dataset.playMix)];
    const track = mix?.tracks[Number(block.dataset.playTrack)];
    if (!mix || !track?.cue || !readout) return;
    readout.textContent = `${mix.code} · ${formatTrackTime(track.cue.start)} · ${track.artist} – ${track.title} · ${formatTrackTime(track.cue.end - track.cue.start)}`;
  };

  barcode.addEventListener("pointerover", (event) => {
    const block = (event.target as HTMLElement).closest<HTMLElement>("[data-play-mix]");
    if (block) describe(block);
  });
  barcode.addEventListener("pointerleave", () => {
    if (readout && !barcode.contains(document.activeElement)) readout.textContent = defaultReadout;
  });
  barcode.addEventListener("focusin", (event) => {
    const block = (event.target as HTMLElement).closest<HTMLElement>("[data-play-mix]");
    if (!block) return;
    for (const other of blocks()) other.tabIndex = other === block ? 0 : -1;
    describe(block);
  });

  // Arrow keys move along a mix and between mixes so the barcode stays a single tab stop.
  barcode.addEventListener("keydown", (event) => {
    const block = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-play-mix]");
    if (!block) return;
    const visible = blocks();
    const row = block.closest<HTMLElement>("[data-barcode-row]");
    const rows = [
      ...new Set(visible.map((item) => item.closest<HTMLElement>("[data-barcode-row]"))),
    ];
    const inRow = visible.filter((item) => item.closest("[data-barcode-row]") === row);
    let next: HTMLButtonElement | undefined;
    if (event.key === "ArrowRight") next = inRow[inRow.indexOf(block) + 1];
    if (event.key === "ArrowLeft") next = inRow[inRow.indexOf(block) - 1];
    if (event.key === "Home") next = inRow[0];
    if (event.key === "End") next = inRow[inRow.length - 1];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const target = rows[rows.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)];
      const left = block.getBoundingClientRect().left;
      next = visible
        .filter((item) => item.closest("[data-barcode-row]") === target)
        .reduce<HTMLButtonElement | undefined>(
          (best, item) =>
            !best ||
            Math.abs(item.getBoundingClientRect().left - left) <
              Math.abs(best.getBoundingClientRect().left - left)
              ? item
              : best,
          undefined
        );
    }
    if (!next) return;
    event.preventDefault();
    next.focus();
  });

  return () => {
    const visible = blocks();
    const current = visible.find((block) => block.tabIndex === 0) ?? visible[0];
    for (const block of barcode.querySelectorAll<HTMLButtonElement>("[data-play-mix]")) {
      block.tabIndex = block === current ? 0 : -1;
    }
  };
};

const initMixView = (dialog: HTMLDialogElement, mixes: MixIndex, dock: HTMLElement | null) => {
  const part = <T extends HTMLElement>(name: string) =>
    dialog.querySelector<T>(`[data-mix-${name}]`);
  const cover = part<HTMLImageElement>("cover");
  const eyebrow = part("eyebrow");
  const title = part("title");
  const metaField = (name: "location" | "date" | "length") =>
    dialog.querySelector<HTMLElement>(`[data-mix-meta="${name}"]`);
  const location = metaField("location");
  const date = metaField("date");
  const length = metaField("length");
  const format = part("format");
  const formatLabel = part("format-label");
  const description = part("description");
  const count = part("count");
  const tracks = part("tracks");
  const timing = part("timing");
  const full = part<HTMLAnchorElement>("full");
  const scroller = part("scroll");
  const dockHome = dock?.parentElement;
  let opener: HTMLElement | null = null;

  dialog.addEventListener("close", () => {
    // The dock lives in the dialog while it is open so it stays usable above the modal backdrop.
    if (dock && dockHome) dockHome.append(dock);
    opener?.focus({ preventScroll: true });
    opener = null;
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  part("close")?.addEventListener("click", () => dialog.close());

  return (id: string, trackIndex: number | null, from: HTMLElement | null) => {
    const mixIndex = mixes.findIndex((mix) => mix.id === id);
    const mix = mixes[mixIndex];
    if (!mix) return false;

    opener = from;
    setThemeColour(mix.colour ?? undefined);
    if (cover) {
      cover.src = sitePath(mix.image);
      cover.alt = mix.title;
    }
    if (eyebrow) eyebrow.textContent = `${mix.code} · ${mix.series}`;
    if (title) title.textContent = mix.title;
    if (location) location.textContent = mix.location;
    if (date) date.textContent = mix.date;
    if (length) length.textContent = mix.length;
    if (format) {
      format.dataset.format = mix.format ?? "";
      format.hidden = !mix.format;
      if (mix.format)
        format.setAttribute("aria-label", `Mix format: ${MIX_FORMAT_NAMES[mix.format]}`);
    }
    if (formatLabel) formatLabel.textContent = mix.format ? MIX_FORMAT_NAMES[mix.format] : "";
    if (description) description.textContent = mix.description;
    if (count) count.textContent = `Tracklist · ${mix.tracks.length} tracks`;
    const playable = mix.tracks.filter(({ cue }) => cue).length;
    if (timing) {
      timing.textContent = playable
        ? `${playable} of ${mix.tracks.length} tracks playable`
        : "No set timings available";
    }
    if (full) full.href = sitePath(mix.path);
    if (tracks) {
      tracks.innerHTML = mix.tracks
        .map((track, index) => {
          const play = track.cue
            ? `<button class="stats-play min-w-17 shrink-0 cursor-pointer rounded-full border border-(--accent) bg-transparent px-2.5 py-1 text-center font-mono tabular-nums text-[10px] uppercase tracking-[0.12em] text-(--foreground) transition-colors hover:bg-(--accent) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--foreground)" type="button" data-play-mix="${mixIndex}" data-play-track="${index}" aria-label="Play ${escapeHtml(track.title)}">▶ ${formatTrackTime(track.cue.end - track.cue.start)}</button>`
            : "";
          return `<li class="flex items-center gap-3 rounded-sm px-2 py-2" data-mix-row="${index}"${
            index === trackIndex ? ' data-highlight="true" aria-current="true"' : ""
          }>
            <span class="w-6 shrink-0 font-mono text-[10px] text-(--muted-foreground)">${String(index + 1).padStart(2, "0")}</span>
            <span class="min-w-0 flex-1">
              <strong class="block truncate text-xs font-medium">${escapeHtml(track.title)}</strong>
              <span class="block truncate text-[11px] text-(--muted-foreground)">${escapeHtml(track.artist)}${
                track.label
                  ? ` · <span class="font-mono text-[9px]">${escapeHtml(track.label)}</span>`
                  : ""
              }</span>
            </span>
            ${play}
          </li>`;
        })
        .join("");
    }

    if (dock) dialog.append(dock);
    if (!dialog.open) dialog.showModal();
    const highlight = tracks?.querySelector<HTMLElement>('[data-highlight="true"]');
    if (scroller) {
      scroller.scrollTop = highlight
        ? highlight.offsetTop - scroller.offsetTop - scroller.clientHeight / 3
        : 0;
    }
    return true;
  };
};

export const initStats = () => {
  const root = document.getElementById("stats-app");
  const data = document.getElementById("stats-mixes");
  if (!root || !data?.textContent) return;

  const mixes = JSON.parse(data.textContent) as MixIndex;
  const filter = root.querySelector<HTMLElement>("[data-series-filter]");
  const search = root.querySelector<HTMLInputElement>("[data-track-search]");
  const results = root.querySelector<HTMLElement>("[data-track-results]");
  const summary = root.querySelector<HTMLElement>("[data-track-summary]");
  const barcode = root.querySelector<HTMLElement>("[data-barcode]");
  const dock = root.querySelector<HTMLElement>("[data-clip-dock]");
  const play = dock ? initClipPlayer(dock) : null;
  const resetBarcode = barcode ? initBarcode(barcode, mixes) : null;
  const mixView = root.querySelector<HTMLDialogElement>("[data-mix-view]");
  const openMix = mixView ? initMixView(mixView, mixes, dock) : null;
  let nowPlaying: { mix: Mix; trackIndex: number } | null = null;
  const known = new Set(
    [...root.querySelectorAll<HTMLInputElement>("[data-series-filter] input")].map(
      (input) => input.value
    )
  );
  let series = "";

  const refreshResults = () => {
    if (search && results && summary) renderResults(results, summary, mixes, search.value, series);
    markPlaying();
  };

  const applySeries = (next: string, updateUrl = true) => {
    series = known.has(next) ? next : "";
    for (const input of filter?.querySelectorAll<HTMLInputElement>("input") ?? []) {
      input.checked = input.value === series;
    }
    for (const element of root.querySelectorAll<HTMLElement>("[data-series]")) {
      element.hidden = element.dataset.series !== series;
    }
    for (const element of root.querySelectorAll<HTMLElement>("[data-type]")) {
      element.hidden = Boolean(series) && element.dataset.type !== series;
    }
    const columns = [...root.querySelectorAll<HTMLElement>("[data-year-column]")];
    const filled = columns.map((column) =>
      Boolean(column.querySelector("[data-type]:not([hidden])"))
    );
    const firstFilled = filled.indexOf(true);
    const lastFilled = filled.lastIndexOf(true);
    columns.forEach((column, index) => {
      column.dataset.empty = String(!filled[index]);
      column.hidden = index < firstFilled || index > lastFilled;
    });
    resetBarcode?.();
    refreshResults();
    if (updateUrl) {
      const url = new URL(window.location.href);
      if (series) url.searchParams.set("series", series);
      else url.searchParams.delete("series");
      window.history.replaceState(window.history.state, "", url);
    }
  };

  filter?.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.name === "series") applySeries(input.value);
  });
  search?.addEventListener("input", refreshResults);

  root.addEventListener("click", (event) => {
    const link = (event.target as HTMLElement).closest<HTMLElement>("[data-mix-id]");
    if (link && openMix && shouldHandleTileClick(event)) {
      const track = link.dataset.mixTrack;
      if (openMix(link.dataset.mixId ?? "", track ? Number(track) : null, link)) {
        event.preventDefault();
        markPlaying();
      }
      return;
    }
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-play-mix]");
    if (!button || !play) return;
    const mix = mixes[Number(button.dataset.playMix)];
    if (mix) void play(mix, Number(button.dataset.playTrack));
  });

  const markPlaying = () => {
    const mixIndex = nowPlaying ? String(mixes.indexOf(nowPlaying.mix)) : null;
    for (const button of root.querySelectorAll<HTMLElement>("[data-play-mix]")) {
      const playing =
        button.dataset.playMix === mixIndex &&
        button.dataset.playTrack === String(nowPlaying?.trackIndex);
      if (playing) button.dataset.playing = "true";
      else delete button.dataset.playing;
    }
  };

  document.addEventListener("stats:clip", (event) => {
    nowPlaying = (event as CustomEvent<{ mix: Mix; trackIndex: number } | null>).detail;
    markPlaying();
  });

  applySeries(new URLSearchParams(window.location.search).get("series") ?? "", false);
};

/** Only allow same-site paths from the embedded data into URL attributes. */
function sitePath(value: string) {
  if (!value.startsWith("/") || value.startsWith("//")) return "#";
  return value.split("/").map(encodeURIComponent).join("/");
}
