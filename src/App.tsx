import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useRegisterSW } from "virtual:pwa-register/react";
import {
  BookOpen,
  Check,
  ChevronRight,
  Cloud,
  CloudOff,
  Download,
  Flame,
  GraduationCap,
  Layers,
  Leaf,
  LoaderCircle,
  Plus,
  Search,
  Settings as SettingsIcon,
  Sun,
  Moon,
  RefreshCw,
  X,
  CheckCircle2,
  PenLine,
  Trash2,
  Pause,
  Play,
  ChartNoAxesColumn,
  LogIn,
} from "lucide-react";
import {
  db,
  activeUser,
  enterAccount,
  logoutAccount,
  save,
  sync,
  api,
  settingsOf,
  exportBackup,
  restoreBackup,
  download,
  csv,
} from "./db";
import {
  blankNote,
  cloze,
  dayKey,
  noteSchema,
  type Entity,
  type Note,
  type Reading,
  type Settings,
  type Conflict,
} from "../shared/model";
import {
  queues,
  exercises,
  intervalLabel,
  type Exercise,
} from "../shared/scheduler";
type Page = "today" | "library" | "texts" | "progress" | "settings";
const nav = [
  { id: "today", name: "Сегодня", icon: Sun },
  { id: "library", name: "Карточки", icon: Layers },
  { id: "texts", name: "Тексты", icon: BookOpen },
  { id: "progress", name: "Прогресс", icon: ChartNoAxesColumn },
  { id: "settings", name: "Настройки", icon: SettingsIcon },
] as const;
function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button className="icon-button" aria-label="Закрыть" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function Sentence({ note, hidden = false }: { note: Note; hidden?: boolean }) {
  return (
    <>
      {note.sentence.slice(0, note.start)}
      <mark>{hidden ? "•••" : note.sentence.slice(note.start, note.end)}</mark>
      {note.sentence.slice(note.end)}
    </>
  );
}
export default function App() {
  const entities = useLiveQuery(() => db.entities.toArray(), []) ?? [];
  const meta = useLiveQuery(() => db.meta.toArray(), []) ?? [];
  const pending = useLiveQuery(() => db.outbox.count(), []) ?? 0;
  const get = (key: string) => meta.find((m) => m.key === key)?.value;
  const settings = settingsOf(entities);
  const [page, setPage] = useState<Page>("today");
  const [editor, setEditor] = useState<{ note: Note; id?: string } | null>(
    null,
  );
  const [session, setSession] = useState<"word" | "grammar" | null>(null);
  const [login, setLogin] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [notice, setNotice] = useState("");
  const [clock, setClock] = useState(Date.now());
  const {
    offlineReady: [offlineReady],
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
      void sync();
    };
    const focus = () => {
      if (!document.hidden) void sync();
    };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    document.addEventListener("visibilitychange", focus);
    void sync();
    const t = setInterval(() => {
      setClock(Date.now());
      if (!document.hidden) void sync();
    }, 60000);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      document.removeEventListener("visibilitychange", focus);
    };
  }, []);
  useEffect(() => {
    if ("serviceWorker" in navigator)
      void navigator.serviceWorker.ready.then(() =>
        db.meta.put({ key: "appCached", value: true }),
      );
  }, []);
  useEffect(() => {
    const dark =
      settings.theme === "dark" ||
      (settings.theme === "system" &&
        matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [settings.theme]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 6000);
    return () => clearTimeout(t);
  }, [notice]);
  const act = async (fn: () => Promise<unknown>, success?: string) => {
    try {
      await fn();
      if (success) setNotice(success);
    } catch (e) {
      setNotice((e as Error).message);
    }
  };
  const active = entities.filter((e) => !e.deleted),
    notes = active.filter((e) => e.kind === "note");
  const conflicts = active.filter((e) => e.kind === "conflict");
  const word = queues(entities, settings, "word", new Date(clock));
  const grammar = queues(entities, settings, "grammar", new Date(clock));
  const today = dayKey(new Date(), settings.timezone);
  const reviews = active.filter((e) => e.kind === "review");
  const done = reviews.filter(
    (e) => dayKey(e.data.at, settings.timezone) === today,
  ).length;
  const initialized = get("initialized");
  function add(type: "word" | "grammar" = "word") {
    setEditor({ note: { ...blankNote(), type } });
  }
  return (
    <div className="app">
      <aside className="sidebar">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setPage("today");
            setSession(null);
          }}
        >
          <span className="brand-icon">
            <Layers size={24} />
          </span>
          context<span className="brand-dot">.</span>
        </a>
        <div className="side-caption">АНГЛИЙСКИЙ В КОНТЕКСТЕ</div>
        <nav>
          {nav.map((n) => (
            <button
              key={n.id}
              className={page === n.id ? "active" : ""}
              onClick={() => {
                setPage(n.id);
                setSession(null);
              }}
            >
              <n.icon size={20} />
              <span>{n.name}</span>
              {n.id === "today" &&
                word.available.length + grammar.available.length > 0 && (
                  <small>
                    {word.available.length + grammar.available.length}
                  </small>
                )}
            </button>
          ))}
        </nav>
        <div className="side-note">
          <Leaf size={22} />
          <p>
            Немного каждый день.
            <br />
            <strong>И слова остаются с тобой.</strong>
          </p>
        </div>
        <div className="profile">
          <div className="avatar">A2</div>
          <div>
            <strong>{activeUser?.username ?? "Мой английский"}</strong>
            <span>Личное пространство</span>
          </div>
        </div>
      </aside>
      <div className="main-wrap">
        <header className="topbar">
          <span className="mobile-brand">
            context<span>.</span>
          </span>
          <span className="breadcrumb">
            Моё пространство <ChevronRight size={14} />{" "}
            {nav.find((n) => n.id === page)?.name}
          </span>
          <button
            className="sync-status"
            onClick={() => (get("needLogin") ? setLogin(true) : void sync())}
          >
            {get("syncing") ? (
              <LoaderCircle size={16} className="spin" />
            ) : online ? (
              <Cloud size={16} />
            ) : (
              <CloudOff size={16} />
            )}
            <span>
              {!online
                ? "Без интернета"
                : get("needLogin")
                  ? "Войти для синхронизации"
                  : pending
                    ? `${pending} не отправлено`
                    : get("lastSync")
                      ? "Сохранено на сервере"
                      : "Подключить синхронизацию"}
            </span>
          </button>
          <button
            className="icon-button"
            aria-label="Переключить тему"
            onClick={() =>
              void act(() =>
                save(
                  "settings",
                  {
                    ...settings,
                    theme:
                      document.documentElement.dataset.theme === "dark"
                        ? "light"
                        : "dark",
                  },
                  "settings",
                ),
              )
            }
          >
            {document.documentElement.dataset.theme === "dark" ? (
              <Sun size={19} />
            ) : (
              <Moon size={19} />
            )}
          </button>
        </header>
        <main>
          {!initialized && (
            <div className="connect-banner">
              <div>
                <strong>Твоё личное место для английского</strong>
                <span>
                  Войди, чтобы загрузить библиотеку и подготовить её для занятий
                  офлайн.
                </span>
              </div>
              <button className="button small" onClick={() => setLogin(true)}>
                <LogIn size={16} /> Войти
              </button>
            </div>
          )}
          {initialized && get("needLogin") && (
            <div className="alert">
              Сессия истекла. Заниматься можно дальше —{" "}
              <button onClick={() => setLogin(true)}>
                войди для отправки результатов
              </button>
              .
            </div>
          )}
          {conflicts.length > 0 && (
            <ConflictPanel
              conflicts={conflicts}
              entities={entities}
              act={act}
            />
          )}
          {session ? (
            <Study
              type={session}
              entities={entities}
              settings={settings}
              onClose={() => setSession(null)}
              act={act}
            />
          ) : (
            <>
              {page === "today" && (
                <>
                  <div className="page-heading">
                    <div>
                      <div className="eyebrow">ТВОЙ ЕЖЕДНЕВНЫЙ РИТУАЛ</div>
                      <h1>
                        Слова становятся своими<span>.</span>
                      </h1>
                      <p>Вспоминай в контексте. Используй в жизни.</p>
                    </div>
                    <button className="button" onClick={() => add()}>
                      <Plus size={18} /> Добавить карточку
                    </button>
                  </div>
                  <section className="hero">
                    <div className="hero-copy">
                      <div className="pill">
                        <span /> МАЛЕНЬКИЙ ШАГ СЕГОДНЯ
                      </div>
                      <h2>
                        {word.available.length + grammar.available.length
                          ? "Вернём слова\nв память?"
                          : notes.length
                            ? "Хороший момент\nдля нового слова."
                            : "Каждое слово —\nчасть твоей истории."}
                      </h2>
                      <p>
                        {notes.length
                          ? "Несколько минут с твоими предложениями — и английский становится немного ближе."
                          : "Сохрани предложение, которое встретилось тебе сегодня. Мы поможем к нему вернуться."}
                      </p>
                      <button
                        className="button lime"
                        onClick={() =>
                          word.available.length
                            ? setSession("word")
                            : grammar.available.length
                              ? setSession("grammar")
                              : add()
                        }
                      >
                        {word.available.length + grammar.available.length
                          ? "Начать повторение"
                          : notes.length
                            ? "Добавить новое слово"
                            : "Создать первую карточку"}
                      </button>
                      <span className="hero-meta">
                        В своём темпе · Без лишней спешки
                      </span>
                    </div>
                    <div className="hero-art" aria-hidden="true">
                      <div className="orbit one" />
                      <div className="orbit two" />
                      <div className="floating-label">
                        in context, in memory
                      </div>
                      <div className="sample-card back" />
                      <div className="sample-card">
                        <div className="sample-top">
                          <span>СЛОВО В КОНТЕКСТЕ</span>
                          <BookOpen size={16} />
                        </div>
                        <p>
                          Make a little
                          <br />
                          <em>progress</em>
                          <br />
                          every day.
                        </p>
                        <div className="sample-divider" />
                        <span>прогресс · движение вперёд</span>
                        <div className="sample-foot">
                          <i />
                          <i />
                          <i className="selected" />
                          <i />
                        </div>
                      </div>
                      <div className="spark">✦</div>
                    </div>
                  </section>
                  <div className="metrics">
                    <div>
                      <span className="metric-icon green">
                        <Layers size={20} />
                      </span>
                      <div>
                        <strong>{notes.length}</strong>
                        <span>карточек в коллекции</span>
                      </div>
                    </div>
                    <div>
                      <span className="metric-icon amber">
                        <CheckCircle2 size={20} />
                      </span>
                      <div>
                        <strong>{done}</strong>
                        <span>повторений сегодня</span>
                      </div>
                    </div>
                    <div>
                      <span className="metric-icon blue">
                        <BookOpen size={20} />
                      </span>
                      <div>
                        <strong>
                          {active.filter((e) => e.kind === "text").length}
                        </strong>
                        <span>сохранённых текстов</span>
                      </div>
                    </div>
                  </div>
                  <div className="section-heading">
                    <h2>Твои занятия</h2>
                    <span>Один контекст — одно открытие</span>
                  </div>
                  <div className="queue-grid">
                    {[
                      {
                        type: "word" as const,
                        title: "Слова и выражения",
                        sub: "Вспоминай нужные слова в знакомых предложениях.",
                        q: word,
                        Icon: Layers,
                        color: "green",
                      },
                      {
                        type: "grammar" as const,
                        title: "Грамматика в контексте",
                        sub: "Замечай, как устроен язык, на своих примерах.",
                        q: grammar,
                        Icon: GraduationCap,
                        color: "purple",
                      },
                    ].map(({ type, title, sub, q, Icon, color }) => (
                      <article className="queue-card" key={type}>
                        <div className="queue-top">
                          <span className={`metric-icon ${color}`}>
                            <Icon size={23} />
                          </span>
                          <span className="tag">
                            {type === "word" ? "VOCABULARY" : "GRAMMAR"}
                          </span>
                        </div>
                        <h3>{title}</h3>
                        <p>{sub}</p>
                        <div className="queue-counts">
                          <span>
                            <strong>{q.reviews.length}</strong> повторить
                          </span>
                          <span>
                            <strong>{q.newToday}</strong> новых сегодня
                          </span>
                        </div>
                        <button
                          className="button secondary full"
                          onClick={() =>
                            q.available.length ? setSession(type) : add(type)
                          }
                        >
                          {q.available.length
                            ? "Начать занятие"
                            : "Добавить карточку"}
                        </button>
                      </article>
                    ))}
                  </div>
                  <section className="reading-strip">
                    <span className="reading-icon">
                      <BookOpen size={27} />
                    </span>
                    <div>
                      <h3>Лучшие слова — из твоих текстов</h3>
                      <p>
                        Добавь отрывок из статьи, книги или переписки и сохрани
                        то, что хочется запомнить.
                      </p>
                    </div>
                    <button
                      onClick={() => setPage("texts")}
                      className="text-button"
                    >
                      К текстам
                    </button>
                  </section>
                  <div className="footer-note">
                    <Leaf size={14} /> Не нужно запоминать всё. Начни с того,
                    что пригодится тебе.
                  </div>
                </>
              )}
              {page === "library" && (
                <Library
                  entities={entities}
                  onEdit={(e) => setEditor({ note: e.data, id: e.id })}
                  onAdd={add}
                  act={act}
                />
              )}
              {page === "texts" && (
                <Texts
                  entities={entities}
                  onCard={(n) => setEditor({ note: n })}
                  act={act}
                />
              )}
              {page === "progress" && (
                <Progress entities={entities} settings={settings} />
              )}
              {page === "settings" && (
                <SettingsPage
                  settings={settings}
                  entities={entities}
                  initialized={initialized}
                  offlineReady={offlineReady || get("appCached")}
                  lastSync={get("lastSync")}
                  pending={pending}
                  error={get("syncError")}
                  act={act}
                  login={() => setLogin(true)}
                />
              )}
            </>
          )}
          {needRefresh && (
            <div className="update-banner">
              Доступна новая версия.{" "}
              <button
                onClick={() =>
                  void act(async () => {
                    if (await db.outbox.count())
                      throw new Error("Сначала синхронизируйте изменения");
                    await updateServiceWorker(true);
                  })
                }
              >
                Обновить после занятия
              </button>
            </div>
          )}
        </main>
      </div>
      <nav className="bottom-nav">
        {nav.map((n) => (
          <button
            key={n.id}
            className={page === n.id ? "active" : ""}
            onClick={() => {
              setPage(n.id);
              setSession(null);
            }}
          >
            <n.icon size={20} />
            <span>{n.name}</span>
          </button>
        ))}
      </nav>
      {editor && (
        <Modal
          title={editor.id ? "Изменить карточку" : "Новая карточка"}
          onClose={() => setEditor(null)}
        >
          <NoteEditor
            initial={editor.note}
            onSave={async (n) => {
              await save("note", n, editor.id);
              setEditor(null);
              setNotice("Карточка сохранена");
            }}
          />
        </Modal>
      )}
      {login && (
        <Modal title="Твоё пространство" onClose={() => setLogin(false)}>
          <Login
            onDone={() => {
              setLogin(false);
              setNotice("Библиотека синхронизирована");
            }}
          />
        </Modal>
      )}
      {notice && (
        <div className="toast" role="status">
          <CheckCircle2 size={18} />
          {notice}
          <button aria-label="Скрыть уведомление" onClick={() => setNotice("")}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
function Login({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState(activeUser?.username ?? "");
  const [register, setRegister] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          const credentials = {
            username: username.trim().toLowerCase(),
            password,
          };
          if (register)
            await api("/api/auth/register", {
              method: "POST",
              body: JSON.stringify(credentials),
            });
          const result = await api("/api/auth/login", {
            method: "POST",
            body: JSON.stringify(credentials),
          });
          if (activeUser?.id !== result.user.id) {
            await enterAccount(result.user);
            return;
          }
          await sync();
          const err = await db.meta.get("syncError");
          if (err?.value) throw new Error(err.value);
          onDone();
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="muted">
        У каждого аккаунта свои карточки, тексты и прогресс. Для существующей
        личной библиотеки используй логин owner.
      </p>
      <label>
        Логин
        <input
          autoComplete="username"
          required
          pattern="[a-zA-Z0-9_-]{3,40}"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Например, alex"
        />
      </label>
      <label>
        Пароль
        <input
          type="password"
          autoComplete={register ? "new-password" : "current-password"}
          minLength={register ? 12 : 1}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoFocus
        />
      </label>
      {error && <p className="error">{error}</p>}
      <button className="button full" disabled={busy}>
        {busy
          ? "Подключаемся…"
          : register
            ? "Создать аккаунт"
            : "Войти и синхронизировать"}
      </button>
      <button
        type="button"
        className="text-button"
        style={{ marginTop: 20 }}
        onClick={() => {
          setRegister(!register);
          setError("");
        }}
      >
        {register
          ? "Уже есть аккаунт? Войти"
          : "Нет аккаунта? Зарегистрироваться"}
      </button>
    </form>
  );
}
function NoteEditor({
  initial,
  onSave,
}: {
  initial: Note;
  onSave: (n: Note) => Promise<void>;
}) {
  const [n, setN] = useState(initial);
  const [tagInput, setTagInput] = useState(initial.tags.join(", "));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const update = (p: Partial<Note>) => setN({ ...n, ...p });
  const selected = n.sentence.slice(n.start, n.end);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        const result = noteSchema.safeParse({
          ...n,
          tags: tagInput
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        });
        if (!result.success) {
          setError(result.error.issues[0].message);
          return;
        }
        setBusy(true);
        try {
          await onSave(result.data);
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="segmented">
        <button
          type="button"
          className={n.type === "word" ? "active" : ""}
          onClick={() => update({ type: "word" })}
        >
          Слово или выражение
        </button>
        <button
          type="button"
          className={n.type === "grammar" ? "active" : ""}
          onClick={() => update({ type: "grammar", recognition: false })}
        >
          Грамматика
        </button>
      </div>
      <label>
        Предложение на английском
        <textarea
          rows={3}
          required
          placeholder="I missed the meeting because I was ill."
          value={n.sentence}
          onChange={(e) =>
            update({ sentence: e.target.value, start: 0, end: 0 })
          }
          onSelect={(e) => {
            const el = e.currentTarget;
            if (el.selectionEnd > el.selectionStart)
              update({ start: el.selectionStart, end: el.selectionEnd });
          }}
        />
      </label>
      <p className="field-help">
        Выдели в предложении слово или выражение, которое нужно вспомнить.
      </p>
      <div className="selection-info">
        {selected ? (
          <>
            <Check size={16} /> Выбрано: <strong>{selected}</strong>
          </>
        ) : (
          <>Выделенный фрагмент появится здесь</>
        )}
      </div>
      <label>
        {n.type === "word"
          ? "Значение / подсказка по-русски"
          : "Подсказка к упражнению"}
        <input
          required
          value={n.meaning}
          onChange={(e) => update({ meaning: e.target.value })}
          placeholder={
            n.type === "word"
              ? "пропустил, не присутствовал"
              : "с какого момента"
          }
        />
      </label>
      <label>
        Перевод предложения <span>необязательно</span>
        <textarea
          rows={2}
          value={n.translation}
          onChange={(e) => update({ translation: e.target.value })}
        />
      </label>
      <label>
        {n.type === "grammar" ? "Короткое объяснение правила" : "Заметка"}
        <textarea
          rows={2}
          value={n.explanation}
          onChange={(e) => update({ explanation: e.target.value })}
        />
      </label>
      <div className="form-row">
        <label>
          Теги через запятую
          <input
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            placeholder="работа, фразовые глаголы"
          />
        </label>
        <label>
          Источник
          <input
            value={n.source}
            onChange={(e) => update({ source: e.target.value })}
            placeholder="Ссылка или название"
          />
        </label>
      </div>
      {n.type === "word" && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={n.recognition}
            onChange={(e) => update({ recognition: e.target.checked })}
          />{" "}
          Добавить отдельное упражнение на понимание значения
        </label>
      )}
      {selected && (
        <div className="preview">
          <div className="eyebrow">ТАК БУДЕТ ВЫГЛЯДЕТЬ КАРТОЧКА</div>
          <p>
            <Sentence note={n} hidden />
          </p>
          <small>{n.meaning}</small>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <button className="button full" disabled={busy}>
        {busy ? "Сохраняем…" : "Сохранить карточку"}
      </button>
    </form>
  );
}
function Study({
  type,
  entities,
  settings,
  onClose,
  act,
}: {
  type: "word" | "grammar";
  entities: Entity[];
  settings: Settings;
  onClose: () => void;
  act: Action;
}) {
  const [revealed, setRevealed] = useState(false);
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);
  const q = queues(entities, settings, type, new Date(tick));
  const ex = q.available[0];
  useEffect(() => setRevealed(false), [ex?.id, ex?.events.length]);
  if (!ex)
    return (
      <div className="study-complete">
        <span className="complete-icon">
          <Check size={40} />
        </span>
        <div className="eyebrow">МОЖНО ВЫДОХНУТЬ</div>
        <h1>На сейчас всё!</h1>
        <p>
          В этом занятии: {count} повторений.
          <br />
          Следующие карточки появятся, когда подойдёт время.
        </p>
        <button className="button" onClick={onClose}>
          Вернуться на главную
        </button>
      </div>
    );
  const n = ex.note.data as Note;
  return (
    <div className="study-wrap">
      <button className="text-button" onClick={onClose}>
        Завершить занятие
      </button>
      <div className="study-meta">
        <span>{type === "word" ? "СЛОВА И ВЫРАЖЕНИЯ" : "ГРАММАТИКА"}</span>
        <span>
          Сделано {count} · В очереди {q.available.length}
        </span>
      </div>
      <article className="study-card">
        <span className="tag">
          {ex.mode === "cloze"
            ? "Вспомни пропущенное"
            : "Вспомни значение выделенного"}
        </span>
        <p className="study-sentence">
          <Sentence note={n} hidden={ex.mode === "cloze" && !revealed} />
        </p>
        {ex.mode === "cloze" && <p className="study-hint">{n.meaning}</p>}
        {revealed && (
          <div className="answer">
            <h3>
              {ex.mode === "recognition"
                ? n.meaning
                : n.sentence.slice(n.start, n.end)}
            </h3>
            {n.translation && <p>{n.translation}</p>}
            {n.explanation && (
              <div className="explanation">
                <GraduationCap size={20} />
                <span>{n.explanation}</span>
              </div>
            )}
            {n.source && <small className="muted">Источник: {n.source}</small>}
          </div>
        )}
      </article>
      {!revealed ? (
        <button
          className="button full reveal"
          onClick={() => setRevealed(true)}
        >
          Показать ответ
        </button>
      ) : (
        <>
          <p className="rating-label">Насколько легко получилось вспомнить?</p>
          <div className="ratings">
            {["Не вспомнил", "Трудно", "Хорошо", "Легко"].map((label, i) => (
              <button
                key={label}
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    setBusy(true);
                    try {
                      await save("review", {
                        noteId: ex.note.id,
                        mode: ex.mode,
                        type,
                        rating: i + 1,
                        at: new Date().toISOString(),
                      });
                      setCount((c) => c + 1);
                      setRevealed(false);
                      setTick(Date.now());
                    } finally {
                      setBusy(false);
                    }
                  })
                }
              >
                <strong>{label}</strong>
                <span>{intervalLabel(ex, i + 1)}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
type Action = (fn: () => Promise<unknown>, success?: string) => Promise<void>;
function Library({
  entities,
  onEdit,
  onAdd,
  act,
}: {
  entities: Entity[];
  onEdit: (e: Entity) => void;
  onAdd: (t?: "word" | "grammar") => void;
  act: Action;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [tag, setTag] = useState("");
  const [deleting, setDeleting] = useState<Entity | null>(null);
  const notes = entities.filter((e) => e.kind === "note" && !e.deleted);
  const tags = [...new Set(notes.flatMap((e) => e.data.tags))]
    .filter(Boolean)
    .sort();
  const shown = notes.filter(
    (e) =>
      (filter === "all" ||
        e.data.type === filter ||
        (filter === "paused" && e.data.paused)) &&
      (!tag || e.data.tags.includes(tag)) &&
      [
        e.data.sentence,
        e.data.meaning,
        e.data.translation,
        e.data.explanation,
      ].some((s) => s.toLowerCase().includes(query.toLowerCase())),
  );
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">ТВОЯ КОЛЛЕКЦИЯ</div>
          <h1>
            Слова с историей<span>.</span>
          </h1>
          <p>{notes.length} карточек из твоей жизни.</p>
        </div>
        <button className="button" onClick={() => onAdd()}>
          <Plus size={18} /> Добавить карточку
        </button>
      </div>
      <div className="filters">
        <div className="search">
          <Search size={18} />
          <input
            aria-label="Поиск карточек"
            placeholder="Слово, предложение или перевод"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          aria-label="Тип карточек"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">Все карточки</option>
          <option value="word">Слова</option>
          <option value="grammar">Грамматика</option>
          <option value="paused">На паузе</option>
        </select>
        <select
          aria-label="Тег"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
        >
          <option value="">Все теги</option>
          {tags.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>
      {!shown.length ? (
        <Empty
          icon={<Layers />}
          title={
            notes.length
              ? "Ничего не нашлось"
              : "Коллекция начинается с одного слова"
          }
          text={
            notes.length
              ? "Попробуй другой запрос или убери фильтры."
              : "Сохрани знакомое предложение и выбери выражение, которое хочется запомнить."
          }
        />
      ) : (
        <div className="library-grid">
          {shown.map((e) => (
            <article className="note-card" key={e.id}>
              <div className="queue-top">
                <span className="tag">
                  {e.data.type === "word" ? "СЛОВО" : "ГРАММАТИКА"}
                  {e.data.paused ? " · ПАУЗА" : ""}
                </span>
                <div className="inline-actions">
                  <button
                    aria-label="Редактировать карточку"
                    onClick={() => onEdit(e)}
                  >
                    <PenLine size={16} />
                  </button>
                  <button
                    aria-label={
                      e.data.paused ? "Продолжить повторение" : "Приостановить"
                    }
                    onClick={() =>
                      void act(() =>
                        save(
                          "note",
                          { ...e.data, paused: !e.data.paused },
                          e.id,
                        ),
                      )
                    }
                  >
                    {e.data.paused ? <Play size={16} /> : <Pause size={16} />}
                  </button>
                  <button
                    aria-label="Удалить карточку"
                    onClick={() => setDeleting(e)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
              <p className="note-sentence">
                <Sentence note={e.data} />
              </p>
              <p className="muted">{e.data.meaning}</p>
              <div className="tags">
                {e.data.tags.filter(Boolean).map((t: string) => (
                  <span key={t}>{t}</span>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
      {deleting && (
        <Modal title="Удалить карточку?" onClose={() => setDeleting(null)}>
          <p>
            Она исчезнет из библиотеки на всех устройствах после синхронизации.
            История повторений сохранится.
          </p>
          <button
            className="button danger full"
            onClick={() =>
              void act(async () => {
                await save("note", deleting.data, deleting.id, true);
                setDeleting(null);
              }, "Карточка удалена")
            }
          >
            Удалить карточку
          </button>
        </Modal>
      )}
    </>
  );
}
function Empty({
  icon,
  title,
  text,
}: {
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="empty">
      <span>{icon}</span>
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
function Texts({
  entities,
  onCard,
  act,
}: {
  entities: Entity[];
  onCard: (n: Note) => void;
  act: Action;
}) {
  const [editing, setEditing] = useState<{ id?: string; data: Reading } | null>(
    null,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [selection, setSelection] = useState<{
    sentence: string;
    start: number;
    end: number;
  } | null>(null);
  const reader = useRef<HTMLDivElement>(null);
  const texts = entities.filter((e) => e.kind === "text" && !e.deleted);
  const current = texts.find((e) => e.id === selected);
  const [deleting, setDeleting] = useState(false);
  function select() {
    const sel = window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed || !reader.current) return;
    const range = sel.getRangeAt(0);
    if (!reader.current.contains(range.commonAncestorContainer)) return;
    const pre = range.cloneRange();
    pre.selectNodeContents(reader.current);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = pre.toString().length,
      end = start + range.toString().length,
      body = current?.data.body as string;
    let left = start;
    while (left > 0 && !/[.!?\n]/.test(body[left - 1])) left--;
    let right = end;
    while (right < body.length && !/[.!?\n]/.test(body[right])) right++;
    if (right < body.length) right++;
    while (left < start && /\s/.test(body[left])) left++;
    setSelection({
      sentence: body.slice(left, right),
      start: start - left,
      end: end - left,
    });
  }
  useEffect(() => {
    document.addEventListener("selectionchange", select);
    return () => document.removeEventListener("selectionchange", select);
  }, [current?.id, current?.data.body]);
  if (current)
    return (
      <>
        <div className="page-heading">
          <div>
            <button
              className="text-button"
              onClick={() => {
                setSelected(null);
                setSelection(null);
              }}
            >
              Все тексты
            </button>
            <h1>{current.data.title}</h1>
            <p>{current.data.source || "Твой текст для новых открытий"}</p>
          </div>
          <div className="inline-actions">
            <button
              className="button secondary"
              onClick={() => setEditing({ id: current.id, data: current.data })}
            >
              <PenLine size={16} /> Изменить
            </button>
            <button
              className="icon-button"
              aria-label="Удалить текст"
              onClick={() => setDeleting(true)}
            >
              <Trash2 size={18} />
            </button>
          </div>
        </div>
        <div className="reader-hint">
          <PenLine size={18} /> Выдели слово или выражение, чтобы создать
          карточку.
        </div>
        <div
          ref={reader}
          className="reader"
          onMouseUp={select}
          onTouchEnd={() => setTimeout(select, 150)}
        >
          {current.data.body}
        </div>
        <button
          className="button reader-add"
          disabled={!selection}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (selection)
              onCard({
                ...blankNote(),
                ...selection,
                textId: current.id,
                source: current.data.source,
              });
          }}
        >
          <Plus size={18} />{" "}
          {selection ? "Карточка из выделенного" : "Сначала выдели выражение"}
        </button>
        {editing && (
          <TextEditor
            editing={editing}
            onClose={() => setEditing(null)}
            onSave={async (d) => {
              await save("text", d, editing.id);
              setEditing(null);
              setSelection(null);
            }}
          />
        )}
        {deleting && (
          <Modal title="Удалить текст?" onClose={() => setDeleting(false)}>
            <p>Созданные из него карточки останутся в библиотеке.</p>
            <button
              className="button danger full"
              onClick={() =>
                void act(async () => {
                  await save("text", current.data, current.id, true);
                  setDeleting(false);
                  setSelected(null);
                })
              }
            >
              Удалить текст
            </button>
          </Modal>
        )}
      </>
    );
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">ЧИТАЙ ТО, ЧТО ИНТЕРЕСНО</div>
          <h1>
            Тексты, полные открытий<span>.</span>
          </h1>
          <p>Твоя небольшая библиотека живого английского.</p>
        </div>
        <button
          className="button"
          onClick={() =>
            setEditing({ data: { title: "", body: "", source: "" } })
          }
        >
          <Plus size={18} /> Добавить текст
        </button>
      </div>
      {!texts.length ? (
        <Empty
          icon={<BookOpen />}
          title="Начни с небольшого отрывка"
          text="Статья, история или сообщение — вставь текст и собирай новые выражения прямо во время чтения."
        />
      ) : (
        <div className="library-grid">
          {texts.map((e) => (
            <button
              className="text-card"
              key={e.id}
              onClick={() => {
                setSelected(e.id);
                setSelection(null);
              }}
            >
              <BookOpen size={23} />
              <h3>{e.data.title}</h3>
              <p>
                {e.data.body.slice(0, 180)}
                {e.data.body.length > 180 ? "…" : ""}
              </p>
              <div>
                {e.data.body.trim().split(/\s+/).length} слов{" "}
                <span>
                  {
                    entities.filter(
                      (n) =>
                        n.kind === "note" &&
                        !n.deleted &&
                        n.data.textId === e.id,
                    ).length
                  }{" "}
                  карточек
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
      {editing && (
        <TextEditor
          editing={editing}
          onClose={() => setEditing(null)}
          onSave={async (d) => {
            const id = await save("text", d, editing.id);
            setEditing(null);
            setSelected(id);
          }}
        />
      )}
    </>
  );
}
function TextEditor({
  editing,
  onClose,
  onSave,
}: {
  editing: { id?: string; data: Reading };
  onClose: () => void;
  onSave: (d: Reading) => Promise<void>;
}) {
  const [d, setD] = useState(editing.data);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={editing.id ? "Изменить текст" : "Добавить текст"}
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await onSave(d);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Название
          <input
            required
            value={d.title}
            onChange={(e) => setD({ ...d, title: e.target.value })}
          />
        </label>
        <label>
          Текст на английском
          <textarea
            rows={10}
            required
            value={d.body}
            onChange={(e) => setD({ ...d, body: e.target.value })}
            placeholder="Вставь небольшой отрывок…"
          />
        </label>
        <label>
          Источник <span>необязательно</span>
          <input
            value={d.source}
            onChange={(e) => setD({ ...d, source: e.target.value })}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="button full" disabled={busy}>
          Сохранить текст
        </button>
      </form>
    </Modal>
  );
}
function Progress({
  entities,
  settings,
}: {
  entities: Entity[];
  settings: Settings;
}) {
  const reviews = entities.filter((e) => e.kind === "review" && !e.deleted);
  const days = Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (13 - i));
    const key = dayKey(d, settings.timezone);
    return {
      key,
      label: new Intl.DateTimeFormat("ru", {
        timeZone: settings.timezone,
        day: "numeric",
        month: "short",
      }).format(d),
      count: reviews.filter((e) => dayKey(e.data.at, settings.timezone) === key)
        .length,
    };
  });
  const max = Math.max(1, ...days.map((d) => d.count));
  const hard = exercises(entities)
    .filter((e) => e.events.length)
    .map((e) => ({
      ...e,
      lapses: e.events.filter((r) => r.data.rating === 1).length,
    }))
    .filter((e) => e.lapses)
    .sort((a, b) => b.lapses - a.lapses)
    .slice(0, 5);
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">КАЖДОЕ ПОВТОРЕНИЕ СЧИТАЕТСЯ</div>
          <h1>
            Твой путь в английском<span>.</span>
          </h1>
          <p>Здесь видны маленькие шаги, из которых складывается привычка.</p>
        </div>
      </div>
      <div className="metrics">
        <div>
          <span className="metric-icon green">
            <CheckCircle2 />
          </span>
          <div>
            <strong>{reviews.length}</strong>
            <span>повторений всего</span>
          </div>
        </div>
        <div>
          <span className="metric-icon amber">
            <Flame />
          </span>
          <div>
            <strong>
              {
                new Set(
                  reviews.map((e) => dayKey(e.data.at, settings.timezone)),
                ).size
              }
            </strong>
            <span>дней с занятиями</span>
          </div>
        </div>
        <div>
          <span className="metric-icon blue">
            <Layers />
          </span>
          <div>
            <strong>
              {entities.filter((e) => e.kind === "note" && !e.deleted).length}
            </strong>
            <span>карточек в библиотеке</span>
          </div>
        </div>
      </div>
      <section className="panel">
        <h2>Последние две недели</h2>
        <p className="muted">
          Количество повторений за день · {settings.timezone}
        </p>
        <div className="chart">
          {days.map((d) => (
            <div key={d.key} title={`${d.label}: ${d.count}`}>
              <span>{d.count || ""}</span>
              <i style={{ height: Math.max(3, (d.count / max) * 140) }} />
              <small>{d.label.split(" ")[0]}</small>
            </div>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>Стоит уделить внимание</h2>
        {hard.length ? (
          hard.map((e) => (
            <div className="hard-row" key={e.id}>
              <div>
                <p>
                  <Sentence note={e.note.data} />
                </p>
                <span className="muted">
                  {e.note.data.meaning} ·{" "}
                  {e.mode === "cloze" ? "Воспроизведение" : "Понимание"}
                </span>
              </div>
              <span className="tag">{e.lapses} ошибок</span>
            </div>
          ))
        ) : (
          <p className="muted">
            После занятий здесь появятся выражения, которые сложнее вспомнить.
          </p>
        )}
      </section>
    </>
  );
}
function SettingsPage({
  settings,
  entities,
  initialized,
  offlineReady,
  lastSync,
  pending,
  error,
  act,
  login,
}: {
  settings: Settings;
  entities: Entity[];
  initialized: boolean;
  offlineReady: boolean;
  lastSync?: string;
  pending: number;
  error?: string;
  act: Action;
  login: () => void;
}) {
  const [s, setS] = useState(settings);
  useEffect(() => setS(settings), [JSON.stringify(settings)]);
  const [importing, setImporting] = useState<unknown>(null);
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">В ТВОЁМ РИТМЕ</div>
          <h1>
            Настройки<span>.</span>
          </h1>
          <p>Сделай занятия удобными для себя.</p>
        </div>
      </div>
      <div className="settings-grid">
        <section className="panel">
          <h2>Ежедневная нагрузка</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(
                () => save("settings", s, "settings"),
                "Настройки сохранены",
              );
            }}
          >
            <div className="form-row">
              <label>
                Новых слов в день
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={s.wordLimit}
                  onChange={(e) =>
                    setS({ ...s, wordLimit: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                Грамматики в день
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={s.grammarLimit}
                  onChange={(e) =>
                    setS({ ...s, grammarLimit: Number(e.target.value) })
                  }
                />
              </label>
            </div>
            <p className="field-help">
              Каждый режим карточки считается отдельным упражнением. Повторения
              доступны независимо от лимита новых.
            </p>
            <label>
              Часовой пояс
              <input
                value={s.timezone}
                onChange={(e) => setS({ ...s, timezone: e.target.value })}
              />
            </label>
            <label>
              Оформление
              <select
                value={s.theme}
                onChange={(e) =>
                  setS({ ...s, theme: e.target.value as Settings["theme"] })
                }
              >
                <option value="system">Как на устройстве</option>
                <option value="light">Светлое</option>
                <option value="dark">Тёмное</option>
              </select>
            </label>
            <button className="button">Сохранить</button>
          </form>
        </section>
        <section className="panel">
          <h2>Всегда под рукой</h2>
          <div className="offline-state">
            <span className="metric-icon green">
              <Cloud size={23} />
            </span>
            <strong>
              {initialized && offlineReady
                ? "Готово к работе офлайн"
                : initialized
                  ? "Библиотека загружена"
                  : "Нужна первая синхронизация"}
            </strong>
          </div>
          <p className="muted">
            На iPhone открой сайт в Safari → «Поделиться» → «На экран Домой».
            Первый запуск и загрузка библиотеки требуют интернета.
          </p>
          <p className="field-help">
            После установки открой приложение с сетью и проверь статус
            готовности. Неотправленные изменения могут потеряться при очистке
            данных браузера.
          </p>
          <div className="sync-details">
            <span>Последняя синхронизация</span>
            <strong>
              {lastSync
                ? new Date(lastSync).toLocaleString("ru", {
                    timeZone: settings.timezone,
                  })
                : "Ещё не было"}
            </strong>
            <span>Ожидают отправки</span>
            <strong>{pending}</strong>
          </div>
          {error && <p className="error">{error}</p>}
          <div className="button-row">
            <button className="button secondary" onClick={() => void sync()}>
              <RefreshCw size={16} /> Синхронизировать
            </button>
            <button className="text-button" onClick={login}>
              Войти
            </button>
          </div>
        </section>
        <section className="panel">
          <h2>Твои данные</h2>
          <p className="muted">
            JSON сохраняет карточки, тексты и всю историю занятий. CSV подходит
            для переноса содержимого карточек.
          </p>
          <div className="button-row">
            <button
              className="button secondary"
              onClick={() =>
                void act(async () =>
                  download(
                    "context-backup.json",
                    JSON.stringify(await exportBackup(), null, 2),
                  ),
                )
              }
            >
              <Download size={16} /> JSON
            </button>
            <button
              className="button secondary"
              onClick={() =>
                download(
                  "context-cards.csv",
                  csv(entities),
                  "text/csv;charset=utf-8",
                )
              }
            >
              <Download size={16} /> CSV
            </button>
          </div>
          <label>
            Восстановить из JSON
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f)
                  void act(async () => {
                    setImporting(JSON.parse(await f.text()));
                  });
                e.target.value = "";
              }}
            />
          </label>
          <p className="field-help">
            Восстановление объединяет библиотеку с файлом; совпадающие карточки
            заменяются. Перед этим сохрани текущую копию.
          </p>
        </section>
        <section className="panel">
          <h2>Личный доступ</h2>
          {activeUser && (
            <>
              <p className="muted">
                Аккаунт: <strong>{activeUser.username}</strong>
              </p>
              <button
                className="button secondary"
                onClick={() => void act(logoutAccount)}
              >
                Выйти из аккаунта
              </button>
              <p className="field-help" style={{ marginTop: 12 }}>
                После выхода офлайн-копия этого аккаунта удалится с устройства.
                На сервере библиотека сохранится.
              </p>
            </>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                await api("/api/auth/password", {
                  method: "POST",
                  body: JSON.stringify({ password, currentPassword }),
                });
                setPassword("");
                setCurrentPassword("");
                await sync();
                login();
              }, "Пароль изменён. Войди заново.");
            }}
          >
            <label>
              Текущий пароль
              <input
                type="password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </label>
            <label>
              Новый пароль
              <input
                type="password"
                required
                minLength={12}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className="button secondary">Изменить пароль</button>
          </form>
        </section>
      </div>
      {importing && (
        <Modal
          title="Восстановить библиотеку?"
          onClose={() => setImporting(null)}
        >
          <p>
            Совпадающие карточки будут заменены данными из файла. История
            объединится без повторного добавления тех же ответов.
          </p>
          <button
            className="button full"
            onClick={() =>
              void act(async () => {
                download(
                  "context-before-restore.json",
                  JSON.stringify(await exportBackup(), null, 2),
                );
                await restoreBackup(importing);
                setImporting(null);
              }, "Данные восстановлены")
            }
          >
            Сохранить копию и восстановить
          </button>
        </Modal>
      )}
    </>
  );
}
function ConflictPanel({
  conflicts,
  entities,
  act,
}: {
  conflicts: Entity[];
  entities: Entity[];
  act: Action;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <div className="alert">
        <strong>Есть разные версии правок: {conflicts.length}.</strong> Обе
        сохранены.{" "}
        <button onClick={() => setOpened(true)}>Выбрать версию</button>
      </div>
      {opened && (
        <Modal title="Согласовать изменения" onClose={() => setOpened(false)}>
          {conflicts.map((c) => {
            const data = c.data as Conflict;
            const current =
              entities.find((e) => e.id === data.entityId) ?? data.current;
            return (
              <div className="conflict" key={c.id}>
                <h3>
                  {current.data?.sentence ?? current.data?.title ?? "Настройки"}
                </h3>
                <div className="conflict-options">
                  {[
                    { label: "Текущая версия", entity: current },
                    {
                      label: "Правка с другого устройства",
                      entity: data.proposed,
                    },
                  ].map(({ label, entity }) => (
                    <div key={label}>
                      <strong>{label}</strong>
                      <VersionPreview entity={entity} />
                      <button
                        className="button secondary"
                        onClick={() =>
                          void act(
                            () =>
                              save(
                                entity.kind as any,
                                entity.data,
                                entity.id,
                                entity.deleted,
                                [c.id],
                              ),
                            "Версия выбрана",
                          )
                        }
                      >
                        Выбрать эту версию
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </Modal>
      )}
    </>
  );
}

function VersionPreview({ entity }: { entity: Entity }) {
  if (entity.deleted) return <p className="version-preview muted">Удалено</p>;
  const d = entity.data;
  return (
    <div className="version-preview">
      {entity.kind === "note" ? (
        <>
          <p>
            <Sentence note={d} />
          </p>
          <p>
            <strong>Значение:</strong> {d.meaning}
          </p>
          {d.translation && <p>{d.translation}</p>}
          {d.explanation && <p>{d.explanation}</p>}
          <small>
            {d.tags.join(", ")}
            {d.paused ? " · На паузе" : ""}
            {d.recognition ? " · С упражнением на понимание" : ""}
          </small>
        </>
      ) : entity.kind === "text" ? (
        <>
          <h3>{d.title}</h3>
          <p>{d.body}</p>
        </>
      ) : entity.kind === "settings" ? (
        <>
          <p>Новых слов: {d.wordLimit}</p>
          <p>Грамматики: {d.grammarLimit}</p>
          <p>Часовой пояс: {d.timezone}</p>
          <p>
            Тема:{" "}
            {
              { light: "Светлая", dark: "Тёмная", system: "Как на устройстве" }[
                d.theme as Settings["theme"]
              ]
            }
          </p>
        </>
      ) : (
        <p>Ответ от {new Date(d.at).toLocaleString("ru")}</p>
      )}
      {d.source && <p className="muted">Источник: {d.source}</p>}
    </div>
  );
}
