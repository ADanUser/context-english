import { z } from "zod";
export const noteSchema = z
  .object({
    type: z.enum(["word", "grammar"]),
    createdAt: z.string().datetime().optional(),
    sentence: z.string().min(1).max(5000),
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    meaning: z.string().min(1).max(2000),
    translation: z.string().max(5000).default(""),
    explanation: z.string().max(5000).default(""),
    tags: z.array(z.string().max(80)).max(30).default([]),
    source: z.string().max(2000).default(""),
    textId: z.string().nullable().default(null),
    recognition: z.boolean().default(false),
    paused: z.boolean().default(false),
  })
  .refine(
    (n) => n.end > n.start && n.end <= n.sentence.length,
    "Выделите фрагмент внутри предложения",
  );
export const textSchema = z.object({
  title: z.string().min(1).max(300),
  body: z.string().min(1).max(200000),
  source: z.string().max(2000).default(""),
});
export const settingsSchema = z.object({
  wordLimit: z.number().int().min(0).max(100),
  grammarLimit: z.number().int().min(0).max(100),
  timezone: z.string().refine((s) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: s });
      return true;
    } catch {
      return false;
    }
  }),
  theme: z.enum(["light", "dark", "system"]),
});
export const reviewSchema = z.object({
  noteId: z.string(),
  mode: z.enum(["cloze", "recognition"]),
  type: z.enum(["word", "grammar"]),
  rating: z.number().int().min(1).max(4),
  at: z.string().datetime(),
});
export type Note = z.infer<typeof noteSchema>;
export type Reading = z.infer<typeof textSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type Review = z.infer<typeof reviewSchema>;
export const defaults: Settings = {
  wordLimit: 5,
  grammarLimit: 2,
  timezone: "Asia/Yekaterinburg",
  theme: "system",
};
export type Kind = "note" | "text" | "settings" | "review" | "conflict";
export interface Entity {
  id: string;
  kind: Kind;
  rev: number;
  deleted: boolean;
  data: any;
  updatedAt: string;
  version?: string;
}
export interface Operation {
  id: string;
  entityId: string;
  kind: Exclude<Kind, "conflict">;
  baseRev: number;
  baseVersion?: string;
  deleted: boolean;
  data: any;
  at: string;
  resolve?: string[];
}
export interface Conflict {
  entityId: string;
  kind: Kind;
  proposed: Entity;
  current: Entity;
  operationId: string;
}
export const operationSchema = z.object({
  id: z.string().uuid(),
  entityId: z.string().min(1).max(100),
  kind: z.enum(["note", "text", "settings", "review"]),
  baseRev: z.number().int().nonnegative(),
  baseVersion: z.string().optional(),
  deleted: z.boolean(),
  data: z.unknown(),
  at: z.string().datetime(),
  resolve: z.array(z.string()).max(100).optional(),
});
export function validateData(kind: Kind, data: unknown) {
  switch (kind) {
    case "note":
      return noteSchema.parse(data);
    case "text":
      return textSchema.parse(data);
    case "settings":
      return settingsSchema.parse(data);
    case "review":
      return reviewSchema.parse(data);
    default:
      throw new Error("Invalid kind");
  }
}
export const backupSchema = z.object({
  format: z.literal("context-english"),
  version: z.literal(1),
  entities: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        kind: z.enum(["note", "text", "settings", "review"]),
        deleted: z.boolean(),
        data: z.unknown(),
      }),
    )
    .max(100000),
});
export function blankNote(): Note {
  return {
    type: "word",
    sentence: "",
    start: 0,
    end: 0,
    meaning: "",
    translation: "",
    explanation: "",
    tags: [],
    source: "",
    textId: null,
    recognition: false,
    paused: false,
  };
}
export function cloze(n: Note) {
  return n.sentence.slice(0, n.start) + " […] " + n.sentence.slice(n.end);
}
export function dayKey(at: string | Date, tz: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(at));
}

/** Legacy first revisions have an exact creation time; edits do not. */
export function noteCreatedAt(entity: Entity | undefined): string | undefined {
  if (!entity || entity.kind !== "note") return undefined;
  const date = entity.data?.createdAt ?? (entity.rev === 1 && !entity.deleted ? entity.updatedAt : undefined);
  return typeof date === "string" && Number.isFinite(Date.parse(date)) ? date : undefined;
}
export function stampNoteCreation(data: any, previous: Entity | undefined, at: string) {
  const createdAt = noteCreatedAt(previous) ?? data?.createdAt ?? (!previous ? at : undefined);
  return createdAt ? {...data, createdAt} : data;
}
