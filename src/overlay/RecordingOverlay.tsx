import { emit, listen } from "@tauri-apps/api/event";
import Answer from "./Answer";
import { applyIslandTheme, readSpeak, speak } from "@/lilo/theme";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import "./RecordingOverlay.css";
import { commands, events } from "@/bindings";
import type {
  Notice,
  StreamPhase,
  StreamPhaseEvent,
  StreamTextEvent,
  StreamWorkKind,
} from "@/bindings";
import { NoticeBadgeIcon } from "@/components/icons/NoticeBadgeIcon";
import i18n, { syncLanguageFromSettings } from "@/i18n";
import { noticeDisplay } from "@/lib/notices";
import type { ModelStateEvent } from "@/lib/types/events";
import { getLanguageDirection } from "@/lib/utils/rtl";

type OverlayState =
  | "recording"
  | "streaming"
  | "transcribing"
  | "processing"
  | "notice"
  | "live_notice"
  | "lilo"
  | "idle";

interface LiloUpdate {
  heard: string;
  text: string;
  done: boolean;
  answer: boolean;
  /** Shown again because the pointer rested on the idle line. */
  peek?: boolean;
}

// Longer results get the scrolling card instead of large centred text.
const SHORT_ANSWER_CHARS = 90;

const isNoticeState = (state: OverlayState) =>
  state === "notice" || state === "live_notice";

// Number of reactive bars in the waveform (the simple, smoothed style shared by
// every overlay form). Mic levels arrive as 16 FFT buckets; we take the first N.
const WAVE_BARS = 11;

// Only call out a model load in the Live preview once it has run this long.
// Warm loads finish in well under this (~0.2s on Apple Silicon, ~1.5s on a
// Windows CPU backend), so the common case never flashes a loading notice while
// the user is speaking; cold loads can take 40s+.
const SLOW_MODEL_LOAD_MS = 2000;

// Matches the delay in `hide_recording_overlay`, so a notice can fade out.
const OVERLAY_FADE_MS = 300;

// How long the pointer rests on the idle line before the last answer shows, and
// how long a peek stays after the pointer leaves.
const PEEK_DELAY_MS = 200;
const PEEK_LINGER_MS = 400;

// A running timer is a dot beside the island; its card and the reminder take
// the island's place. The window follows these.
// One dot per timer; more would reach past the card that opens over them.
const MAX_DOTS = 5;
// The dots and their gap, kept on both sides so the island stays centred.
const dotSpace = (count: number) => 3 + 14 * Math.min(count, MAX_DOTS);
const TIMER_SIZES: Record<string, [number, number]> = {
  "timer-open": [280, 52],
  ring: [300, 56],
};

interface LiloTimer {
  id: number;
  label: string;
  due: number;
  total?: number;
  ringing?: boolean;
}

const clock = (seconds: number) => {
  const hours = Math.floor(seconds / 3600);
  const minutes = String(Math.floor(seconds / 60) % 60).padStart(2, "0");
  const rest = String(seconds % 60).padStart(2, "0");
  return hours ? `${hours}:${minutes}:${rest}` : `${minutes}:${rest}`;
};

// 13px padding on each side, the 16px badge and its 7px gap.
const NOTICE_PILL_CHROME = 49;

const TimerRow: React.FC<{
  timer: LiloTimer;
  kind: string;
  left: number;
}> = ({ timer, kind, left }) => {
  const { t } = useTranslation();
  const act = (action: string) => emit("lilo-timer-action", [timer.id, action]);

  if (kind === "ring") {
    return (
      <div className="itimer-row">
        <svg className="ibell" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" />
        </svg>
        <span className="itimer-label">{timer.label}</span>
        <button className="itimer-btn" onClick={() => act("snooze")}>
          {t("overlay.timerSnooze")}
        </button>
        <button className="itimer-btn primary" onClick={() => act("cancel")}>
          {t("overlay.timerOk")}
        </button>
      </div>
    );
  }
  if (kind === "timer-open") {
    return (
      <div className="itimer-row">
        <span className="itimer-time">{clock(left)}</span>
        <span className="itimer-label">{timer.label}</span>
        <button className="itimer-btn" onClick={() => act("add")}>
          {t("overlay.timerAddMinute")}
        </button>
        <button
          className="itimer-btn"
          aria-label={t("tray.cancel")}
          onClick={() => act("cancel")}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4 L12 12 M12 4 L4 12" />
          </svg>
        </button>
      </div>
    );
  }
  return null;
};

