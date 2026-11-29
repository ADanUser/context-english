import Dexie, { type Table } from "dexie";
import {
  type Entity,
  type Operation,
  type Kind,
  type Settings,
  defaults,
  backupSchema,
  validateData,
  stampNoteCreation,
} from "../shared/model";
export class LocalDB extends Dexie {
  entities!: Table<Entity, string>;
  outbox!: Table<Operation, string>;
  meta!: Table<{ key: string; value: any }, string>;
  constructor(name = "context-english") {
    super(name);
    this.version(1).stores({
      entities: "id,kind",
      outbox: "id,entityId,at",
      meta: "key",
    });
  }
}
export const activeUser: { id: string; username: string } | null =
  typeof localStorage === "undefined"
    ? null
    : JSON.parse(localStorage.getItem("context-user") ?? "null");
export const db = new LocalDB(
  activeUser && activeUser.id !== "owner"
    ? "context-user-" + activeUser.id
    : activeUser
      ? "context-english"
      : "context-guest",
);
export async function enterAccount(user: { id: string; username: string }) {
  if (running) await running;
  localStorage.setItem("context-user", JSON.stringify(user));
  location.reload();
}
export async function logoutAccount() {
  await sync();
  if (await db.outbox.count())
    throw new Error(
      "Сначала подключитесь к сети и синхронизируйте изменения перед выходом",
    );
  await api("/api/auth/logout", { method: "POST", body: "{}" });
  await db.transaction("rw", [db.entities, db.outbox, db.meta], async () => {
    await db.entities.clear();
    await db.outbox.clear();
    await db.meta.clear();
  });
  db.close();
  localStorage.removeItem("context-user");
  location.reload();
}
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key === "context-user") location.reload();
  });
