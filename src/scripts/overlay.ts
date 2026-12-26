import type { Episode } from "../services/episodes";
import {
  EPISODE_PAGE_TRANSITION_IN_MS,
  EPISODE_PAGE_TRANSITION_OUT_MS,
  MIX_FORMAT_NAMES,
  OVERLAY_IRIS_CLOSE_MS,
  OVERLAY_IRIS_OPEN_MS,
  OVERLAY_TRANSITION_MS,
  SITE_TITLE,
  SWIPE_NAV_MAX_WIDTH_PX,
  SWIPE_NAV_THRESHOLD_PX,
} from "./constants";
import {
  formatTrackTime,
  getEpisodeBackgroundImage,
  getEpisodeBackgroundVideo,
  getEpisodeDurationSeconds,
  getEpisodeIdFromPath,
  getEpisodeImage,
  getEpisodePath,
  getEpisodeTitle,
  getTrackDurationSeconds,
  getTrackStartSeconds,
  preloadEpisodeImages,
  shouldHandleTileClick,
} from "./episode";
import { showBooklet } from "./landing";
import { renderPlayer } from "./player";
import { setThemeColour } from "./theme";
import type { EpisodeTransitionDirection, HistoryUpdate } from "./types";
import { escapeHtml, prefersReducedMotion } from "./utils";
import { setWaveformProgress } from "./waveform";

const getStatsReferrer = () => {
  if (!document.referrer || !getEpisodeIdFromPath()) return null;
  try {
    const referrer = new URL(document.referrer);
    const fromStats =
      referrer.origin === window.location.origin && /^\/stats\/?$/.test(referrer.pathname);
    return fromStats ? referrer.href : null;
  } catch {
    return null;
  }
};

