import { dayKey, noteCreatedAt, type Entity } from "./model";
export type PracticeType = "all" | "word" | "grammar";
export interface PracticeFilter {
  type: PracticeType;
  scope: "all" | "today" | "day";
  day?: string;
}
export function creationDay(note: Entity, timezone: string) {
  const date = noteCreatedAt(note);
  return date ? dayKey(date, timezone) : undefined;
}
export function addedPerDay(entities: Entity[], timezone: string) {
  const days = new Map<string, number>();
  for (const note of entities.filter(e => e.kind === "note")) {
    const day = creationDay(note, timezone);
    if (day) days.set(day, (days.get(day) ?? 0) + 1);
  }
  return days;
}
export function practiceCandidates(entities: Entity[], filter: PracticeFilter, timezone: string, now = new Date()) {
  const day = filter.scope === "today" ? dayKey(now, timezone) : filter.scope === "day" ? filter.day : undefined;
  return entities.filter(e => e.kind === "note" && !e.deleted && !e.data.paused
    && (filter.type === "all" || e.data.type === filter.type)
    && (filter.scope === "all" || (day && creationDay(e, timezone) === day)))
    .sort((a, b) => a.id.localeCompare(b.id));
}
export function shuffled<T>(input: readonly T[], random = Math.random): T[] {
  const result = [...input];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
/** One cloze exercise per card: choosing 20 cards always means 20 questions. */
export function practiceDeck(notes: Entity[], count: number, mix = true, selected?: Set<string>, random = Math.random) {
  const unique = [...new Map(notes.map(note => [note.id, note])).values()];
  const chosen = selected ? unique.filter(note => selected.has(note.id))
    : shuffled(unique, random).slice(0, Math.min(unique.length, Math.max(0, Math.floor(count))));
  const chosenIds = new Set(chosen.map(note => note.id));
  const ordered = mix ? shuffled(chosen, random) : unique.filter(note => chosenIds.has(note.id));
  return ordered.map(note => note.id + ":cloze");
}
