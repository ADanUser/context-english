import { useSyncExternalStore } from "react";
import english from "./translations.json";
export type Language = "ru" | "en";
const key = "context-interface-language";
const catalog: Record<string, string> = english;
const listeners = new Set<() => void>();
function read(): Language {
  try {
    return localStorage.getItem(key) === "en" ? "en" : "ru";
  } catch {
    return "ru";
  }
}
let language: Language = typeof localStorage === "undefined" ? "ru" : read();
export function setLanguage(value: Language) {
  language = value;
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Still usable when storage is unavailable. */
  }
  document.documentElement.lang = value;
  document.title =
    value === "en"
      ? "Context — English in context"
      : "Context — английский в контексте";
  listeners.forEach((fn) => fn());
}
if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => {
    if (event.key === key) {
      language = read();
      document.documentElement.lang = language;
      listeners.forEach((fn) => fn());
    }
  });
export function translate(
  text: string,
  lang: Language,
  values: unknown[] = [],
) {
  const normalized = text.trim();
  const translated =
    lang === "en"
      ? (catalog[normalized] ?? catalog[text]?.trim() ?? normalized)
      : normalized;
  const prefix = text.match(/^\s*/)?.[0] ?? "",
    suffix = text.match(/\s*$/)?.[0] ?? "";
  return (prefix + translated + suffix).replace(/\{(\d+)\}/g, (_, n) =>
    String(values[Number(n)] ?? ""),
  );
}
export function translateError(text: string, lang: Language) {
  if (lang === "ru" || !/[А-Яа-яЁё]/.test(text)) return text;
  return catalog[text] ?? "Please check your input or try again.";
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function useI18n() {
  const current = useSyncExternalStore(
    subscribe,
    () => language,
    () => "ru" as Language,
  );
  return {
    language: current,
    setLanguage,
    t: (text: string, values?: unknown[]) => translate(text, current, values),
    errorText: (text: string) => translateError(text, current),
    locale: current === "en" ? "en-GB" : "ru-RU",
  };
}
