import { describe, it, expect } from "vitest";
import { blankNote, noteCreatedAt, stampNoteCreation, type Entity } from "../shared/model";
import { addedPerDay, creationDay, practiceCandidates, practiceDeck, shuffled } from "../shared/practice";
const note = (id: string, createdAt?: string): Entity => ({id, kind: "note", rev: 3, deleted: false,
  updatedAt: "2026-11-29T12:00:00.000Z", data: {...blankNote(), sentence: "I like tea.", start: 7, end: 10, meaning: "чай", ...(createdAt ? {createdAt} : {})}});
describe("addition dates and custom practice", () => {
  it("distinguishes creation from editing and legacy unknown dates", () => {
    const old = note("old", "2026-11-20T12:00:00.000Z");
    expect(stampNoteCreation({...old.data, createdAt: "2099-01-01T00:00:00Z"}, old, old.updatedAt).createdAt).toBe(old.data.createdAt);
    expect(creationDay(old, "Asia/Yekaterinburg")).toBe("2026-11-20");
    expect(noteCreatedAt(note("unknown"))).toBeUndefined();
    expect(stampNoteCreation(note("unknown").data, note("unknown"), old.updatedAt).createdAt).toBeUndefined();
    expect(noteCreatedAt({...note("first"), rev: 1})).toBe("2026-11-29T12:00:00.000Z");
  });
  it("groups addition history by local day including deleted cards, excluding unknown dates", () => {
    const before = note("before", "2026-11-28T18:59:59.000Z"), after = note("after", "2026-11-28T19:00:00.000Z");
    const removed = {...note("removed", after.data.createdAt), deleted: true};
    expect([...addedPerDay([before, after, removed, note("unknown")], "Asia/Yekaterinburg")]).toEqual([["2026-11-28", 1], ["2026-11-29", 2]]);
  });
  it("filters exact selected day, today, type and excludes paused and deleted cards", () => {
    const today = note("today", "2026-11-29T01:00:00.000Z"), yesterday = note("yesterday", "2026-11-28T01:00:00.000Z");
    const grammar = {...note("grammar", today.data.createdAt), data: {...today.data, type: "grammar"}};
    const all = [today, yesterday, grammar, {...today, id: "paused", data: {...today.data, paused: true}}, {...today, id: "deleted", deleted: true}, note("unknown")];
    expect(practiceCandidates(all, {type: "all", scope: "today"}, "Asia/Yekaterinburg", new Date("2026-11-29T12:00Z")).map(e => e.id)).toEqual(["grammar", "today"]);
    expect(practiceCandidates(all, {type: "word", scope: "day", day: "2026-11-28"}, "Asia/Yekaterinburg").map(e => e.id)).toEqual(["yesterday"]);
    expect(practiceCandidates(all, {type: "all", scope: "all"}, "Asia/Yekaterinburg")).toHaveLength(4);
  });
  it("samples exactly twenty different cards, one question per card", () => {
    const notes = Array.from({length: 30}, (_, i) => ({...note(String(i)), data: {...note(String(i)).data, recognition: true}}));
    const before = structuredClone(notes);
    const deck = practiceDeck(notes, 20, true, undefined, () => 0.25);
    expect(deck).toHaveLength(20); expect(new Set(deck).size).toBe(20);
    expect(deck.every(id => id.endsWith(":cloze"))).toBe(true);
    expect(notes).toEqual(before);
  });
  it("clamps requested size and honours manual selection without duplicates", () => {
    const a = note("a"), b = note("b");
    expect(practiceDeck([a, a, b], 20, false)).toEqual(["a:cloze", "b:cloze"]);
    expect(practiceDeck([a, b], 20, false, new Set(["b", "missing"]))).toEqual(["b:cloze"]);
    expect(practiceDeck([a], 0)).toEqual([]);
    expect(shuffled([1, 2, 3], () => 0)).toEqual([2, 3, 1]);
  });
});
