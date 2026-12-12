import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { emit } from "@tauri-apps/api/event";
import { commands, type LiloCommand } from "@/bindings";
import { type LiloData } from "./store";
import { PRESETS, readTheme, saveTheme, type IslandTheme } from "./theme";

export interface PageProps {
  data: LiloData;
  write: <K extends keyof LiloData>(key: K, value: LiloData[K]) => void;
}

export const Pill: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { on: boolean }
> = ({ on, className = "", ...props }) => (
  <button
    type="button"
    aria-pressed={on}
    className={`lpill ${on ? "on" : ""} ${className}`}
    {...props}
  />
);

const KINDS = ["shortcuts", "folders", "playlists"] as const;
type Kind = (typeof KINDS)[number];

/** Adds a command, or changes `editing`, which keeps its kind. */
const CommandForm: React.FC<{
  editing?: LiloCommand;
  onSaved: (name: string) => void;
  onClose: () => void;
}> = ({ editing, onSaved, onClose }) => {
  const { t } = useTranslation();
  const [kind, setKind] = useState<Kind>(
    (editing?.kind as Kind) ?? "shortcuts",
  );
  const [name, setName] = useState(editing?.name ?? "");
  const [target, setTarget] = useState(editing?.target ?? "");
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const result = editing
      ? await commands.updateLiloCommand(kind, editing.name, name, target)
      : await commands.addLiloCommand(kind, name, target);
    // The lists keep names in lower case.
    if (result.status === "ok") onSaved(name.trim().toLowerCase());
    else setError(result.error);
  };

  return (
    <form
      className="lcard lnew"
      onSubmit={submit}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      {!editing && (
        <div className="lbuttons">
          {KINDS.map((id) => (
            <Pill
              key={id}
              on={kind === id}
              onClick={() => {
                setKind(id);
                setError("");
              }}
            >
              {t(`lilo.commands.${id}`)}
            </Pill>
          ))}
        </div>
      )}
      <div className="lform">
        <input
          className="linput"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={t("lilo.commands.name")}
          placeholder={t("lilo.commands.name")}
        />
        <input
          className="linput"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          aria-label={t(`lilo.commands.target.${kind}`)}
          placeholder={t(`lilo.commands.target.${kind}`)}
        />
      </div>
      {error && (
        <div className="lwarn" role="alert">
          {t(`lilo.commands.error.${error}`)}
        </div>
      )}
      <div className="lbuttons">
        <button type="submit" className="lprimary">
          {editing ? t("lilo.commands.save") : t("lilo.add")}
        </button>
        <button type="button" className="lplain" onClick={onClose}>
          {t("lilo.cancel")}
        </button>
      </div>
    </form>
  );
};