export const initAlbumOverlay = () => {
  const overlay = document.getElementById("mix-overlay");
  const closeButton = document.getElementById("overlay-close");
  const prevButton = document.getElementById("overlay-prev") as HTMLButtonElement | null;
  const nextButton = document.getElementById("overlay-next") as HTMLButtonElement | null;
  const counter = document.getElementById("overlay-counter");
  const navTitle = document.getElementById("overlay-nav-title");
  const image = document.getElementById("overlay-image") as HTMLImageElement | null;
  const title = document.getElementById("overlay-title");
  const date = document.getElementById("overlay-date");
  const location = document.getElementById("overlay-location");
  const length = document.getElementById("overlay-length");
  const mixFormat = document.getElementById("overlay-format");
  const mixFormatLabel = document.getElementById("overlay-format-label");
  const description = document.getElementById("overlay-description");
  const player = document.getElementById("overlay-player");
  const tracks = document.getElementById("overlay-tracks");
  const trackPanel = document.getElementById("overlay-track-panel");
  const backgroundVideo = document.querySelector<HTMLVideoElement>("#overlay-background-video");
  const trackCount = document.getElementById("overlay-track-count");
  const detailBody = overlay?.querySelector<HTMLElement>(".mix-detail-body");
  let currentIndex = -1;
  let closeTimer: number | undefined;
  let pageTransitionTimer: number | undefined;
  let isPageTransitioning = false;
  let isTracklistHidden = false;
  let backgroundPlayback: AbortController | undefined;
  const returnTo = getStatsReferrer();

  if (
    !overlay ||
    !closeButton ||
    !prevButton ||
    !nextButton ||
    !counter ||
    !navTitle ||
    !image ||
    !title ||
    !date ||
    !location ||
    !length ||
    !mixFormat ||
    !mixFormatLabel ||
    !description ||
    !player ||
    !tracks ||
    !trackPanel ||
    !backgroundVideo ||
    !trackCount ||
    !detailBody
  ) {
    return;
  }

  const clearEpisodePageTransition = () => {
    detailBody.classList.remove(
      "episode-page-transition",
      "episode-page-transition--next",
      "episode-page-transition--prev",
      "episode-page-transition--out",
      "episode-page-transition--in"
    );
  };

  const updateEpisodeHistory = (episode: Episode, updateUrl: HistoryUpdate) => {
    document.title = getEpisodeTitle(episode);
    if (!updateUrl) return;
    window.history[updateUrl === "push" ? "pushState" : "replaceState"](
      { episodeId: episode.id },
      getEpisodeTitle(episode),
      getEpisodePath(episode)
    );
  };

  const setTracklistVisibility = (hidden: boolean) => {
    isTracklistHidden = hidden;
    trackPanel.classList.toggle("is-tracklist-hidden", hidden);
  };

  const backgroundMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const stopBackgroundVideo = () => {
    if (!backgroundPlayback) return;
    backgroundPlayback.abort();
    backgroundPlayback = undefined;
    backgroundVideo.hidden = true;
    backgroundVideo.pause();
    backgroundVideo.removeAttribute("src");
    backgroundVideo.load();
  };

  const playBackgroundVideo = (episode: Episode) => {
    stopBackgroundVideo();
    const src = getEpisodeBackgroundVideo(episode);
    if (!src || backgroundMotion.matches) return;

    const playback = new AbortController();
    backgroundPlayback = playback;
    const onFailure = (error: unknown) => {
      if (playback.signal.aborted) return;
      console.warn(`Episode background video could not play: ${src}`, error);
      stopBackgroundVideo();
    };

    backgroundVideo.addEventListener("error", () => onFailure(backgroundVideo.error), {
      signal: playback.signal,
      once: true,
    });
    backgroundVideo.muted = true;
    backgroundVideo.src = src;
    void backgroundVideo.play().then(() => {
      if (!playback.signal.aborted) backgroundVideo.hidden = false;
    }, onFailure);
  };

  backgroundMotion.addEventListener("change", () => {
    if (overlay.getAttribute("aria-hidden") === "false") {
      playBackgroundVideo(window.episodes[currentIndex]);
    }
  });

  const renderEpisode = (episode: Episode, index: number) => {
    currentIndex = index;
    setThemeColour(episode.cover_colour);
    image.src = getEpisodeImage(episode);
    image.alt = episode.title;
    title.textContent = episode.title;
    navTitle.textContent = episode.title;
    counter.textContent = `${index + 1} / ${window.episodes.length}`;
    date.textContent = episode.date;
    location.textContent = episode.location;
    length.textContent = episode.length;
    mixFormat.dataset.format = episode.format ?? "";
    mixFormat.hidden = episode.format === undefined;
    if (episode.format) {
      const name = MIX_FORMAT_NAMES[episode.format];
      mixFormatLabel.textContent = name;
      mixFormat.setAttribute("aria-label", `Mix format: ${name}`);
    }
    description.textContent = episode.description;
    trackCount.textContent = `Tracklist - ${episode.tracks.length} tracks`;
    trackPanel.style.backgroundImage = `url(${JSON.stringify(getEpisodeBackgroundImage(episode))})`;
    playBackgroundVideo(episode);
    prevButton.disabled = index <= 0;
    nextButton.disabled = index >= window.episodes.length - 1;
    overlay.scrollTop = 0;
    tracks.scrollTop = 0;
    tracks.innerHTML = episode.tracks
      .map((track, trackIndex) => {
        const startSeconds = getTrackStartSeconds(track);
        const durationSeconds = getTrackDurationSeconds(episode, trackIndex);
        const seekable = startSeconds !== null;
        const element = seekable ? "button" : "div";
        const startAttributes = seekable
          ? ` type="button" data-start-seconds="${startSeconds}" aria-label="Play ${escapeHtml(track.title)} at ${formatTrackTime(startSeconds)}"`
          : "";
        const seekableClasses = seekable ? " group cursor-pointer" : "";
        const numberCell = seekable
          ? `<span class="relative inline-flex items-center font-mono text-[10px] font-normal text-(--muted-foreground)">
              <span class="track-number tabular-nums transition-opacity duration-120 group-hover:opacity-0 group-focus-visible:opacity-0 group-aria-current:opacity-0">${String(track.n).padStart(2, "0")}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true" class="track-play-icon pointer-events-none absolute left-0 top-1/2 size-3 -translate-y-1/2 fill-(--accent) opacity-0 transition-opacity duration-120 group-hover:opacity-100 group-focus-visible:opacity-100 group-aria-current:opacity-100"><path d="M8 5v14l11-7z"></path></svg>
              <svg viewBox="0 0 24 24" aria-hidden="true" class="track-pause-icon pointer-events-none absolute left-0 top-1/2 size-3 -translate-y-1/2 fill-(--accent) opacity-0 transition-opacity duration-120 group-hover:opacity-100 group-focus-visible:opacity-100"><path d="M7 5h3v14H7zM14 5h3v14h-3z"></path></svg>
            </span>`
          : `<span class="font-mono text-[10px] font-normal text-(--muted-foreground)">${String(track.n).padStart(2, "0")}</span>`;

        return `
          <${element}${startAttributes} class="track-row grid h-10.5 w-full grid-cols-[32px_minmax(0,1fr)_minmax(0,1fr)_120px_58px] items-center gap-3 border-0 border-b border-(--border) bg-transparent px-8 text-left transition-colors duration-120 aria-current:bg-(--primary)/20 aria-current:shadow-[inset_3px_0_0_var(--accent)] hover:bg-(--primary)/7 focus-visible:bg-(--primary)/12 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--foreground)/70 max-[900px]:grid-cols-[32px_minmax(0,1fr)_minmax(0,1fr)_80px_50px] max-[700px]:h-auto max-[700px]:min-h-13 max-[700px]:grid-cols-[32px_minmax(0,1fr)_50px] max-[700px]:py-2.25${seekableClasses}">
            ${numberCell}
            <span class="contents max-[700px]:flex max-[700px]:min-w-0 max-[700px]:flex-col max-[700px]:gap-0.5">
              <strong class="overflow-hidden text-ellipsis whitespace-nowrap text-xs font-medium tracking-[0.03em] text-(--foreground)">${escapeHtml(track.title)}</strong>
              <em class="overflow-hidden text-ellipsis whitespace-nowrap text-xs font-light not-italic text-(--muted-foreground)">${escapeHtml(track.artist)}</em>
            </span>
            <small class="overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[9px] text-(--muted-foreground)/70 max-[700px]:hidden">${escapeHtml(track.label || "-")}</small>
            <b class="text-right font-mono text-[10px] font-normal text-(--accent)">${formatTrackTime(durationSeconds)}</b>
          </${element}>
        `;
      })
      .join("");

    player.querySelector("audio")?.pause();
    renderPlayer(player, episode);
  };

  const closeOverlay = (updateUrl = true) => {
    if (updateUrl && returnTo) {
      // Landed here from Stats, so closing goes back there (restoring its scroll) not to the list.
      if (window.history.length > 1) window.history.back();
      else window.location.assign(returnTo);
      return;
    }
    const tile = document.querySelector<HTMLElement>(`.album-tile[data-index="${currentIndex}"]`);
    player.querySelector("audio")?.pause();
    overlay.setAttribute("aria-hidden", "true");
    stopBackgroundVideo();
    document.body.classList.remove("overlay-open");
    clearEpisodePageTransition();
    isPageTransitioning = false;
    window.clearTimeout(pageTransitionTimer);
    if (updateUrl && window.location.pathname !== "/") {
      window.history.replaceState({ episodeId: null }, SITE_TITLE, "/");
    }
    document.title = SITE_TITLE;
    window.clearTimeout(closeTimer);

    const useIris = tile && !prefersReducedMotion();
    if (useIris) {
      const rect = tile.getBoundingClientRect();
      overlay.style.setProperty("--iris-tile-x", `${rect.left + rect.width / 2}px`);
      overlay.style.setProperty("--iris-tile-y", `${rect.top + rect.height / 2}px`);
      overlay.classList.remove("is-open", "is-iris-opening");
      overlay.classList.add("is-iris-closing");
    } else {
      overlay.classList.remove("is-open");
    }

    closeTimer = window.setTimeout(
      () => {
        overlay.classList.remove("is-iris-closing");
        overlay.classList.add("hidden");
        player.innerHTML = "";
        tile?.focus();
      },
      useIris ? OVERLAY_IRIS_CLOSE_MS : OVERLAY_TRANSITION_MS
    );
  };

  const openOverlay = (
    episode: Episode,
    index: number,
    updateUrl: HistoryUpdate = false,
    origin?: HTMLElement
  ) => {
    renderEpisode(episode, index);
    updateEpisodeHistory(episode, updateUrl);
    window.clearTimeout(closeTimer);
    window.clearTimeout(pageTransitionTimer);
    clearEpisodePageTransition();
    isPageTransitioning = false;
    overlay.classList.remove("hidden", "is-iris-closing");
    overlay.setAttribute("aria-hidden", "false");
    document.body.classList.add("overlay-open");

    const useIris = origin && !prefersReducedMotion();
    if (useIris) {
      const rect = origin.getBoundingClientRect();
      overlay.style.setProperty("--iris-tile-x", `${rect.left + rect.width / 2}px`);
      overlay.style.setProperty("--iris-tile-y", `${rect.top + rect.height / 2}px`);
      overlay.classList.add("is-open", "is-iris-opening");
      window.setTimeout(() => {
        overlay.classList.remove("is-iris-opening");
      }, OVERLAY_IRIS_OPEN_MS);
    } else {
      window.requestAnimationFrame(() => overlay.classList.add("is-open"));
    }
    closeButton.focus();
  };

  const transitionToEpisode = async (
    episode: Episode,
    index: number,
    updateUrl: HistoryUpdate,
    direction: EpisodeTransitionDirection
  ) => {
    if (isPageTransitioning || prefersReducedMotion()) {
      openOverlay(episode, index, updateUrl);
      return;
    }

    isPageTransitioning = true;
    prevButton.disabled = true;
    nextButton.disabled = true;
    await preloadEpisodeImages(episode);

    if (!isPageTransitioning) return;

    clearEpisodePageTransition();
    detailBody.classList.add(
      "episode-page-transition",
      `episode-page-transition--${direction}`,
      "episode-page-transition--out"
    );
    window.clearTimeout(pageTransitionTimer);
    pageTransitionTimer = window.setTimeout(() => {
      renderEpisode(episode, index);
      updateEpisodeHistory(episode, updateUrl);
      detailBody.classList.remove("episode-page-transition--out");
      detailBody.classList.add("episode-page-transition--in");
      closeButton.focus();
      pageTransitionTimer = window.setTimeout(() => {
        clearEpisodePageTransition();
        isPageTransitioning = false;
      }, EPISODE_PAGE_TRANSITION_IN_MS);
    }, EPISODE_PAGE_TRANSITION_OUT_MS);
  };

  const openByIndex = (
    index: number,
    updateUrl: HistoryUpdate = false,
    direction?: EpisodeTransitionDirection,
    origin?: HTMLElement
  ) => {
    const episode = window.episodes[index];
    if (!episode) return;
    if (direction && overlay.classList.contains("is-open")) {
      transitionToEpisode(episode, index, updateUrl, direction);
      return;
    }
    openOverlay(episode, index, updateUrl, origin);
  };

  const openById = (episodeId: string | null, updateUrl: HistoryUpdate = false) => {
    if (!episodeId) return;
    const index = window.episodes.findIndex((episode) => episode.id === episodeId);
    if (index >= 0) {
      showBooklet(false);
      openByIndex(index, updateUrl);
    }
  };

  document.querySelectorAll(".album-tile").forEach((tile) => {
    tile.addEventListener("click", (event) => {
      if (!shouldHandleTileClick(event as MouseEvent)) return;
      event.preventDefault();
      const tileEl = tile as HTMLElement;
      const index = Number(tileEl.dataset.index);
      openByIndex(index, "push", undefined, tileEl);
    });
  });

  if (returnTo) closeButton.setAttribute("aria-label", "Back to stats");
  closeButton.addEventListener("click", () => closeOverlay());
  prevButton.addEventListener("click", () => openByIndex(currentIndex - 1, "replace", "prev"));
  nextButton.addEventListener("click", () => openByIndex(currentIndex + 1, "replace", "next"));

  const updatePlayerProgress = (audio: HTMLAudioElement) => {
    const duration =
      audio.duration || getEpisodeDurationSeconds(window.episodes[currentIndex]) || 0;
    const ratio = duration > 0 ? Math.min(1, Math.max(0, audio.currentTime / duration)) : 0;
    const canvas = player.querySelector<HTMLCanvasElement>("[data-player-waveform-canvas]");
    if (canvas) setWaveformProgress(canvas, ratio);
    const current = player.querySelector<HTMLElement>("[data-player-current]");
    if (current) current.textContent = formatTrackTime(audio.currentTime);
  };

  const updateActiveTrackForTime = (currentTime: number) => {
    const rows = Array.from(tracks.querySelectorAll<HTMLElement>("[data-start-seconds]")).sort(
      (a, b) => Number(a.dataset.startSeconds) - Number(b.dataset.startSeconds)
    );
    let activeRow: HTMLElement | null = null;
    for (const row of rows) {
      if (Number(row.dataset.startSeconds) <= currentTime) activeRow = row;
    }
    rows.forEach((row) => {
      if (row === activeRow) {
        row.setAttribute("aria-current", "true");
      } else {
        row.removeAttribute("aria-current");
      }
    });
  };

  const updatePlayingTrack = (audio: HTMLAudioElement) => {
    tracks.querySelectorAll<HTMLElement>("[data-start-seconds]").forEach((row) => {
      const isPlaying = row.getAttribute("aria-current") === "true" && !audio.paused;
      if (isPlaying) row.setAttribute("data-playing", "true");
      else row.removeAttribute("data-playing");
    });
  };

  player.addEventListener("click", async (event) => {
    const target = event.target as HTMLElement | null;
    const audio = player.querySelector<HTMLAudioElement>("audio");
    if (!audio || !audio.src) return;

    if (target?.closest("[data-player-toggle]")) {
      try {
        if (audio.paused) {
          await audio.play();
        } else {
          audio.pause();
        }
      } catch {
        audio.focus();
      }
      return;
    }

    const waveform = target?.closest<HTMLElement>("[data-player-waveform]");
    if (!waveform) return;
    const rect = waveform.getBoundingClientRect();
    const clickX = "clientX" in event ? event.clientX : rect.left;
    const duration =
      audio.duration || getEpisodeDurationSeconds(window.episodes[currentIndex]) || 0;
    if (duration <= 0 || rect.width <= 0) return;
    audio.currentTime = Math.min(
      duration,
      Math.max(0, ((clickX - rect.left) / rect.width) * duration)
    );
    updatePlayerProgress(audio);
    updateActiveTrackForTime(audio.currentTime);
  });

  player.addEventListener(
    "play",
    (event) => {
      const toggle = player.querySelector<HTMLElement>("[data-player-toggle]");
      if (toggle) {
        toggle.textContent = "II";
        toggle.setAttribute("aria-label", "Pause");
      }
      const audio = event.target;
      if (audio instanceof HTMLAudioElement) updatePlayingTrack(audio);
    },
    true
  );

  player.addEventListener(
    "pause",
    (event) => {
      const toggle = player.querySelector<HTMLElement>("[data-player-toggle]");
      if (toggle) {
        toggle.textContent = "▶";
        toggle.setAttribute("aria-label", "Play");
      }
      const audio = event.target;
      if (audio instanceof HTMLAudioElement) updatePlayingTrack(audio);
    },
    true
  );

  player.addEventListener(
    "timeupdate",
    (event) => {
      const audio = event.target;
      if (!(audio instanceof HTMLAudioElement)) return;
      updatePlayerProgress(audio);
      updateActiveTrackForTime(audio.currentTime);
      updatePlayingTrack(audio);
    },
    true
  );

  player.addEventListener(
    "loadedmetadata",
    (event) => {
      const audio = event.target;
      if (!(audio instanceof HTMLAudioElement)) return;
      const duration = player.querySelector<HTMLElement>("[data-player-duration]");
      if (duration && Number.isFinite(audio.duration))
        duration.textContent = formatTrackTime(audio.duration);
    },
    true
  );

  tracks.addEventListener("click", async (event) => {
    const row = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-start-seconds]");
    if (!row) return;
    const audio = player.querySelector<HTMLAudioElement>("audio");
    const startSeconds = Number(row.dataset.startSeconds);
    if (!audio || !audio.src || Number.isNaN(startSeconds)) return;

    if (row.getAttribute("aria-current") === "true" && !audio.paused) {
      audio.pause();
      return;
    }

    audio.currentTime = startSeconds;
    updatePlayerProgress(audio);
    updateActiveTrackForTime(startSeconds);

    try {
      await audio.play();
      updatePlayingTrack(audio);
    } catch {
      audio.focus();
    }
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeOverlay();
  });
  document.addEventListener("keydown", (event) => {
    if (!overlay.classList.contains("is-open")) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement
    )
      return;
    if (event.key === "Escape") closeOverlay();
    if (event.key === "ArrowLeft") openByIndex(currentIndex - 1, "replace", "prev");
    if (event.key === "ArrowRight") openByIndex(currentIndex + 1, "replace", "next");
    if (event.key.toLowerCase() === "h") setTracklistVisibility(!isTracklistHidden);
  });
  window.addEventListener("popstate", () => {
    const episodeId = getEpisodeIdFromPath();
    if (episodeId) {
      openById(episodeId);
    } else {
      closeOverlay(false);
    }
  });

  let swipeStartX = 0;
  let swipeStartY = 0;
  let swipeActive = false;
  overlay.addEventListener(
    "touchstart",
    (event) => {
      if (event.touches.length !== 1) return;
      if (window.innerWidth > SWIPE_NAV_MAX_WIDTH_PX) return;
      if (!overlay.classList.contains("is-open")) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest(".overlay-tracks, .detail-description-panel, #overlay-player")) return;
      swipeStartX = event.touches[0].clientX;
      swipeStartY = event.touches[0].clientY;
      swipeActive = true;
    },
    { passive: true }
  );
  overlay.addEventListener(
    "touchend",
    (event) => {
      if (!swipeActive) return;
      swipeActive = false;
      const touch = event.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - swipeStartX;
      const dy = touch.clientY - swipeStartY;
      if (Math.abs(dx) < SWIPE_NAV_THRESHOLD_PX) return;
      if (Math.abs(dx) < Math.abs(dy) * 1.2) return;
      if (dx < 0) {
        openByIndex(currentIndex + 1, "replace", "next");
      } else {
        openByIndex(currentIndex - 1, "replace", "prev");
      }
    },
    { passive: true }
  );
  overlay.addEventListener("touchcancel", () => {
    swipeActive = false;
  });

  openById(window.initialEpisodeId || getEpisodeIdFromPath());
};
