import { useCallback, useEffect, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { load, type Store } from "@tauri-apps/plugin-store";

export type Pair = [string, string];

export interface LiloData {
  dictionary: Pair[];
  snippets: Pair[];
  /** Commands switched off, as "kind:name". */
  disabled: string[];
  /** Whether the island stays on screen between uses. */
  idle: boolean;
}

const EMPTY: LiloData = {
  dictionary: [],
  snippets: [],
  disabled: [],
  idle: true,
};

// Rust reads the same file (src-tauri/src/words.rs).
let store: Promise<Store> | null = null;
const open = () =>
  (store ??= load("lilo.json", { autoSave: false, defaults: {} }));

export const useLiloData = () => {
  const [data, setData] = useState<LiloData>(EMPTY);

  useEffect(() => {
    open()
      .then(async (s) => {
        const next = { ...EMPTY };
        for (const key of Object.keys(EMPTY) as (keyof LiloData)[]) {
          const value = await s.get(key);
          if (value !== undefined && value !== null) {
            Object.assign(next, { [key]: value });
          }
        }
        setData(next);
      })
      .catch((e) => console.error("Failed to load lilo.json:", e));
  }, []);

  const write = useCallback(
    async <K extends keyof LiloData>(key: K, value: LiloData[K]) => {
      setData((current) => ({ ...current, [key]: value }));
      const s = await open();
      await s.set(key, value);
      await s.save();
      await emit("lilo-config-changed");
    },
    [],
  );

  return { data, write };
};

const bare = (word: string) =>
  word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** The one stretch of words a correction changed, as a Dictionary entry. */
export const learnedPair = (before: string, after: string): Pair | null => {
  const a = before.trim().split(/\s+/);
  const b = after.trim().split(/\s+/);
  const same = (x: string, y: string) =>
    bare(x).toLowerCase() === bare(y).toLowerCase();

  let start = 0;
  while (start < a.length && start < b.length && same(a[start], b[start])) {
    start++;
  }
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    same(a[a.length - 1 - end], b[b.length - 1 - end])
  ) {
    end++;
  }
  const heard = a.slice(start, a.length - end);
  const correct = b.slice(start, b.length - end);
  if (!heard.length || !correct.length) return null;
  if (heard.length > 4 || correct.length > 4) return null;
  const pair: Pair = [bare(heard.join(" ")), bare(correct.join(" "))];
  return pair[0] && pair[1] ? pair : null;
};
