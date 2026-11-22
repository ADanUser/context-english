import { createEmptyCard, fsrs, Rating, type Card } from "ts-fsrs";
import { type Entity, type Note, type Settings, dayKey } from "./model.js";
const scheduler = fsrs({ request_retention: 0.9, enable_fuzz: false });
export function schedule(events: Entity[], createdAt: string): Card {
  let state = createEmptyCard(new Date(createdAt));
  for (const e of [...events].sort(
    (a, b) => a.data.at.localeCompare(b.data.at) || a.id.localeCompare(b.id),
  )) {
    state = scheduler.next(
      state,
      new Date(e.data.at),
      e.data.rating as Rating.Again | Rating.Hard | Rating.Good | Rating.Easy,
    ).card;
  }
  return state;
}
export interface Exercise {
  id: string;
  note: Entity;
  mode: "cloze" | "recognition";
  card: Card;
  events: Entity[];
}
export function exercises(entities: Entity[]): Exercise[] {
  const reviews = entities.filter((e) => e.kind === "review" && !e.deleted);
  return entities
    .filter((e) => e.kind === "note" && !e.deleted)
    .flatMap((note) => {
      const n = note.data as Note;
      return (
        n.recognition && n.type === "word"
          ? ["cloze", "recognition"]
          : ["cloze"]
      ).map((mode) => {
        const events = reviews.filter(
          (e) => e.data.noteId === note.id && e.data.mode === mode,
        );
        return {
          id: note.id + ":" + mode,
          note,
          mode: mode as Exercise["mode"],
          events,
          card: schedule(events, note.updatedAt),
        };
      });
    });
}
export function queues(
  entities: Entity[],
  settings: Settings,
  type: "word" | "grammar",
  now = new Date(),
) {
  const all = exercises(entities).filter(
    (e) => e.note.data.type === type && !e.note.data.paused,
  );
  const today = dayKey(now, settings.timezone);
  const firstReviews = new Map<string, string>();
  for (const e of entities.filter(
    (e) => e.kind === "review" && !e.deleted && e.data.type === type,
  )) {
    const key = e.data.noteId + ":" + e.data.mode;
    if (!firstReviews.has(key) || e.data.at < firstReviews.get(key)!)
      firstReviews.set(key, e.data.at);
  }
  const introduced = [...firstReviews.values()].filter(
    (at) => dayKey(at, settings.timezone) === today,
  ).length;
  const reviews = all
    .filter((e) => e.events.length && e.card.due <= now)
    .sort((a, b) => +a.card.due - +b.card.due);
  const fresh = all
    .filter((e) => !e.events.length)
    .sort(
      (a, b) =>
        a.note.updatedAt.localeCompare(b.note.updatedAt) ||
        a.id.localeCompare(b.id),
    );
  const dailyLimit = type === "word" ? settings.wordLimit : settings.grammarLimit;
  const limit = Math.max(0, dailyLimit - introduced);
  const upcoming = all.filter((e) => e.events.length && e.card.due > now)
    .sort((a, b) => +a.card.due - +b.card.due || a.id.localeCompare(b.id));
  return {
    practice: [...all].sort((a, b) => a.id.localeCompare(b.id)),
    nextDue: upcoming[0]?.card.due ?? null,
    dailyLimit,
    waiting: Math.max(0, fresh.length - Math.min(fresh.length, limit)),
    reviews,
    fresh,
    available: [...reviews, ...fresh.slice(0, limit)],
    newToday: Math.min(fresh.length, limit),
  };
}
export function intervalLabel(ex: Exercise, rating: number, locale = "ru-RU") {
  const card = scheduler.next(
    ex.card,
    new Date(),
    rating as 1 | 2 | 3 | 4,
  ).card;
  const minutes = Math.max(1, Math.round((+card.due - Date.now()) / 60000));
  return minutes < 60
    ? `${minutes} ${locale.startsWith("en") ? "min" : "мин"}`
    : minutes < 1440
      ? `${Math.round(minutes / 60)} ${locale.startsWith("en") ? "h" : "ч"}`
      : `${Math.round(minutes / 1440)} ${locale.startsWith("en") ? "d" : "д"}`;
}