const TimerDot: React.FC<{
  timer: LiloTimer;
  left: number;
  onHover?: () => void;
}> = ({ timer, left, onHover }) => (
  <div
    className="itimer-dot"
    role="img"
    aria-label={`${timer.label} ${clock(left)}`}
    onMouseEnter={onHover}
  >
    <i />
  </div>
);

const RecordingOverlay: React.FC = () => {
  const { t } = useTranslation();
  const [isVisible, setIsVisible] = useState(false);
  // Which shortcut started the recording: plain dictation or the assistant.
  const [mode, setMode] = useState<"dictate" | "assistant">("dictate");
  const [state, setState] = useState<OverlayState>("idle");
  const [lilo, setLilo] = useState<LiloUpdate>({
    heard: "",
    text: "",
    done: false,
    answer: false,
  });
  // The pointer is on the island, so a finished answer stays.
  const [hovered, setHovered] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const peekTimerRef = useRef<ReturnType<typeof setTimeout>>();
  // `Stream::play()` returning does not mean hardware callbacks are flowing.
  // Stay visually in an arming state until the backend processes the first
  // actual microphone sample chunk.
  const [captureReady, setCaptureReady] = useState(false);
  // Recording starts while the model loads in the background. Say so, otherwise
  // a cold start looks like an empty Live preview that ignores speech, then a
  // hung "Transcribing..." spinner. Once recording stops, any in-flight load is
  // the wait, so the working label reflects it immediately; the Live notice
  // waits for the load to be slow so fast loads don't flash it mid-speech.
  const [modelLoading, setModelLoading] = useState(false);
  const [modelLoadSlow, setModelLoadSlow] = useState(false);
  const modelLoadTimerRef = useRef<ReturnType<typeof setTimeout>>();
  // Latched per Live session: once the loading notice has opened the panel, keep
  // it open after the load so it doesn't collapse and reopen when text arrives.
  const [loadNoticeShown, setLoadNoticeShown] = useState(false);
  const [levels, setLevels] = useState<number[]>(Array(WAVE_BARS).fill(0));
  const [streamText, setStreamText] = useState<StreamTextEvent>({
    committed: "",
    tentative: "",
  });
  const [phase, setPhase] = useState<StreamPhase>("listening");
  const [workKind, setWorkKind] = useState<StreamWorkKind>("transcribing");
  const [elapsed, setElapsed] = useState(0);
  // Bumped on each new streaming session so the Live card remounts fresh (replays
  // the pop-in, and never animates in from the previous panel's open size).
  const [session, setSession] = useState(0);
  // Overlay placement (top vs bottom of the screen). The Live panel grows downward
  // from a top overlay (oldest line under the pill) and upward from a bottom one.
  const [position, setPosition] = useState<"top" | "bottom">("bottom");
  // True once live text overflows the cap. A top overlay fades its top edge only
  // while overflowing, so the resting first line stays crisp flush under the pill.
  const [overflowing, setOverflowing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [noticeWidth, setNoticeWidth] = useState<number>();
  const noticeProbeRef = useRef<HTMLSpanElement>(null);
  const islandRef = useRef<HTMLDivElement>(null);
  const [timers, setTimers] = useState<LiloTimer[]>([]);
  // The pointer went to the timer's dot; its card is open.
  const [openTimer, setOpenTimer] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout>>();

  const smoothedLevelsRef = useRef<number[]>(Array(16).fill(0));
  // Live-text scroll-back: the text region "sticks" to the newest line while the
  // user is at the bottom; if they scroll up to read history, auto-follow pauses
  // until they scroll back down.
  const capRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const direction = getLanguageDirection(i18n.language);

  useEffect(() => {
    const setupEventListeners = async () => {
      const unlistenNotice = await listen<Notice>("overlay-notice", (event) => {
        clearTimeout(fadeTimerRef.current);
        setNotice(event.payload);
      });

      const unlistenMode = await listen<"dictate" | "assistant">(
        "overlay-mode",
        (event) => setMode(event.payload),
      );

      const unlistenLilo = await listen<LiloUpdate>("lilo-update", (event) => {
        setLilo(event.payload);
        if (!event.payload.done) setExpanded(false);
      });

      const unlistenShow = await listen("show-overlay", async (event) => {
        const overlayState = event.payload as OverlayState;
        clearTimeout(fadeTimerRef.current);
        if (!isNoticeState(overlayState)) setNotice(null);
        // Reset synchronously before settings I/O. A fast microphone can emit
        // recording-ready while the awaits below are in flight; resetting after
        // them would overwrite that event and leave the overlay stuck arming.
        if (overlayState === "recording" || overlayState === "streaming") {
          setCaptureReady(false);
          smoothedLevelsRef.current = Array(16).fill(0);
          setLevels(Array(WAVE_BARS).fill(0));
          setStreamText({ committed: "", tentative: "" });
        }

        await syncLanguageFromSettings();
        // The Live panel flows downward from a top overlay and upward from a
        // bottom one; read the placement so the layout can flip to match.
        try {
          const settings = await commands.getAppSettings();
          if (settings.status === "ok") {
            setPosition(
              settings.data.overlay_position === "top" ? "top" : "bottom",
            );
          }
        } catch {
          // Keep the previous/default placement if settings can't be read.
        }
        setState(overlayState);
        if (overlayState !== "lilo") setExpanded(false);
        if (overlayState === "streaming") {
          setPhase("listening");
          setWorkKind("transcribing");
          setElapsed(0);
          setLoadNoticeShown(false);
          setSession((s) => s + 1); // remount the card fresh for this session
        }
        setIsVisible(true);
      });

      const unlistenHide = await listen("hide-overlay", () => {
        setIsVisible(false);
        setCaptureReady(false);
        // A notice keeps rendering while it fades. Dropping the transcript here
        // stops a later notice from showing an old session's text.
        clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = setTimeout(() => {
          setNotice(null);
          setStreamText({ committed: "", tentative: "" });
        }, OVERLAY_FADE_MS);
      });

      const unlistenReady = await listen("recording-ready", () => {
        setElapsed(0);
        setCaptureReady(true);
      });

      const unlistenLevel = await listen<number[]>("mic-level", (event) => {
        const newLevels = event.payload as number[];
        // Exponential smoothing across the 16 buckets, then take the first N
        // bars for the shared waveform.
        const smoothed = smoothedLevelsRef.current.map((prev, i) => {
          const target = newLevels[i] || 0;
          return prev * 0.7 + target * 0.3;
        });
        smoothedLevelsRef.current = smoothed;
        setLevels(smoothed.slice(0, WAVE_BARS));
      });

      const unlistenStream = await events.streamTextEvent.listen((event) => {
        setStreamText(event.payload);
      });

      const unlistenPhase = await events.streamPhaseEvent.listen((event) => {
        const payload: StreamPhaseEvent = event.payload;
        setPhase(payload.phase);
        if (payload.kind) setWorkKind(payload.kind);
      });

      // The backend ends every `loading_started` with exactly one of completed
      // or failed, so only those end a load. Other events (e.g. `unloaded` from
      // the idle watcher) aren't ordered against an in-flight load and must not
      // clear it.
      const unlistenModel = await listen<ModelStateEvent>(
        "model-state-changed",
        (event) => {
          const type = event.payload.event_type;
          if (type === "loading_started") {
            clearTimeout(modelLoadTimerRef.current);
            setModelLoading(true);
            setModelLoadSlow(false);
            modelLoadTimerRef.current = setTimeout(
              () => setModelLoadSlow(true),
              SLOW_MODEL_LOAD_MS,
            );
          } else if (
            type === "loading_completed" ||
            type === "loading_failed"
          ) {
            clearTimeout(modelLoadTimerRef.current);
            setModelLoading(false);
            setModelLoadSlow(false);
          }
        },
      );

      const unlistenTimers = await listen<LiloTimer[]>(
        "lilo-timers",
        (event) => {
          setTimers(event.payload);
          setNow(Date.now() / 1000);
        },
      );

      // Every listener is in place: ask for the idle line.
      emit("island-ready");

      return () => {
        unlistenNotice();
        unlistenMode();
        unlistenLilo();
        unlistenShow();
        unlistenHide();
        unlistenReady();
        unlistenLevel();
        unlistenStream();
        unlistenPhase();
        unlistenModel();
        unlistenTimers();
        clearTimeout(modelLoadTimerRef.current);
        clearTimeout(fadeTimerRef.current);
      };
    };

    setupEventListeners();
  }, []);

  // Colours picked on Lilo's Theme page.
  useEffect(() => {
    applyIslandTheme();
    const unlisten = listen("lilo-config-changed", applyIslandTheme);
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);

  // Read the finished answer aloud, and stop when the island moves on.
  useEffect(() => {
    if (
      state === "lilo" &&
      lilo.done &&
      lilo.answer &&
      !lilo.peek &&
      readSpeak()
    ) {
      speak(lilo.text);
    }
    return () => window.speechSynthesis?.cancel();
  }, [state, lilo]);

  // Lilo's card fits its text, so the window is sized from what was drawn.
  useLayoutEffect(() => {
    const el = islandRef.current;
    if (state !== "lilo" || !el) return;
    // The fixed shapes animate towards their size; report where they end up.
    const [width, height] = el.classList.contains("is-working")
      ? [64, 30]
      : el.classList.contains("is-expanded")
        ? [520, 400]
        : [el.offsetWidth, el.offsetHeight];
    const dot = timers.length > 0 && !el.classList.contains("is-expanded");
    emit("island-size", [
      dot ? width + 2 * dotSpace(timers.length) : width,
      height,
    ]);
  }, [state, lilo, expanded, timers.length]);

  // A finished answer leaves on its own, unless it is being read.
  useEffect(() => {
    if (state !== "lilo" || !lilo.done || hovered || expanded) return;
    const reading = Math.min(45_000, 8_000 + 60 * lilo.text.length);
    const id = setTimeout(
      () => emit("lilo-dismiss"),
      lilo.peek ? PEEK_LINGER_MS : lilo.answer ? reading : 2_500,
    );
    return () => clearTimeout(id);
  }, [state, lilo, hovered, expanded]);

  // The island shows the reminder that is ringing, or else the next one due.
  const dots = [...timers].sort((a, b) => a.due - b.due).slice(0, MAX_DOTS);
  // The island's card: the reminder that is ringing, or the opened dot's.
  const timer =
    timers.find((t) => t.ringing) ?? timers.find((t) => t.id === openTimer);
  const timerKind = !timer ? "idle" : timer.ringing ? "ring" : "timer-open";
  const timerLeft = timer ? Math.max(0, Math.ceil(timer.due - now)) : 0;

  useEffect(() => {
    if (timers.length === 0) return;
    const id = setInterval(() => setNow(Date.now() / 1000), 500);
    return () => clearInterval(id);
  }, [timers.length]);

  useEffect(() => {
    if (state !== "idle") return;
    const beside: [number, number] = timers.length
      ? [64 + 2 * dotSpace(timers.length), 8]
      : [0, 0];
    emit("island-idle-size", TIMER_SIZES[timerKind] ?? beside);
  }, [state, timerKind, timers.length]);

  // Elapsed capture timer starts only once microphone samples are flowing.
  useEffect(() => {
    if (state !== "streaming" || !isVisible || !captureReady) return;
    const id = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(id);
  }, [state, isVisible, captureReady]);

  // Stick to the bottom as text streams in — but only while pinned, so a user who
  // has scrolled up to read history isn't yanked back down by the next chunk.
  useLayoutEffect(() => {
    const el = capRef.current;
    if (!el) return;
    // Fade the top edge only once text actually overflows the cap.
    setOverflowing(el.scrollHeight > el.clientHeight + 1);
    if (pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [streamText]);

  // `session` re-runs this when a new Live session starts mid-load (e.g. a
  // retry during a cold load), since the reset doesn't change the other deps.
  useEffect(() => {
    if (modelLoadSlow && state === "streaming") setLoadNoticeShown(true);
  }, [modelLoadSlow, state, session]);

  // Each fresh streaming session starts pinned to the bottom, fade cleared.
  useEffect(() => {
    pinnedRef.current = true;
    setOverflowing(false);
  }, [session]);

  const shownNotice = notice && isNoticeState(state) ? notice : null;
  const noticeTitle = shownNotice
    ? t(noticeDisplay(shownNotice.code).title)
    : "";

  // CSS can't animate to an intrinsic width, so a notice pill gets a measured one.
  useLayoutEffect(() => {
    const probe = noticeProbeRef.current;
    if (!probe) return;
    setNoticeWidth(
      Math.ceil(probe.getBoundingClientRect().width) + NOTICE_PILL_CHROME,
    );
  }, [noticeTitle, isVisible]);

  if (!isVisible && !shownNotice) return null;

  // Re-pin when the user is within ~a line of the bottom; unpin otherwise.
  const handleStreamScroll = () => {
    const el = capRef.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 16;
  };

  const fmtTime = (s: number) =>
    `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  const transcribingLabel = modelLoading
    ? t("overlay.loadingModel")
    : t("overlay.transcribing");

  // ---- Shared building blocks (one visual language for every overlay form) ----
  const waveform = (
    <div className={`swave ${captureReady ? "ready" : "arming"}`}>
      {levels.map((v, i) => (
        <i
          key={i}
          style={{
            height: `${Math.max(3, Math.min(18, 3 + Math.pow(v, 0.7) * 15))}px`,
          }}
        />
      ))}
    </div>
  );

  const cancelBtn = (
    <button
      className="sx"
      aria-label={t("tray.cancel")}
      onClick={() => commands.cancelOperation()}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M4 4 L12 12 M12 4 L4 12"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    </button>
  );

  // dot (left) | waveform (center) | timer + cancel (right) — same structure for
  // pill & panel, so the Live morph is a pure width change.
  const listeningRow = (showTimer: boolean, showCancel: boolean) => (
    <div className="sbase">
      <div className="sbase-l">
        <span className="sbadge">
          <span className={`sdot ${captureReady ? "ready" : "arming"}`} />
          {mode === "assistant"
            ? t("overlay.modeAssistant")
            : t("overlay.modeDictate")}
        </span>
      </div>
      {waveform}
      <div className="sbase-r">
        {showTimer && <span className="stimer">{fmtTime(elapsed)}</span>}
        {showCancel && cancelBtn}
      </div>
    </div>
  );

  // spinner (left) | label (center) | cancel (right) — same 3-zone grid as the
  // listening row, so the label is centered.
  const workingRow = (label: string, showCancel: boolean) => (
    <div className="sbase">
      <div className="sbase-l">
        <span className="sspinner" />
      </div>
      <span className="swork-label">{label}</span>
      <div className="sbase-r">{showCancel && cancelBtn}</div>
    </div>
  );

  const noticeRow = (
    <div className="sbase snotice">
      <NoticeBadgeIcon className="nglyph" />
      <span className="nlabel">{noticeTitle}</span>
    </div>
  );
  const noticeProbe = shownNotice && (
    <span ref={noticeProbeRef} className="nlabel nprobe" aria-hidden="true">
      {noticeTitle}
    </span>
  );
  const noticeClass = shownNotice ? `cnotice level-${shownNotice.level}` : "";
  const dismissNotice = shownNotice
    ? () => commands.dismissOverlayNotice()
    : undefined;

  // ---- The island: one black shape that resizes between its states ----
  if (state !== "streaming" && state !== "live_notice" && !shownNotice) {
    const answering = state === "lilo" && lilo.text.length > 0;
    const long =
      answering &&
      (lilo.text.length > SHORT_ANSWER_CHARS ||
        lilo.text.split("\n").length > 3);
    const kind =
      state === "idle"
        ? timerKind
        : state === "recording"
          ? "listening"
          : !answering
            ? "working"
            : expanded
              ? "expanded"
              : long
                ? "long"
                : lilo.answer || lilo.peek
                  ? "short"
                  : "note";

    const dismiss = () =>
      state === "lilo" ? emit("lilo-dismiss") : commands.cancelOperation();

    const closeButton = (
      <button
        className="ibtn iclose"
        aria-label={t("tray.cancel")}
        onClick={dismiss}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 4 L12 12 M12 4 L4 12" />
        </svg>
      </button>
    );

    return (
      <div dir={direction} className={`ov-stage ${position}`}>
        <div className="iwrap">
          <div
            ref={islandRef}
            className={`island is-${kind}`}
            onMouseEnter={() => {
              setHovered(true);
              if (kind === "idle") {
                peekTimerRef.current = setTimeout(
                  () => emit("island-peek"),
                  PEEK_DELAY_MS,
                );
              }
            }}
            onMouseLeave={() => {
              setHovered(false);
              setOpenTimer(null);
              clearTimeout(peekTimerRef.current);
            }}
          >
            {kind === "listening" && (
              <div
                className={`iwave ${captureReady ? "" : "arming"}`}
                role="img"
                aria-label={t("overlay.modeDictate")}
              >
                {levels.map((v, i) => (
                  <i
                    key={i}
                    style={{
                      height: `${Math.max(4, Math.min(18, 4 + Math.pow(v, 0.7) * 14))}px`,
                    }}
                  />
                ))}
              </div>
            )}
            {state === "idle" && timer && (
              <TimerRow timer={timer} kind={timerKind} left={timerLeft} />
            )}
            {kind === "working" && (
              <div
                className="idots"
                role="img"
                aria-label={t("overlay.processing")}
              >
                <i />
                <i />
                <i />
              </div>
            )}
            {kind === "note" && (
              <div className="inote">
                <Answer text={lilo.text} />
              </div>
            )}
            {kind === "short" && (
              <div className="ishort">
                <span className="icaption">{lilo.heard}</span>
                <div
                  className={`ianswer ${lilo.text.length <= 12 ? "big" : ""}`}
                >
                  <Answer text={lilo.text} />
                </div>
              </div>
            )}
            {(kind === "long" || kind === "expanded") && (
              <>
                <div className="ihead">{lilo.heard}</div>
                <div className="ibody">
                  <Answer text={lilo.text} />
                </div>
              </>
            )}
            {kind === "long" && (
              <button
                className="ibtn iexpand"
                aria-label={t("overlay.expand")}
                onClick={() => setExpanded(true)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />
                </svg>
              </button>
            )}
            {kind === "expanded" ? (
              <button
                className="ibtn iclose"
                aria-label={t("common.close")}
                onClick={() => setExpanded(false)}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 4 L12 12 M12 4 L4 12" />
                </svg>
              </button>
            ) : (
              kind !== "idle" && state !== "idle" && closeButton
            )}
          </div>
          {dots.length > 0 &&
            (kind === "idle" || (state === "lilo" && kind !== "expanded")) && (
              <div className="itimer-dots">
                {dots.map((t) => (
                  <TimerDot
                    key={t.id}
                    timer={t}
                    left={Math.max(0, Math.ceil(t.due - now))}
                    onHover={
                      state === "idle" ? () => setOpenTimer(t.id) : undefined
                    }
                  />
                ))}
              </div>
            )}
        </div>
      </div>
    );
  }

  // ---- Live overlay: a pill that sculpts open into a panel ----
  const liveNotice = state === "live_notice" ? shownNotice : null;
  if (state === "streaming" || liveNotice) {
    const hasText =
      streamText.committed.length > 0 || streamText.tentative.length > 0;
    const working = !liveNotice && phase === "working";
    // A notice keeps the transcript; with none, the panel explains the notice.
    const noticeText =
      liveNotice && !hasText
        ? (noticeDisplay(liveNotice.code).explanation?.(t) ?? liveNotice.detail)
        : null;
    // While listening, a slow model load opens the panel with a notice where the
    // text would be, so speech that isn't transcribing yet doesn't look ignored.
    const loadingNotice = !liveNotice && modelLoadSlow && !working && !hasText;
    // Keep the panel open whenever there's text — even while finalizing — so the
    // transcript stays put under a working spinner instead of collapsing and
    // squishing the text mid-stream. Only fall back to the small working pill
    // when there was no text to preserve.
    const open = liveNotice
      ? hasText || !!noticeText
      : hasText || loadingNotice || (loadNoticeShown && !working);
    const collapsed = working && !hasText;

    return (
      <div dir={direction} className={`ov-stage ${position}`}>
        {noticeProbe}
        <div
          key={session}
          className={`scard mode-${mode} ${open ? "open" : ""} ${collapsed ? "working" : ""} ${
            isVisible ? "" : "leaving"
          } ${noticeClass}`}
          style={liveNotice && !open ? { width: noticeWidth } : undefined}
          onClick={dismissNotice}
        >
          <div className="stext">
            <div className="stext-clip">
              <div
                className={`stext-cap ${overflowing ? "overflowing" : ""}`}
                ref={capRef}
                onScroll={handleStreamScroll}
              >
                <p>
                  {loadingNotice && (
                    <span className="sloading">
                      {t("overlay.loadingModel")}
                    </span>
                  )}
                  {noticeText && <span className="ndetail">{noticeText}</span>}
                  <span className="committed">
                    {streamText.committed ? streamText.committed + " " : ""}
                  </span>
                  <span className="tentative">{streamText.tentative}</span>
                  {/* Drop the blinking caret once finalizing — it's no longer
                      capturing, and a static spinner conveys the work. */}
                  {!working && !loadingNotice && !liveNotice && (
                    <span className="scaret" />
                  )}
                </p>
              </div>
            </div>
          </div>
          {liveNotice
            ? noticeRow
            : working
              ? workingRow(
                  workKind === "polishing"
                    ? t("overlay.processing")
                    : transcribingLabel,
                  true,
                )
              : listeningRow(open, true)}
        </div>
      </div>
    );
  }

  // ---- Notice pill, for a session with no Live panel ----
  return (
    <div
      dir={direction}
      className={`ov-stage ${position} ov-fade ${isVisible ? "show" : ""}`}
    >
      {noticeProbe}
      <div
        className={`scard compact mode-${mode} ${noticeClass}`}
        style={{ width: noticeWidth }}
        onClick={dismissNotice}
      >
        {noticeRow}
      </div>
    </div>
  );
};

export default RecordingOverlay;
