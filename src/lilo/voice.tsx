import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { commands, type DayStats, type VoiceSummary } from "@/bindings";

/** Words needed before there is enough to say something. */
const UNLOCK = 500;
const KINDS = ["lilo", "ai", "chat", "email", "docs", "code", "other"] as const;

const Card: React.FC<{
  title: string;
  value?: string;
  note?: string;
  wide?: boolean;
}> = ({ title, value, note, wide }) => (
  <section className={`lcard lstat ${wide ? "lwide" : ""}`}>
    <h3>{title}</h3>
    {value ? (
      <div className={wide ? "lprofile" : "lbig"}>{value}</div>
    ) : (
      <div className="lveil" aria-hidden="true">
        <i />
        {wide && <i />}
      </div>
    )}
    {note && <div className="lsub">{note}</div>}
  </section>
);

export const VoiceTab: React.FC<{ days: DayStats[] }> = ({ days }) => {
  const { t, i18n } = useTranslation();
  const [voice, setVoice] = useState<VoiceSummary | null>(null);
  const [asking, setAsking] = useState(false);

  // `days` changes whenever the statistics do.
  useEffect(() => {
    commands.liloVoice().then(setVoice);
  }, [days]);

  if (!voice) return null;
  const format = (value: number) => value.toLocaleString(i18n.language);
  const open = voice.total >= UNLOCK;

  const uses = KINDS.map((kind) => ({
    kind,
    words: days.reduce((sum, day) => sum + (day.apps?.[kind] ?? 0), 0),
  })).sort((a, b) => b.words - a.words);
  const place = t(`lilo.insights.kinds.${uses[0].kind}`);

  const each = Math.round(voice.total / Math.max(1, voice.utterances));
  const length = each < 12 ? "short" : each < 30 ? "medium" : "long";
  const hour = voice.peak_hour ?? 0;
  const part =
    hour < 4
      ? "night"
      : hour < 11
        ? "morning"
        : hour < 15
          ? "noon"
          : hour < 19
            ? "afternoon"
            : "night";
  const clock = `${String(hour).padStart(2, "0")}.00`;
  const quoted = (found: { text: string } | null) =>
    found ? `“${found.text}”` : t("lilo.insights.voice.notYet");
  const times = (found: { count: number } | null) =>
    found
      ? t("lilo.insights.voice.times", { value: format(found.count) })
      : undefined;

  return (
    <>
      {!open && (
        <div className="llock">
          <div className="lbar">
            <span style={{ width: `${(voice.total / UNLOCK) * 100}%` }} />
          </div>
          <strong>
            {t("lilo.insights.voice.locked", {
              value: format(UNLOCK - voice.total),
            })}
          </strong>
          <div className="lsub">{t("lilo.insights.voice.lockedNote")}</div>
        </div>
      )}
      <div className="lvoice">
        <Card
          wide
          title={t("lilo.insights.voice.profile")}
          value={
            open
              ? [
                  t(`lilo.insights.voice.length.${length}`, { value: each }),
                  t("lilo.insights.voice.mostly", { place }),
                ].join(" ")
              : undefined
          }
        />
        <Card
          title={t("lilo.insights.voice.phrase")}
          value={open ? quoted(voice.phrase) : undefined}
          note={open ? times(voice.phrase) : undefined}
        />
        <Card
          title={t("lilo.insights.voice.peak")}
          value={
            open
              ? `${t(`lilo.insights.voice.parts.${part}`)}, ${clock}`
              : undefined
          }
          note={
            open ? t("lilo.insights.voice.peakPlace", { place }) : undefined
          }
        />
        <Card
          title={t("lilo.insights.voice.word")}
          value={open ? quoted(voice.word) : undefined}
          note={open ? times(voice.word) : undefined}
        />
        <Card
          title={t("lilo.insights.voice.corrected")}
          value={open ? quoted(voice.corrected) : undefined}
          note={open ? times(voice.corrected) : undefined}
        />
      </div>
      <div className="lforget">
        <p className="lhint">{t("lilo.insights.voice.privacy")}</p>
        <button
          type="button"
          className={`lpill ${asking ? "danger" : ""}`}
          disabled={voice.total === 0}
          onBlur={() => setAsking(false)}
          onClick={async () => {
            if (!asking) return setAsking(true);
            setAsking(false);
            await commands.clearLiloVoice();
          }}
        >
          {asking
            ? t("lilo.insights.voice.confirmForget")
            : t("lilo.insights.voice.forget")}
        </button>
      </div>
    </>
  );
};