export async function save(
  kind: Exclude<Kind, "conflict">,
  data: any,
  id: string = crypto.randomUUID(),
  deleted = false,
  resolve?: string[],
) {
  if (!deleted) data = validateData(kind, data);
  await db.transaction("rw", [db.entities, db.outbox], async () => {
    const previous = await db.entities.get(id);
    const at = new Date().toISOString();
    if (kind === "note") data = stampNoteCreation(data, previous, at);
    const op: Operation = {
      id: crypto.randomUUID(),
      entityId: id,
      kind,
      baseRev: previous?.rev ?? 0,
      baseVersion: previous?.version,
      deleted,
      data,
      at,
      resolve,
    };
    await db.outbox.put(op);
    await db.entities.put({
      id,
      kind,
      rev: op.baseRev + 1,
      deleted,
      data,
      updatedAt: at,
      version: op.id,
    });
    if (resolve)
      for (const cid of resolve)
        await db.entities.update(cid, { deleted: true });
  });
  void sync();
  return id;
}
export async function api(path: string, options: RequestInit = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(activeUser ? { "X-Account-Id": activeUser.id } : {}),
      ...options.headers,
    },
  });
  if (!res.ok) {
    let message = "Ошибка соединения";
    try {
      message = (await res.json()).error ?? message;
    } catch {}
    throw Object.assign(new Error(message), { status: res.status });
  }
  return res.json();
}
let running: Promise<void> | null = null;
export function sync() {
  if (running) return running;
  running = performSync().finally(() => {
    running = null;
  });
  return running;
}
async function performSync() {
  if (!navigator.onLine || !activeUser) return;
  await db.meta.put({ key: "syncing", value: true });
  try {
    const identity = await api("/api/auth/me");
    if (identity.user.id !== activeUser.id)
      throw Object.assign(
        new Error("В браузере открыт другой аккаунт. Войдите заново."),
        { status: 401 },
      );
    for (;;) {
      const candidates = (await db.outbox.toArray()).sort(
        (a, b) => a.at.localeCompare(b.at) || a.baseRev - b.baseRev,
      );
      const operations: Operation[] = [];
      let bytes = 0;
      for (const op of candidates) {
        const size = new TextEncoder().encode(JSON.stringify(op)).length;
        if (
          operations.length &&
          (bytes + size > 3000000 || operations.length === 500)
        )
          break;
        operations.push(op);
        bytes += size;
      }
      if (!operations.length) break;
      const result = await api("/api/sync/push", {
        method: "POST",
        body: JSON.stringify({ operations }),
      });
      await db.outbox.bulkDelete(result.results.map((r: any) => r.id));
    }
    const remote: Entity[] = [];
    let cursor: string | null = null;
    do {
      const page = await api(
        "/api/sync/pull" +
          (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
      );
      remote.push(...page.entities);
      cursor = page.nextCursor ?? null;
    } while (cursor);
    const result = { entities: remote };
    await db.transaction("rw", [db.entities, db.outbox, db.meta], async () => {
      const pending = new Set(
        (await db.outbox.toArray()).map((o) => o.entityId),
      );
      for (const entity of result.entities as Entity[])
        if (!pending.has(entity.id)) await db.entities.put(entity);
      await db.meta.bulkPut([
        { key: "initialized", value: true },
        { key: "lastSync", value: new Date().toISOString() },
        { key: "syncError", value: null },
        { key: "needLogin", value: false },
      ]);
    });
    void navigator.storage?.persist?.().catch(() => false);
  } catch (err) {
    await db.meta.put({ key: "syncError", value: (err as Error).message });
    if ((err as any).status === 401)
      await db.meta.put({ key: "needLogin", value: true });
  } finally {
    await db.meta.put({ key: "syncing", value: false });
  }
}
export function settingsOf(entities: Entity[]): Settings {
  return (
    entities.find((e) => e.id === "settings" && !e.deleted)?.data ?? defaults
  );
}
export async function exportBackup() {
  return {
    format: "context-english",
    version: 1,
    entities: (await db.entities.toArray()).filter(
      (e) => e.kind !== "conflict",
    ),
  };
}
export async function restoreBackup(input: unknown) {
  const backup = backupSchema.parse(input);
  for (const e of backup.entities) if (!e.deleted) validateData(e.kind, e.data);
  const pending = await db.outbox.count();
  if (pending) throw new Error("Сначала синхронизируйте текущие изменения");
  await db.transaction("rw", [db.entities, db.outbox], async () => {
    for (const e of backup.entities) {
      const current = await db.entities.get(e.id);
      if (e.kind === "review" && current) continue;
      const at = new Date().toISOString();
      const operationId = crypto.randomUUID();
      await db.outbox.put({
        id: operationId,
        entityId: e.id,
        kind: e.kind,
        baseRev: current?.rev ?? 0,
        baseVersion: current?.version,
        deleted: e.deleted,
        data: e.data,
        at,
      });
      await db.entities.put({
        ...e,
        rev: (current?.rev ?? 0) + 1,
        updatedAt: at,
        version: operationId,
      });
    }
  });
  await sync();
}
export function download(
  name: string,
  content: string,
  mime = "application/json",
) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function csv(entities: Entity[]) {
  const escape = (v: string) =>
    '"' + (/^[=+@\-\t\r]/.test(v) ? "'" : "") + v.replaceAll('"', '""') + '"';
  return (
    "\uFEFF" +
    [
      [
        "Тип",
        "Предложение",
        "Ответ",
        "Значение",
        "Перевод",
        "Объяснение",
        "Теги",
      ],
      ...entities
        .filter((e) => e.kind === "note" && !e.deleted)
        .map((e) => {
          const n = e.data;
          return [
            n.type,
            n.sentence,
            n.sentence.slice(n.start, n.end),
            n.meaning,
            n.translation,
            n.explanation,
            n.tags.join(", "),
          ];
        }),
    ]
      .map((row) => row.map(escape).join(","))
      .join("\r\n")
  );
}

/** Local-only practice progress: no review events or sync operations. */
export async function ensurePracticeRound(key: string) {
  return db.transaction("rw", db.meta, async () => {
    const previous = await db.meta.get(key);
    if (previous) return previous.value as import("../shared/practice").PracticeRound;
    const round: import("../shared/practice").PracticeRound = {id: crypto.randomUUID(), seen: [], repeat: []};
    await db.meta.put({key, value: round});
    return round;
  });
}
export async function completePracticeCard(key: string, roundId: string, noteId: string, repeat: boolean) {
  await db.transaction("rw", db.meta, async () => {
    const row = await db.meta.get(key);
    const round = row?.value as import("../shared/practice").PracticeRound | undefined;
    if (!round || round.id !== roundId) throw new Error("Круг практики изменился. Открой новый набор.");
    const queue = round.repeat.filter(id => id !== noteId);
    if (repeat) queue.push(noteId);
    await db.meta.put({key, value: {...round, seen: [...new Set([...round.seen, noteId])], repeat: queue}});
  });
}
export async function resetPracticeRound(key: string, expectedId?: string) {
  return db.transaction("rw", db.meta, async () => {
    const previous = await db.meta.get(key);
    if (expectedId && previous?.value.id !== expectedId) throw new Error("Круг практики изменился. Открой новый набор.");
    const round: import("../shared/practice").PracticeRound = {id: crypto.randomUUID(), seen: [], repeat: []};
    await db.meta.put({key, value: round});
    return round;
  });
}