export const CommandsPage: React.FC<PageProps> = ({ data, write }) => {
  const { t } = useTranslation();
  const [list, setList] = useState<LiloCommand[]>([]);
  const [adding, setAdding] = useState(false);
  const reload = useCallback(() => {
    commands.liloCommands().then(setList);
  }, []);

  useEffect(reload, [reload]);

  const [editing, setEditing] = useState("");
  // A renamed command stays switched off if it was.
  const saved = (id: string, renamed: string) => {
    if (data.disabled.includes(id)) {
      write(
        "disabled",
        data.disabled.map((x) => (x === id ? renamed : x)),
      );
    }
    setEditing("");
    reload();
  };

  // Deleting takes a second click on the same card.
  const [confirming, setConfirming] = useState("");
  const [failed, setFailed] = useState("");
  const remove = async (kind: Kind, name: string) => {
    const result = await commands.removeLiloCommand(kind, name);
    setConfirming("");
    setFailed(result.status === "ok" ? "" : result.error);
    if (result.status !== "ok") return;
    write(
      "disabled",
      data.disabled.filter((x) => x !== `${kind}:${name}`),
    );
    reload();
  };

  return (
    <main className="lpage">
      <div className="ltitle">
        <h1>{t("lilo.tabs.commands")}</h1>
        {!adding && (
          <button
            type="button"
            className="lround"
            aria-label={t("lilo.commands.new")}
            title={t("lilo.commands.new")}
            onClick={() => setAdding(true)}
          >
            <Plus size={20} aria-hidden="true" />
          </button>
        )}
      </div>
      <p className="lhint">{t("lilo.commands.hint")}</p>
      {failed && (
        <div className="lwarn" role="alert">
          {t(`lilo.commands.error.${failed}`)}
        </div>
      )}
      {adding && (
        <CommandForm
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
      {list.length === 0 && (
        <div className="lempty">{t("lilo.commands.empty")}</div>
      )}
      {KINDS.map((kind) => {
        const items = list.filter((c) => c.kind === kind);
        if (!items.length) return null;
        return (
          <section key={kind} className="lsection">
            <h2>{t(`lilo.commands.${kind}`)}</h2>
            <div className="lgrid">
              {items.map((item) => {
                const { name } = item;
                const id = `${kind}:${name}`;
                const on = !data.disabled.includes(id);
                if (editing === id) {
                  return (
                    <CommandForm
                      key={id}
                      editing={item}
                      onClose={() => setEditing("")}
                      onSaved={(renamed) => saved(id, `${kind}:${renamed}`)}
                    />
                  );
                }
                return (
                  <div
                    key={id}
                    className={`lcard lrow ${confirming === id ? "asking" : ""}`}
                    onKeyDown={(e) => e.key === "Escape" && setConfirming("")}
                  >
                    <div>
                      <div className="lname">{name}</div>
                      <div className="lsub">
                        {confirming === id
                          ? t("lilo.commands.ask")
                          : t("lilo.commands.say", { name })}
                      </div>
                    </div>
                    {confirming === id ? (
                      <div className="lactions">
                        <button
                          type="button"
                          className="licon"
                          autoFocus
                          aria-label={t("lilo.cancel")}
                          title={t("lilo.cancel")}
                          onClick={() => setConfirming("")}
                        >
                          <X size={18} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="licon solid"
                          aria-label={`${t("lilo.commands.confirm")} ${name}`}
                          title={t("lilo.commands.confirm")}
                          onClick={() => remove(kind, name)}
                        >
                          <Trash2 size={18} aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <div className="lbuttons">
                        <button
                          type="button"
                          role="switch"
                          className="lswitch"
                          aria-checked={on}
                          aria-label={name}
                          title={on ? t("lilo.on") : t("lilo.off")}
                          onClick={() =>
                            write(
                              "disabled",
                              on
                                ? [...data.disabled, id]
                                : data.disabled.filter((x) => x !== id),
                            )
                          }
                        />
                        <button
                          type="button"
                          className="licon"
                          aria-label={`${t("lilo.commands.edit")} ${name}`}
                          title={t("lilo.commands.edit")}
                          onClick={() => {
                            setAdding(false);
                            setEditing(id);
                          }}
                        >
                          <Pencil size={18} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="licon"
                          aria-label={`${t("lilo.remove")} ${name}`}
                          title={t("lilo.remove")}
                          onClick={() => setConfirming(id)}
                        >
                          <Trash2 size={18} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </main>
  );
};

export const PairsPage: React.FC<
  PageProps & { kind: "dictionary" | "snippets" }
> = ({ kind, data, write }) => {
  const { t } = useTranslation();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const rows = data[kind];

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!a.trim() || !b.trim()) return;
    write(kind, [
      [a.trim(), b.trim()],
      ...rows.filter(([x]) => x.toLowerCase() !== a.trim().toLowerCase()),
    ]);
    setA("");
    setB("");
  };

  return (
    <main className="lpage">
      <h1>{t(`lilo.tabs.${kind}`)}</h1>
      <p className="lhint">{t(`lilo.${kind}.hint`)}</p>
      <form className="lform" onSubmit={add}>
        <input
          className="linput"
          value={a}
          onChange={(e) => setA(e.target.value)}
          aria-label={t(`lilo.${kind}.from`)}
          placeholder={t(`lilo.${kind}.from`)}
        />
        <input
          className="linput"
          value={b}
          onChange={(e) => setB(e.target.value)}
          aria-label={t(`lilo.${kind}.to`)}
          placeholder={t(`lilo.${kind}.to`)}
        />
        <button type="submit" className="lprimary">
          {t("lilo.add")}
        </button>
      </form>
      {rows.length > 0 && (
        <div className="lcard llist">
          {rows.map(([from, to]) => (
            <div key={from} className="lline">
              <div className="lfrom">{from}</div>
              <div className="lto">{to}</div>
              <button
                type="button"
                className="lplain"
                onClick={() =>
                  write(
                    kind,
                    rows.filter(([x]) => x !== from),
                  )
                }
              >
                {t("lilo.remove")}
              </button>
            </div>
          ))}
        </div>
      )}
    </main>
  );
};

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const WAVES = [8, 14, 18, 12, 16, 10, 18, 14, 8, 12, 6];

export const ThemePage: React.FC = () => {
  const { t } = useTranslation();
  const [theme, setTheme] = useState<IslandTheme>(readTheme);
  const { bg, text, accent } = theme;
  const [dark, light] = [luminance(bg), luminance(text)].sort((x, y) => x - y);
  const lowContrast = (light + 0.05) / (dark + 0.05) < 4.5;

  const pick = (next: IslandTheme) => {
    setTheme(next);
    saveTheme(next);
    emit("lilo-config-changed");
  };

  return (
    <main className="lpage">
      <h1>{t("lilo.tabs.theme")}</h1>
      <div className="lpreview">
        <div className="lpreview-wave" style={{ background: bg }}>
          {WAVES.map((height, i) => (
            <span key={i} style={{ height, background: accent }} />
          ))}
        </div>
        <div
          className="lpreview-answer"
          style={{ background: bg, color: text }}
        >
          <span>{t("lilo.theme.sample")}</span>
          <strong>350</strong>
        </div>
      </div>
      <div className="lbuttons">
        {PRESETS.map((preset) => {
          const on =
            preset.bg === bg &&
            preset.text === text &&
            preset.accent === accent;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={on}
              className={`lpreset ${on ? "on" : ""}`}
              onClick={() => pick(preset)}
            >
              <span
                style={{ background: preset.bg, borderColor: preset.accent }}
              />
              {t(`lilo.theme.${preset.id}`)}
            </button>
          );
        })}
      </div>
      <div className="lcard llist">
        {(["bg", "text", "accent"] as const).map((key) => (
          <label key={key} className="lline lcolor">
            {t(`lilo.theme.${key}`)}
            <input
              type="color"
              value={theme[key]}
              onChange={(e) => pick({ ...theme, [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      {lowContrast && (
        <div className="lwarn" role="status">
          {t("lilo.theme.lowContrast")}
        </div>
      )}
    </main>
  );
};
