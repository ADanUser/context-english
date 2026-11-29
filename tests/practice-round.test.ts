import "fake-indexeddb/auto";
import {it, expect, afterEach} from "vitest";
import {db, ensurePracticeRound, completePracticeCard, resetPracticeRound} from "../src/db";
import {roundDeck, roundPool, practiceRoundKey} from "../shared/practice";
import {blankNote, type Entity} from "../shared/model";
const notes: Entity[] = Array.from({length: 49}, (_, i) => ({id: String(i), kind: "note", rev: 1, deleted: false, updatedAt: "2026-11-29T12:00:00Z", data: blankNote()}));
afterEach(async () => {await db.meta.clear(); await db.entities.clear(); await db.outbox.clear();});
it("takes disjoint 20, 20, 9 batches and only resets explicitly", async () => {
  const round = await ensurePracticeRound("round");
  const seen = new Set<string>();
  for (const size of [20, 20, 9]) {
    const current = await ensurePracticeRound("round"), deck = roundDeck(notes, 20, current);
    expect(deck).toHaveLength(size);
    for (const exercise of deck) {
      const id = exercise.split(":")[0]; expect(seen.has(id)).toBe(false); seen.add(id);
      await completePracticeCard("round", round.id, id, false);
    }
  }
  expect(roundDeck(notes, 20, await ensurePracticeRound("round"))).toEqual([]);
  expect((await resetPracticeRound("round", round.id)).seen).toEqual([]);
  expect(await db.entities.count()).toBe(0);expect(await db.outbox.count()).toBe(0);
});
it("prioritises marks, carries overflow forward, removes unmarked repeats and persists between batches", async () => {
  const round = await ensurePracticeRound("flags");
  for (const note of notes.slice(0, 5)) await completePracticeCard("flags", round.id, note.id, true);
  const first = roundDeck(notes, 2, await ensurePracticeRound("flags"), false);
  expect(first).toEqual(["0:cloze", "1:cloze"]);
  await completePracticeCard("flags", round.id, "0", false);
  await completePracticeCard("flags", round.id, "1", false);
  const saved = await ensurePracticeRound("flags");
  expect(saved.repeat).toEqual(["2", "3", "4"]);
  const next = roundDeck(notes, 5, saved, false);
  expect(next.slice(0, 3)).toEqual(["2:cloze", "3:cloze", "4:cloze"]);
  expect(next).not.toContain("0:cloze"); expect(next).not.toContain("1:cloze");
  await completePracticeCard("flags", round.id, "2", true);
  expect((await ensurePracticeRound("flags")).repeat).toEqual(["3", "4", "2"]);
});
it("counts only confirmed cards, handles new and removed cards, and rejects stale round writes", async () => {
  const round = await ensurePracticeRound("changes");
  const drawn = roundDeck(notes, 5, round);
  expect((await ensurePracticeRound("changes")).seen).toEqual([]);
  await completePracticeCard("changes", round.id, drawn[0].split(":")[0], false);
  const current = await ensurePracticeRound("changes");
  expect(roundPool(notes, current).available).toBe(48);
  expect(roundPool([...notes, {...notes[0], id: "new"}], current).available).toBe(49);
  expect(roundPool([], current).available).toBe(0);
  await resetPracticeRound("changes", round.id);
  await expect(completePracticeCard("changes", round.id, "old", true)).rejects.toThrow();
});
it("uses one circle for today and its calendar date, independent of batch size", () => {
  const now = new Date("2026-11-29T12:00Z"), tz = "Asia/Yekaterinburg";
  expect(practiceRoundKey({scope: "today", type: "all"}, tz, now)).toBe(practiceRoundKey({scope: "day", type: "all", day: "2026-11-29"}, tz, now));
  expect(practiceRoundKey({scope: "all", type: "word"}, tz, now)).not.toBe(practiceRoundKey({scope: "all", type: "all"}, tz, now));
});
