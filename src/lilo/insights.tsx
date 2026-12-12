import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { commands, type DayStats } from "@/bindings";
import { VoiceTab } from "./voice";

/** An everyday typing speed, to compare speaking against. */
const TYPING_WPM = 40;
const WEEKS = 22;
const KINDS = ["lilo", "ai", "chat", "email", "docs", "code", "other"] as const;

const useStats = () => {
  const [days, setDays] = useState<DayStats[]>([]);
  useEffect(() => {
    const reload = () => {
      commands.liloStats().then(setDays);
    };
    reload();
    const unlisten = listen("lilo-stats-changed", reload);
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);
  return days;
};

const dateKey = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");

const daysAgo = (count: number) => {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() - count);
  return date;
};

/** Days in a row with something said: up to now, and the best run ever. */
const streaks = (active: Set<string>) => {
  // Today doesn't break the run before anything has been said.
  let current = 0;
  for (let i = active.has(dateKey(daysAgo(0))) ? 0 : 1; ; i++) {
    if (!active.has(dateKey(daysAgo(i)))) break;
    current++;
  }
  let longest = 0;
  let run = 0;
  let previous = 0;
  for (const key of [...active].sort()) {
    const time = new Date(`${key}T12:00:00`).getTime();
    run = Math.round((time - previous) / 86_400_000) === 1 ? run + 1 : 1;
    previous = time;
    longest = Math.max(longest, run);
  }
  return { current, longest };
};

/** A total made of two parts. */
const Split: React.FC<{
  total: string;
  title: string;
  parts: [number, number];
  labels: [string, string];
}> = ({ total, title, parts, labels }) => (
  <section className="lcard lstat">
    <strong>{total}</strong>
    <h2>{title}</h2>
    <div className="lsplit">
      {parts.map((part, i) => (
        <span key={i} style={{ flexGrow: part }} />
      ))}
    </div>
    {labels.map((label) => (
      <div key={label} className="lpart">
        {label}
      </div>
    ))}
  </section>
);

