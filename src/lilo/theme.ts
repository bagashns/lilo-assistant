/** Island colours and read-aloud. The overlay is a second webview of the same
 * origin, so localStorage is shared with it. */

export interface IslandTheme {
  bg: string;
  text: string;
  accent: string;
}

export const PRESETS: (IslandTheme & { id: string })[] = [
  { id: "black", bg: "#0a0a0a", text: "#ffffff", accent: "#ffffff" },
  { id: "gray", bg: "#3a3a3c", text: "#ffffff", accent: "#ffffff" },
  { id: "orange", bg: "#0a0a0a", text: "#ffffff", accent: "#d97757" },
  { id: "white", bg: "#ffffff", text: "#1a1a19", accent: "#1a1a19" },
];

const THEME_KEY = "lilo-theme";
const SPEAK_KEY = "lilo-speak";

export const readTheme = (): IslandTheme => {
  try {
    const saved = JSON.parse(localStorage.getItem(THEME_KEY) ?? "null");
    if (saved?.bg && saved.text && saved.accent) return saved;
  } catch {
    // A damaged value falls back to the default.
  }
  return PRESETS[0];
};

export const saveTheme = ({ bg, text, accent }: IslandTheme) =>
  localStorage.setItem(THEME_KEY, JSON.stringify({ bg, text, accent }));

export const applyIslandTheme = () => {
  const { bg, text, accent } = readTheme();
  const style = document.documentElement.style;
  style.setProperty("--ibg", bg);
  style.setProperty("--itext", text);
  style.setProperty("--iaccent", accent);
};

export const readSpeak = () => localStorage.getItem(SPEAK_KEY) === "1";

export const saveSpeak = (on: boolean) =>
  localStorage.setItem(SPEAK_KEY, on ? "1" : "0");

/** Reads an answer out with the Windows voice, without its markdown signs. */
export const speak = (markdown: string) => {
  const plain = markdown
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, "")
    .replace(/[*_`#>|]/g, " ");
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(plain);
  utterance.lang = "id-ID";
  window.speechSynthesis.speak(utterance);
};
