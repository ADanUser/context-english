import { describe, it, expect } from "vitest";
import {
  blankNote,
  cloze,
  dayKey,
  defaults,
  type Entity,
} from "../shared/model";
import { schedule, queues, exercises } from "../shared/scheduler";
const note: Entity = {
  id: "n",
  kind: "note",
  rev: 1,
  deleted: false,
  updatedAt: "2026-11-20T00:00:00.000Z",
  data: {
    ...blankNote(),
    sentence: "I had had lunch.",
    start: 6,
    end: 9,
    meaning: "съел",
  },
};
const review = (id: string, at: string, rating = 3): Entity => ({
  id,
  kind: "review",
  rev: 1,
  deleted: false,
  updatedAt: at,
  data: { noteId: "n", mode: "cloze", type: "word", at, rating },
});
describe("learning behavior", () => {
  it("hides the selected repeated occurrence", () =>
    expect(cloze(note.data)).toBe("I had  […]  lunch."));
  it("replays in stable order regardless of arrival", () => {
    const a = review("a", "2026-11-20T01:00:00.000Z"),
      b = review("b", "2026-11-21T01:00:00.000Z", 1);
    expect(schedule([b, a], note.updatedAt)).toEqual(
      schedule([a, b], note.updatedAt),
    );
  });
  it("uses local day boundaries", () =>
    expect(dayKey("2026-11-19T20:00:00Z", "Asia/Yekaterinburg")).toBe(
      "2026-11-20",
    ));
  it("keeps recognition scheduling independent", () => {
    const list = exercises([
      { ...note, data: { ...note.data, recognition: true } },
      review("r", "2026-11-20T01:00:00.000Z"),
    ]);
    expect(list[0].events).toHaveLength(1);
    expect(list[1].events).toHaveLength(0);
  });
  it("limits new exercises and prioritizes due cards", () => {
    const entities = [
      note,
      { ...note, id: "b" },
      review("r", "2026-11-20T01:00:00.000Z", 1),
    ];
    const q = queues(
      entities,
      { ...defaults, wordLimit: 1 },
      "word",
      new Date("2026-11-20T03:00:00Z"),
    );
    expect(q.newToday).toBe(0);
    expect(q.available[0].note.id).toBe("n");
  });
  it("separates grammar and paused cards", () => {
    const list = [
      note,
      { ...note, id: "g", data: { ...note.data, type: "grammar" } },
      { ...note, id: "p", data: { ...note.data, paused: true } },
    ];
    expect(queues(list, defaults, "word").available).toHaveLength(1);
    expect(queues(list, defaults, "grammar").available).toHaveLength(1);
  });
  it("offers free practice despite zero allowance and future due dates, without paused or deleted cards", () => {
    const entities = [note,
      {...note, id: "new", data: {...note.data, recognition: true}},
      {...note, id: "paused", data: {...note.data, paused: true}},
      {...note, id: "deleted", deleted: true},
      review("easy", "2026-11-20T01:00:00.000Z", 4),
    ];
    const before = structuredClone(entities);
    const q = queues(entities, {...defaults, wordLimit: 0}, "word", new Date("2026-11-20T03:00:00Z"));
    expect(q.available).toHaveLength(0);
    expect(q.waiting).toBe(2);
    expect(q.practice.map(e => e.id).sort()).toEqual(["n:cloze", "new:cloze", "new:recognition"]);
    expect(q.nextDue).toEqual(schedule([entities[4]], note.updatedAt).due);
    expect(entities).toEqual(before);
  });
  it("shows waiting new exercises today and releases the daily allowance after local midnight", () => {
    const entities = [note, {...note, id: "new"}, review("r", "2026-11-20T18:59:00.000Z", 4)];
    const settings = {...defaults, wordLimit: 1};
    const today = queues(entities, settings, "word", new Date("2026-11-20T18:59:30Z"));
    expect(today.newToday).toBe(0);
    expect(today.waiting).toBe(1);
    const tomorrow = queues(entities, settings, "word", new Date("2026-11-20T19:00:00Z"));
    expect(tomorrow.newToday).toBe(1);
    expect(tomorrow.waiting).toBe(0);
  });

});