export const InsightsPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const days = useStats();
  const [voice, setVoice] = useState(false);
  const sum = (pick: (day: DayStats) => number | undefined) =>
    days.reduce((total, day) => total + (pick(day) ?? 0), 0);
  const format = (value: number) => value.toLocaleString(i18n.language);

  const words = sum((d) => d.words);
  const seconds = sum((d) => d.seconds);
  const lilo = sum((d) => d.lilo_words);
  const dictionary = sum((d) => d.dictionary_fixes);
  const manual = sum((d) => d.manual_fixes);
  const wpm = seconds > 0 ? Math.round((words / seconds) * 60) : 0;

  const apps = KINDS.map((kind) => ({
    kind,
    words: sum((d) => d.apps?.[kind]),
  })).sort((a, b) => b.words - a.words);

  const byDate = new Map(days.map((d) => [d.date, d.words ?? 0]));
  const active = new Set(
    days.filter((d) => (d.words ?? 0) > 0).map((d) => d.date ?? ""),
  );
  const { current, longest } = streaks(active);
  const busiest = Math.max(1, ...byDate.values());

  // Whole weeks, Sunday first, ending with this one.
  const cells = WEEKS * 7;
  const offset = cells - 7 + daysAgo(0).getDay();
  const calendar = Array.from({ length: cells }, (_, i) => {
    const date = daysAgo(offset - i);
    const count = byDate.get(dateKey(date)) ?? 0;
    return {
      date,
      count,
      future: i > offset,
      level: count ? Math.ceil((count / busiest) * 4) : 0,
    };
  });
  const months = calendar
    .filter((_, i) => i % 7 === 0)
    .map(({ date }, week, all) =>
      week > 0 && all[week - 1].date.getMonth() !== date.getMonth()
        ? date.toLocaleDateString(i18n.language, { month: "short" })
        : "",
    );
  const weekday = (day: number) =>
    // 2023-01-01 was a Sunday.
    new Date(2023, 0, 1 + day).toLocaleDateString(i18n.language, {
      weekday: "short",
    });

  const usage = (
    <>
      {days.length === 0 && <p className="lhint">{t("lilo.insights.empty")}</p>}
      <div className="lstats">
        <section className="lcard lstat">
          <strong>{format(wpm)}</strong>
          <h2>{t("lilo.insights.wpm")}</h2>
          <div className="lgauge">
            <svg viewBox="0 0 120 66" aria-hidden="true">
              <path d="M10 60a50 50 0 0 1 100 0" />
              <path
                className="fill"
                d="M10 60a50 50 0 0 1 100 0"
                pathLength={100}
                strokeDasharray={`${Math.min(100, wpm / 2)} 100`}
                opacity={wpm ? 1 : 0}
              />
            </svg>
            {wpm > 0 && (
              <div>
                {t("lilo.insights.faster", {
                  times: (wpm / TYPING_WPM).toLocaleString(i18n.language, {
                    maximumFractionDigits: 1,
                  }),
                })}
              </div>
            )}
          </div>
        </section>
        <Split
          total={format(dictionary + manual)}
          title={t("lilo.insights.fixes")}
          parts={[dictionary, manual]}
          labels={[
            t("lilo.insights.byDictionary", { value: format(dictionary) }),
            t("lilo.insights.byHand", { value: format(manual) }),
          ]}
        />
        <Split
          total={format(words)}
          title={t("lilo.insights.words")}
          parts={[words - lilo, lilo]}
          labels={[
            t("lilo.insights.dictated", { value: format(words - lilo) }),
            t("lilo.insights.toLilo", { value: format(lilo) }),
          ]}
        />
      </div>
      <div className="lstats wide">
        <section className="lcard lstat">
          <h3>{t("lilo.insights.usage")}</h3>
          {apps.map(({ kind, words: count }) => {
            const percent = words ? Math.round((count / words) * 100) : 0;
            return (
              <div key={kind} className="lusage">
                <div>{t(`lilo.insights.kinds.${kind}`)}</div>
                <div className="lbar">
                  <span style={{ width: `${percent}%` }} />
                </div>
                <div>{`${percent}%`}</div>
              </div>
            );
          })}
        </section>
        <section className="lcard lstat">
          <h3>{t("lilo.insights.streak", { count: current })}</h3>
          <div className="lsub">
            {t("lilo.insights.longest", { count: longest })}
          </div>
          <div className="lheat">
            <div className="lheat-days">
              {[1, 3, 5].map((day) => (
                <span key={day} style={{ gridRow: day + 1 }}>
                  {weekday(day)}
                </span>
              ))}
            </div>
            <div className="lheat-months">
              {months.map((month, week) => (
                <span key={week}>{month}</span>
              ))}
            </div>
            <div className="lheat-grid">
              {calendar.map(({ date, count, future, level }) => (
                <i
                  key={date.getTime()}
                  data-level={level}
                  className={future ? "future" : ""}
                  title={t("lilo.insights.day", {
                    date: date.toLocaleDateString(i18n.language),
                    value: format(count),
                  })}
                />
              ))}
            </div>
          </div>
          <div className="lheat-legend">
            {t("lilo.insights.less")}
            {[0, 1, 2, 3, 4].map((level) => (
              <i key={level} data-level={level} />
            ))}
            {t("lilo.insights.more")}
          </div>
        </section>
      </div>
      <p className="lhint">{t("lilo.insights.hint")}</p>
    </>
  );

  return (
    <main className={`lpage ${voice ? "lfill" : ""}`}>
      <h1>{t("lilo.tabs.insights")}</h1>
      <div className="ltabs">
        {[false, true].map((mine) => (
          <button
            key={String(mine)}
            type="button"
            aria-pressed={voice === mine}
            onClick={() => setVoice(mine)}
          >
            {mine
              ? t("lilo.insights.voice.tab")
              : t("lilo.insights.voice.usageTab")}
          </button>
        ))}
      </div>
      {voice ? <VoiceTab days={days} /> : usage}
    </main>
  );
};
