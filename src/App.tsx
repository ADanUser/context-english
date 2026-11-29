import { useI18n } from "./i18n";
import { addedPerDay, creationDay, practiceCandidates, practiceDeck, type PracticeFilter, type PracticeRun, type PracticeRound, practiceRoundKey, roundPool, roundDeck } from "../shared/practice";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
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
  ensurePracticeRound,
  completePracticeCard,
  resetPracticeRound,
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
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {if (dialog?.open) dialog.close();};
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
        <button
          className="icon-button"
          aria-label={t("Закрыть")}
          onClick={onClose}
        >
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
  const { t, errorText, locale, language } = useI18n();
  useEffect(() => {
    document.documentElement.lang = language;
    document.title =
      language === "en"
        ? "Context — English in context"
        : "Context — английский в контексте";
  }, [language]);
  const entities = useLiveQuery(() => db.entities.toArray(), []) ?? [];
  const meta = useLiveQuery(() => db.meta.toArray(), []) ?? [];
  const pending = useLiveQuery(() => db.outbox.count(), []) ?? 0;
  const get = (key: string) => meta.find((m) => m.key === key)?.value;
  const settings = settingsOf(entities);
  const [page, setPage] = useState<Page>("today");
  const [editor, setEditor] = useState<{
    note: Note;
    id?: string;
  } | null>(null);
  const [session, setSession] = useState<"word" | "grammar" | null>(null);
  const [practice, setPractice] = useState(false);
  const [practiceSetup, setPracticeSetup] = useState<PracticeFilter | null>(null);
  const [manualSelection, setManualSelection] = useState<string[]>([]);
  const [practiceRun, setPracticeRun] = useState<PracticeRun | undefined>();
  const [deck, setDeck] = useState<string[] | undefined>();
  const [sessionRun, setSessionRun] = useState(0);
  function startSession(type: "word" | "grammar", free = false) {
    if (free) { setPracticeSetup({type, scope: "all"}); return; }
    setPractice(false);
    setDeck(undefined);
    setSession(type);
  }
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
      if (!document.hidden) {
        setClock(Date.now());
        void sync();
      }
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
  const nextDue = [word.nextDue, grammar.nextDue]
    .filter((date): date is Date => date !== null)
    .sort((a, b) => +a - +b)[0];
  const today = dayKey(new Date(clock), settings.timezone);
  const additions = addedPerDay(entities, settings.timezone);
  const addedToday = additions.get(today) ?? 0;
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
        <div className="side-caption">{t("АНГЛИЙСКИЙ В КОНТЕКСТЕ")}</div>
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
              <span>{t(n.name)}</span>
              {n.id === "today" &&
                word.available.length + grammar.available.length > 0 && (
                  <small title={t("Доступно сейчас: {0} упражнений", [word.available.length + grammar.available.length])}>
                    {word.available.length + grammar.available.length}
                  </small>
                )}
            </button>
          ))}
        </nav>
        <div className="side-note">
          <Leaf size={22} />
          <p>
            {t("Немного каждый день.")}
            <br />
            <strong>{t("И слова остаются с тобой.")}</strong>
          </p>
        </div>
        <div className="profile">
          <div className="avatar">A2</div>
          <div>
            <strong>{activeUser?.username ?? t("Мой английский")}</strong>
            <span>{t("Личное пространство")}</span>
          </div>
        </div>
      </aside>
      <div className="main-wrap">
        <header className="topbar">
          <LanguageSwitch />
          <span className="mobile-brand">
            context<span>.</span>
          </span>
          <span className="breadcrumb">
            {t("Моё пространство ")}
            <ChevronRight size={14} />{" "}
            {t(nav.find((n) => n.id === page)?.name ?? "")}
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
                ? t("Без интернета")
                : get("needLogin")
                  ? t("Войти для синхронизации")
                  : pending
                    ? t("{0} не отправлено", [pending])
                    : get("lastSync")
                      ? t("Сохранено на сервере")
                      : t("Подключить синхронизацию")}
            </span>
          </button>
          <button
            className="icon-button"
            aria-label={t("Переключить тему")}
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
                <strong>{t("Твоё личное место для английского")}</strong>
                <span>
                  {t(
                    "Войди, чтобы загрузить библиотеку и подготовить её для занятий офлайн.",
                  )}
                </span>
              </div>
              <button className="button small" onClick={() => setLogin(true)}>
                <LogIn size={16} />
                {t(" Войти")}
              </button>
            </div>
          )}
          {initialized && get("needLogin") && (
            <div className="alert">
              {t("Сессия истекла. Заниматься можно дальше —")}{" "}
              <button onClick={() => setLogin(true)}>
                {t("войди для отправки результатов")}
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
              key={session + ":" + practice + ":" + sessionRun}
              type={session}
              practice={practice}
              deck={deck}
              run={practiceRun}
              onBatch={(ids, run) => {setDeck(ids); setPracticeRun(run); setSessionRun(value => value + 1);}}
              entities={entities}
              settings={settings}
              onClose={() => {setSession(null); setPage("today");}}
              onPractice={() => startSession(session, true)}
              act={act}
            />
          ) : (
            <>
              {page === "today" && (
                <>
                  <div className="page-heading">
                    <div>
                      <div className="eyebrow">
                        {t("ТВОЙ ЕЖЕДНЕВНЫЙ РИТУАЛ")}
                      </div>
                      <h1>
                        {t("Слова становятся своими")}
                        <span>.</span>
                      </h1>
                      <p>{t("Вспоминай в контексте. Используй в жизни.")}</p>
                    </div>
                    <button className="button" onClick={() => add()}>
                      <Plus size={18} />
                      {t(" Добавить карточку")}
                    </button>
                  </div>
                  <section className="hero">
                    <div className="hero-copy">
                      <div className="pill">
                        <span />
                        {t(" МАЛЕНЬКИЙ ШАГ СЕГОДНЯ")}
                      </div>
                      <h2>
                        {word.available.length + grammar.available.length
                          ? t("Вернём слова\nв память?")
                          : notes.length
                            ? t("На сейчас всё\nпо расписанию.")
                            : t("Каждое слово —\nчасть твоей истории.")}
                      </h2>
                      <p>
                        {notes.length && !word.available.length && !grammar.available.length
                          ? t("Карточки сохранены. Пока ждёшь следующего занятия, можно повторять свободно.")
                          : notes.length
                          ? t(
                              "Несколько минут с твоими предложениями — и английский становится немного ближе.",
                            )
                          : t(
                              "Сохрани предложение, которое встретилось тебе сегодня. Мы поможем к нему вернуться.",
                            )}
                      </p>
                      <button
                        className="button lime"
                        onClick={() =>
                          word.available.length
                            ? startSession("word")
                            : grammar.available.length
                              ? startSession("grammar")
                              : word.practice.length
                                ? startSession("word", true)
                                : grammar.practice.length
                                  ? startSession("grammar", true)
                                  : add()
                        }
                      >
                        {word.available.length + grammar.available.length
                          ? t("Начать повторение")
                          : word.practice.length + grammar.practice.length
                            ? t("Свободная практика")
                            : notes.length ? t("Добавить карточку") : t("Создать первую карточку")}
                      </button>
                      <span className="hero-meta">
                        {!word.available.length && !grammar.available.length && nextDue
                          ? t("Ближайшее повторение: ") + dueDate(nextDue, locale, settings.timezone)
                          : t("В своём темпе · Без лишней спешки")}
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
                          <span>{t("СЛОВО В КОНТЕКСТЕ")}</span>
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
                        <span>{t("прогресс · движение вперёд")}</span>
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
                  <section className="panel schedule-guide">
                    <h2>{t("Учись в своём темпе")}</h2>
                    <p>{t("По расписанию — приложение выбирает упражнения по твоим прошлым оценкам. Дата следующего повторения появляется после ответа.")}</p>
                    <p>{t("Свободная практика — повторяй любые активные карточки без ожидания. Расписание, дневной лимит и статистика занятий не меняются.")}</p>
                    <button className="button secondary" onClick={() => setPracticeSetup({type: "all", scope: "all"})}>{t("Выбрать карточки для практики")}</button>
                    <button className="text-button" onClick={() => setPage("settings")}>
                      {t("Как работает дневной лимит")}
                    </button>
                  </section>
                  <div className="metrics">
                    <div>
                      <button className="today-added" disabled={!addedToday} onClick={() => setPracticeSetup({type: "all", scope: "today"})} aria-label={t("Добавлено сегодня: {0}. Повторять эти карточки", [addedToday])}>
                        <strong>{addedToday}</strong><span>{t("добавлено сегодня")}</span>
                      </button>
                    </div>
                    <div>
                      <span className="metric-icon green">
                        <Layers size={20} />
                      </span>
                      <div>
                        <strong>{notes.length}</strong>
                        <span>{t("карточек в коллекции")}</span>
                      </div>
                    </div>
                    <div>
                      <span className="metric-icon amber">
                        <CheckCircle2 size={20} />
                      </span>
                      <div>
                        <strong>{done}</strong>
                        <span>{t("повторений сегодня")}</span>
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
                        <span>{t("сохранённых текстов")}</span>
                      </div>
                    </div>
                  </div>
                  <AdditionCalendar entities={entities} settings={settings} now={clock} onDay={(day) => setPracticeSetup({type: "all", scope: "day", day})} />
                  <div className="section-heading">
                    <h2>{t("Твои занятия")}</h2>
                    <span>{t("Один контекст — одно открытие")}</span>
                  </div>
                  <div className="queue-grid">
                    {[
                      {
                        type: "word" as const,
                        title: t("Слова и выражения"),
                        sub: t(
                          "Вспоминай нужные слова в знакомых предложениях.",
                        ),
                        q: word,
                        Icon: Layers,
                        color: "green",
                      },
                      {
                        type: "grammar" as const,
                        title: t("Грамматика в контексте"),
                        sub: t("Замечай, как устроен язык, на своих примерах."),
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
                            <strong>{q.reviews.length}</strong>
                            {t(" повторить")}
                          </span>
                          <span>
                            <strong>{q.newToday}</strong>
                            {t(" новых сегодня")}
                          </span>
                        </div>
                        <ScheduleStatus q={q} settings={settings} />
                        {q.available.length > 0 && (
                          <button className="button secondary full" onClick={() => startSession(type)}>
                            {t("Начать занятие")}
                          </button>
                        )}
                        {q.practice.length > 0 ? (
                          <button className="button secondary full practice-start" onClick={() => startSession(type, true)}>
                            {t("Свободная практика")}
                          </button>
                        ) : (
                          <button className="button secondary full" onClick={() => add(type)}>
                            {t("Добавить карточку")}
                          </button>
                        )}
                      </article>
                    ))}
                  </div>
                  <section className="reading-strip">
                    <span className="reading-icon">
                      <BookOpen size={27} />
                    </span>
                    <div>
                      <h3>{t("Лучшие слова — из твоих текстов")}</h3>
                      <p>
                        {t(
                          "Добавь отрывок из статьи, книги или переписки и сохрани то, что хочется запомнить.",
                        )}
                      </p>
                    </div>
                    <button
                      onClick={() => setPage("texts")}
                      className="text-button"
                    >
                      {t("К текстам")}
                    </button>
                  </section>
                  <div className="footer-note">
                    <Leaf size={14} />
                    {t(
                      " Не нужно запоминать всё. Начни с того, что пригодится тебе.",
                    )}
                  </div>
                </>
              )}
              {page === "library" && (
                <Library
                  entities={entities}
                  settings={settings}
                  now={clock}
                  onEdit={(e) => setEditor({ note: e.data, id: e.id })}
                  onAdd={add}
                  onPractice={(ids) => {
                    setPracticeSetup({type: "all", scope: "all"});
                    setManualSelection(ids);
                  }}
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
              {t("Доступна новая версия.")}{" "}
              <button
                onClick={() =>
                  void act(async () => {
                    if (await db.outbox.count())
                      throw new Error(t("Сначала синхронизируйте изменения"));
                    await updateServiceWorker(true);
                  })
                }
              >
                {t("Обновить после занятия")}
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
            <span>{t(n.name)}</span>
          </button>
        ))}
      </nav>
      {practiceSetup && (
        <PracticeSetup initial={practiceSetup} initialSelected={manualSelection} entities={entities} settings={settings} now={clock}
          onClose={() => {setPracticeSetup(null); setManualSelection([]);}}
          onStart={(ids, run) => {
            setPracticeRun(run); setDeck(ids); setPractice(true); setSession(practiceSetup.type === "grammar" ? "grammar" : "word");
            setSessionRun(value => value + 1); setPracticeSetup(null); setManualSelection([]);
          }} />
      )}
      {editor && (
        <Modal
          title={editor.id ? t("Изменить карточку") : t("Новая карточка")}
          onClose={() => setEditor(null)}
        >
          <NoteEditor
            initial={editor.note}
            onSave={async (n) => {
              await save("note", n, editor.id);
              setEditor(null);
              setNotice(t("Карточка сохранена"));
            }}
          />
        </Modal>
      )}
      {login && (
        <Modal title={t("Твоё пространство")} onClose={() => setLogin(false)}>
          <Login
            onDone={() => {
              setLogin(false);
              setNotice(t("Библиотека синхронизирована"));
            }}
          />
        </Modal>
      )}
      {notice && (
        <div className="toast" role="status">
          <CheckCircle2 size={18} />
          {errorText(notice)}
          <button
            aria-label={t("Скрыть уведомление")}
            onClick={() => setNotice("")}
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
function Login({ onDone }: { onDone: () => void }) {
  const { t, errorText } = useI18n();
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
        {t(
          "У каждого аккаунта свои карточки, тексты и прогресс. Для существующей личной библиотеки используй логин owner.",
        )}
      </p>
      <label>
        {t("Логин")}
        <input
          autoComplete="username"
          required
          pattern="[a-zA-Z0-9_-]{3,40}"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder={t("Например, alex")}
        />
      </label>
      <label>
        {t("Пароль")}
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
      {error && <p className="error">{errorText(error)}</p>}
      <button className="button full" disabled={busy}>
        {busy
          ? t("Подключаемся…")
          : register
            ? t("Создать аккаунт")
            : t("Войти и синхронизировать")}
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
          ? t("Уже есть аккаунт? Войти")
          : t("Нет аккаунта? Зарегистрироваться")}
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
  const { t, errorText } = useI18n();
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
          {t("Слово или выражение")}
        </button>
        <button
          type="button"
          className={n.type === "grammar" ? "active" : ""}
          onClick={() => update({ type: "grammar", recognition: false })}
        >
          {t("Грамматика")}
        </button>
      </div>
      <label>
        {t("Предложение на английском")}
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
        {t(
          "Выдели в предложении слово или выражение, которое нужно вспомнить.",
        )}
      </p>
      <div className="selection-info">
        {selected ? (
          <>
            <Check size={16} />
            {t(" Выбрано: ")}
            <strong>{selected}</strong>
          </>
        ) : (
          <>{t("Выделенный фрагмент появится здесь")}</>
        )}
      </div>
      <label>
        {n.type === "word"
          ? t("Значение / подсказка по-русски")
          : t("Подсказка к упражнению")}
        <input
          required
          value={n.meaning}
          onChange={(e) => update({ meaning: e.target.value })}
          placeholder={
            n.type === "word"
              ? t("пропустил, не присутствовал")
              : t("с какого момента")
          }
        />
      </label>
      <label>
        {t("Перевод предложения ")}
        <span>{t("необязательно")}</span>
        <textarea
          rows={2}
          value={n.translation}
          onChange={(e) => update({ translation: e.target.value })}
        />
      </label>
      <label>
        {n.type === "grammar" ? t("Короткое объяснение правила") : t("Заметка")}
        <textarea
          rows={2}
          aria-label={
            n.type === "grammar"
              ? t("Короткое объяснение правила")
              : t("Заметка")
          }
          value={n.explanation}
          onChange={(e) => update({ explanation: e.target.value })}
        />
      </label>
      <div className="form-row">
        <label>
          {t("Теги через запятую")}
          <input
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            placeholder={t("работа, фразовые глаголы")}
          />
        </label>
        <label>
          {t("Источник")}
          <input
            value={n.source}
            onChange={(e) => update({ source: e.target.value })}
            placeholder={t("Ссылка или название")}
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
          {t("Добавить отдельное упражнение на понимание значения")}
        </label>
      )}
      {selected && (
        <div className="preview">
          <div className="eyebrow">{t("ТАК БУДЕТ ВЫГЛЯДЕТЬ КАРТОЧКА")}</div>
          <p>
            <Sentence note={n} hidden />
          </p>
          <small>{n.meaning}</small>
        </div>
      )}
      {error && <p className="error">{errorText(error)}</p>}
      <button className="button full" disabled={busy}>
        {busy ? t("Сохраняем…") : t("Сохранить карточку")}
      </button>
    </form>
  );
}
function calendarDayLabel(day: string, locale: string) {
  const date = new Date(day + "T12:00:00Z");
  return Number.isFinite(+date) ? new Intl.DateTimeFormat(locale, {dateStyle: "long", timeZone: "UTC"}).format(date) : day;
}
function AdditionCalendar({ entities, settings, now, onDay }: {
  entities: Entity[]; settings: Settings; now: number; onDay: (day: string) => void;
}) {
  const {t, locale} = useI18n();
  const today = dayKey(new Date(now), settings.timezone);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [year, number] = month.split("-").map(Number);
  const first = new Date(Date.UTC(year, number - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const days = addedPerDay(entities, settings.timezone);
  const unknown = entities.filter(e => e.kind === "note" && !creationDay(e, settings.timezone)).length;
  const changeMonth = (delta: number) => setMonth(new Date(Date.UTC(year, number - 1 + delta, 1)).toISOString().slice(0, 7));
  return <section className="panel addition-calendar">
    <h2>{t("Когда добавлены карточки")}</h2>
    <p>{t("Число под датой — сколько карточек добавлено в этот день, а не сколько нужно изучить. Нажми на день, чтобы повторять только его карточки.")}</p>
    <div className="calendar-month">
      <button className="button secondary" aria-label={t("Предыдущий месяц")} onClick={() => changeMonth(-1)}>‹</button>
      <strong aria-live="polite">{new Intl.DateTimeFormat(locale, {month: "long", year: "numeric", timeZone: "UTC"}).format(first)}</strong>
      <button className="button secondary" aria-label={t("Следующий месяц")} onClick={() => changeMonth(1)}>›</button>
    </div>
    <div className="calendar-grid">
      {Array.from({length: 7}, (_, i) => <span className="calendar-weekday" key={i}>{new Intl.DateTimeFormat(locale, {weekday: "short", timeZone: "UTC"}).format(new Date(Date.UTC(2024, 0, 1 + i)))}</span>)}
      {Array.from({length: offset}, (_, i) => <span key={"empty-" + i} />)}
      {Array.from({length}, (_, index) => {
        const day = month + "-" + String(index + 1).padStart(2, "0"), count = days.get(day) ?? 0;
        return <button key={day} className={"calendar-day" + (day === today ? " is-today" : "")} disabled={!count} aria-current={day === today ? "date" : undefined}
          aria-label={t("{0}: добавлено {1} карточек", [calendarDayLabel(day, locale), count])} onClick={() => onDay(day)}>
          <span>{index + 1}</span><strong>{count || "·"}</strong>
        </button>;
      })}
    </div>
    <p className="field-help">{t("Дни считаются в часовом поясе: ")}{settings.timezone}{" · "}{t("Удалённые карточки учитываются в истории добавлений, но не участвуют в практике.")}</p>
    {unknown > 0 && <p className="field-help">{t("У {0} старых карточек дата добавления неизвестна. Они не включены в календарь; редактирование не считается добавлением.", [unknown])}</p>}
  </section>;
}
function PracticeSetup({ initial, initialSelected, entities, settings, now, onClose, onStart }: {
  initial: PracticeFilter; initialSelected: string[]; entities: Entity[]; settings: Settings; now: number;
  onClose: () => void; onStart: (ids: string[], run: PracticeRun) => void;
}) {
  const {t, locale} = useI18n();
  const [filter, setFilter] = useState(initial);
  const [manual, setManual] = useState(initialSelected.length > 0);
  const [selected, setSelected] = useState(new Set(initialSelected));
  const [limit, setLimit] = useState("20");
  const [mix, setMix] = useState(true);
  const [search, setSearch] = useState("");
  const candidates = practiceCandidates(entities, filter, settings.timezone, new Date(now));
  const shown = candidates.filter(e => (e.data.sentence + " " + e.data.meaning).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const key = practiceRoundKey(filter, settings.timezone, new Date(now), manual ? "" : search);
  const round = useLiveQuery(async () => (await db.meta.get(key))?.value as PracticeRound | undefined ?? null, [key]);
  const pool = roundPool(shown, round);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const count = manual ? candidates.filter(e => selected.has(e.id)).length : Math.min(Number(limit) || 0, pool.available);
  const valid = !starting && round !== undefined && count > 0 && (manual || (Number.isInteger(Number(limit)) && Number(limit) > 0));
  const updateFilter = (next: PracticeFilter) => {setFilter(next); setSelected(new Set()); setSearch("");};
  return <Modal title={t("Настроить свободную практику")} onClose={onClose}>
    <div className="practice-setup">
      <p>{t("Выбери набор карточек. Эта практика не меняет расписание, оценки и дневной лимит. На каждую карточку — одно упражнение с пропуском.")}</p>
      <div className="form-row">
        <label>{t("Какие карточки")}<select aria-label={t("Какие карточки")} value={filter.scope} onChange={e => updateFilter({...filter, scope: e.target.value as PracticeFilter["scope"], day: filter.day ?? dayKey(new Date(now), settings.timezone)})}>
          <option value="all">{t("Вся коллекция")}</option><option value="today">{t("Добавленные сегодня")}</option><option value="day">{t("Добавленные в выбранный день")}</option>
        </select></label>
        <label>{t("Тип карточек")}<select aria-label={t("Тип карточек")} value={filter.type} onChange={e => updateFilter({...filter, type: e.target.value as PracticeFilter["type"]})}>
          <option value="all">{t("Слова и грамматика вместе")}</option><option value="word">{t("Слова")}</option><option value="grammar">{t("Грамматика")}</option>
        </select></label>
      </div>
      {filter.scope === "day" && <label>{t("Дата добавления")}<input type="date" value={filter.day ?? ""} onChange={e => updateFilter({...filter, day: e.target.value})} /></label>}
      {filter.scope !== "all" && <p className="practice-day-label">{t("День добавления: {0}", [calendarDayLabel(filter.scope === "today" ? dayKey(new Date(now), settings.timezone) : filter.day || dayKey(new Date(now), settings.timezone), locale)])}</p>}
      <p className="field-help">{t("Доступно карточек: {0}. Удалённые и приостановленные не включены.", [candidates.length])}</p>
      <fieldset className="practice-method"><legend>{t("Как выбрать набор")}</legend>
        <label><input type="radio" name="practice-method" checked={!manual} onChange={() => setManual(false)} />{t("Случайные карточки")}</label>
        <label><input type="radio" name="practice-method" checked={manual} onChange={() => setManual(true)} />{t("Отметить вручную")}</label>
      </fieldset>
      {!manual && <div className="practice-round-summary">
        <p>{t("В этом круге пройдено {0} из {1}. Ещё не пройдено: {2}. Отмечено на повтор: {3}.", [pool.seen, shown.length, pool.fresh.length, pool.priority.length])}</p>
        <p>{t("Следующая порция: сначала отмеченные карточки, затем ещё не пройденные. Пройденные без отметки не повторяются до нового круга.")}</p>
        {shown.length > 0 && pool.available === 0 && round !== undefined && <button className="button secondary" disabled={starting} onClick={() => {setStarting(true); void resetPracticeRound(key, round?.id).catch(() => setError(t("Не удалось сохранить прогресс практики. Попробуй ещё раз."))).finally(() => setStarting(false));}}>{t("Начать новый круг")}</button>}
      </div>}
      {manual && <p className="field-help">{t("При ручном выборе можно намеренно повторить любые карточки, даже уже пройденные.")}</p>}
      <p className="field-help">{t("Прогресс круга сохраняется на этом устройстве. Для каждого дня, типа и поиска ведётся отдельный круг. Выход из аккаунта или очистка данных сбрасывает его.")}</p>
      {!manual && <div className="practice-limit">
        <label>{t("Карточек за занятие")}<input type="number" min="1" step="1" value={limit} onChange={e => setLimit(e.target.value)} /></label>
        <button className="button secondary" onClick={() => setLimit(String(pool.available))}>{t("Все доступные")}</button>
        <p className="field-help">{t("Если указано больше, чем есть, возьмём все доступные. Повторов одной карточки в наборе не будет.")}</p>
      </div>}
      <label className="practice-check"><input type="checkbox" checked={mix} onChange={e => setMix(e.target.checked)} />{t("Перемешать порядок карточек")}</label>
      <label>{t("Поиск в наборе")}<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t("Слово, предложение или перевод")} /></label>
      {manual && <div className="inline-actions"><button className="text-button" onClick={() => setSelected(previous => new Set([...previous, ...shown.map(e => e.id)]))}>{t("Выбрать все найденные")}</button><button className="text-button" onClick={() => setSelected(new Set())}>{t("Снять выбор")}</button></div>}
      <div className="practice-pool">
        {!manual && shown.length > 0 && pool.available === 0 && <p>{t("Очередь этого круга пуста. Начни новый круг, чтобы повторить карточки заново.")}</p>}
        {!shown.length && <p>{t("В этом наборе нет подходящих карточек. Измени день, тип или поиск.")}</p>}
        {(manual ? shown : [...pool.priority, ...pool.fresh]).map(e => <label key={e.id} className="practice-choice">
          {manual && <input type="checkbox" checked={selected.has(e.id)} onChange={() => setSelected(previous => {const next = new Set(previous); if (next.has(e.id)) next.delete(e.id); else next.add(e.id); return next;})} />}
          <span><strong>{e.data.sentence}</strong><small>{e.data.meaning}</small></span>
        </label>)}
      </div>
      <p className="practice-planned" aria-live="polite">{t("В занятии будет карточек: {0}", [valid ? count : 0])}</p>
      {error && <p role="alert">{error}</p>}
      <button className="button full" disabled={!valid} onClick={(event) => {
        event.currentTarget.focus();
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        setStarting(true); setError("");
        void ensurePracticeRound(key).then(current => {
          const ids = manual ? practiceDeck(candidates, Number(limit), mix, selected) : roundDeck(shown, Number(limit), current, mix);
          if (ids.length) onStart(ids, {key, roundId: current.id, filter: filter.scope === "today" ? {...filter, scope: "day", day: dayKey(new Date(now), settings.timezone)} : filter, search: manual ? "" : search, count: manual ? ids.length : Number(limit), mix});
        }).catch(() => setError(t("Не удалось сохранить прогресс практики. Попробуй ещё раз."))).finally(() => setStarting(false));
      }}>{t("Начать практику")}</button>
    </div>
  </Modal>;
}

function dueDate(date: Date, locale: string, timezone: string) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium", timeStyle: "short", timeZone: timezone,
  }).format(date);
}
function ScheduleStatus({ q, settings }: {
  q: ReturnType<typeof queues>;
  settings: Settings;
}) {
  const { t, locale } = useI18n();
  return (
    <div className="schedule-status">
      {!q.available.length && <p>{q.practice.length ? t("На сейчас всё по расписанию.") : t("Нет активных упражнений. Добавь карточку или сними её с паузы в библиотеке.")}</p>}
      {q.nextDue && <p>{t("Ближайшее повторение: ")}<strong>{dueDate(q.nextDue, locale, settings.timezone)}</strong></p>}
      {q.waiting > 0 && <p>{t("Ждут первого изучения: {0}.", [q.waiting])}{" "}{q.dailyLimit === 0 ? t("Первое изучение отключено: в настройках установлен 0.") : t("Это сверх сегодняшней порции нового. Следующая порция откроется после полуночи.")}{" "}{t("Можно увеличить число новых упражнений в настройках или заниматься свободно.")}</p>}
      <small>{t("Время указано для часового пояса: ")}{settings.timezone}</small>
    </div>
  );
}
function Study({
  type,
  practice = false,
  deck,
  run,
  onBatch,
  entities,
  settings,
  onClose,
  onPractice,
  act,
}: {
  type: "word" | "grammar";
  practice?: boolean;
  deck?: string[];
  run?: PracticeRun;
  onBatch: (ids: string[], run: PracticeRun) => void;
  entities: Entity[];
  settings: Settings;
  onClose: () => void;
  onPractice: () => void;
  act: Action;
}) {
  const { t, locale } = useI18n();
  const [revealed, setRevealed] = useState(false);
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);
  const q = queues(entities, settings, type, new Date(tick));
  const [practiceIds] = useState(() => deck ?? q.practice.filter(e => e.mode === "cloze").map((e) => e.id));
  const [practiceIndex, setPracticeIndex] = useState(0);
  const [repeatNext, setRepeatNext] = useState(false);
  const [batchSize, setBatchSize] = useState(String(run?.count ?? 20));
  const round = useLiveQuery(async () => run ? (await db.meta.get(run.key))?.value as PracticeRound | undefined ?? null : null, [run?.key]);
  const batchCandidates = run ? practiceCandidates(entities, run.filter, settings.timezone, new Date(tick)).filter(e => (e.data.sentence + " " + e.data.meaning).toLocaleLowerCase().includes(run.search.trim().toLocaleLowerCase())) : [];
  const pool = roundPool(batchCandidates, round);
  const nextCount = Math.min(Number(batchSize) || 0, pool.available);
  const validSize = Number.isInteger(Number(batchSize)) && Number(batchSize) > 0;
  async function nextBatch(reset = false) {
    if (!run) return;
    setBusy(true);
    try {
      const current = reset ? await resetPracticeRound(run.key, run.roundId) : await ensurePracticeRound(run.key);
      if (!reset && current.id !== run.roundId) throw new Error("Круг практики изменился. Открой новый набор.");
      const ids = roundDeck(batchCandidates, Number(batchSize), current, run.mix);
      if (ids.length) onBatch(ids, {...run, roundId: current.id, count: Number(batchSize)});
    } finally {setBusy(false);}
  }
  const practiceById = new Map(exercises(entities).filter(e => !e.note.data.paused).map((e) => [e.id, e]));
  const remainingPractice = practiceIds.slice(practiceIndex)
    .flatMap((id) => { const exercise = practiceById.get(id); return exercise ? [exercise] : []; });
  const ex = practice ? remainingPractice[0] : q.available[0];
  useEffect(() => {setRevealed(false); setRepeatNext(false);}, [ex?.id, ex?.events.length]);
  if (!ex)
    return (
      <div className="study-complete">
        <span className="complete-icon">
          <Check size={40} />
        </span>
        <div className="eyebrow">{t("МОЖНО ВЫДОХНУТЬ")}</div>
        <h1>{practice ? t("Свободная практика завершена") : t("На сейчас всё!")}</h1>
        <p>
          {t("В этом занятии: ")}
          {count}
          {practice ? t(" упражнений в свободной практике.") : t(" повторений.")}
          <br />
          {practice ? t("Расписание и дневной лимит остались прежними.") : t("Следующие карточки появятся, когда подойдёт время.")}
        </p>
        {!practice && <ScheduleStatus q={q} settings={settings} />}
        {!practice && q.practice.length > 0 && <button className="button secondary" onClick={onPractice}>{t("Свободная практика")}</button>}
        {practice && run && <div className="practice-next-batch">
          <p>{t("Ещё не пройдено: {0}. Отмечено на повтор: {1}.", [pool.fresh.length, pool.priority.length])}</p>
          <label>{t("Карточек в следующей порции")}<input type="number" min="1" step="1" value={batchSize} onChange={e => setBatchSize(e.target.value)} /></label>
          {pool.available > 0 ? <button className="button" disabled={busy || !validSize || round === undefined} onClick={() => void act(() => nextBatch())}>{t("Следующая порция: {0} карточек", [nextCount])}</button>
            : batchCandidates.length > 0 && <><p>{t("Все карточки этого круга пройдены. Можно начать новый круг.")}</p><button className="button secondary" disabled={busy || !validSize || round === undefined} onClick={() => void act(() => nextBatch(true))}>{t("Начать новый круг")}</button></>}
        </div>}
        <button className="button" onClick={onClose}>
          {t("Вернуться на главную")}
        </button>
      </div>
    );
  const n = ex.note.data as Note;
  return (
    <div className="study-wrap">
      <button className="text-button" onClick={onClose}>
        {t("Завершить занятие")}
      </button>
      {practice && <div className="practice-notice"><strong>{t("Свободная практика")}</strong><p>{t("Без оценок и изменений расписания. Переверни карточку, проверь себя и переходи дальше.")}</p></div>}
      <div className="study-meta">
        <span>
          {(practice ? ex.note.data.type : type) === "word" ? t("СЛОВА И ВЫРАЖЕНИЯ") : t("ГРАММАТИКА")}
        </span>
        <span>
          {t("Сделано ")}
          {count}
          {t(" · В очереди ")}
          {practice ? remainingPractice.length : q.available.length}
        </span>
      </div>
      <div
        key={ex.id + ":" + ex.events.length}
        className={"study-card" + (revealed ? " is-revealed" : "")}
        role="button"
        tabIndex={busy ? -1 : 0}
        aria-label={revealed ? t("Скрыть ответ") : t("Показать ответ")}
        aria-expanded={revealed}
        aria-disabled={busy}
        aria-describedby={revealed ? "study-back" : "study-front"}
        onClick={() => !busy && setRevealed((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (!busy && !event.repeat) setRevealed((value) => !value);
          }
        }}
      >
        <div className="study-card-inner">
          <div
            className="study-face study-front"
            id="study-front"
            aria-hidden={revealed}
          >
            {practice && <p className="practice-position">{t("Карточка {0} из {1}", [count + 1, count + remainingPractice.length])}</p>}
            <span className="tag">
              {ex.mode === "cloze"
                ? t("Вспомни пропущенное")
                : t("Вспомни значение выделенного")}
            </span>
            <p className="study-sentence">
              <Sentence note={n} hidden={ex.mode === "cloze"} />
            </p>
            {ex.mode === "cloze" && <p className="study-hint">{n.meaning}</p>}
            <p className="flip-hint">
              {t("Нажми на карточку, чтобы увидеть ответ")}
            </p>
          </div>
          <div
            className="study-face study-back"
            id="study-back"
            aria-hidden={!revealed}
          >
            {practice && <p className="practice-position">{t("Карточка {0} из {1}", [count + 1, count + remainingPractice.length])}</p>}
            <span className="tag">{t("Ответ")}</span>
            <p className="study-sentence">
              <Sentence note={n} />
            </p>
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
              {n.source && (
                <small className="muted">
                  {t("Источник: ")}{n.source}
                </small>
              )}
            </div>
            <p className="flip-hint">
              {t("Нажми ещё раз, чтобы скрыть ответ")}
            </p>
          </div>
        </div>
      </div>
      {practice && <div className="practice-repeat-choice">
        <label className="practice-check"><input type="checkbox" disabled={busy} checked={repeatNext} onChange={e => setRepeatNext(e.target.checked)} />{t("Повторить в следующей порции")}</label>
        <p className="field-help">{t("Отметка сохраняется после «Следующая карточка». Без новой отметки пройденная карточка уйдёт из очереди повторов.")}</p>
      </div>}
      {practice ? (
        <button className="button full practice-next" disabled={busy || !revealed} onClick={() => void act(async () => {
          setBusy(true);
          try {
            if (run) await completePracticeCard(run.key, run.roundId, ex.note.id, repeatNext);
            setCount((value) => value + 1);
            setPracticeIndex(practiceIds.indexOf(ex.id) + 1);
            setRevealed(false);
          } finally {setBusy(false);}
        })}>{t("Следующая карточка")}</button>
      ) : revealed && (
        <>
          <p className="rating-label">
            {t("Насколько легко получилось вспомнить?")}
          </p>
          <div className="ratings">
            {[
              { label: t("Не вспомнил"), rating: 1 },
              { label: t("Трудно"), rating: 2 },
              { label: t("Легко"), rating: 4 },
            ].map(
              ({ label, rating }) => (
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
                          rating,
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
                  <span>{intervalLabel(ex, rating, locale)}</span>
                </button>
              ),
            )}
          </div>
        </>
      )}
    </div>
  );
}
type Action = (fn: () => Promise<unknown>, success?: string) => Promise<void>;
function Library({
  entities,
  settings,
  now,
  onEdit,
  onAdd,
  onPractice,
  act,
}: {
  entities: Entity[];
  settings: Settings;
  now: number;
  onEdit: (e: Entity) => void;
  onAdd: (t?: "word" | "grammar") => void;
  onPractice: (ids: string[]) => void;
  act: Action;
}) {
  const { t, locale } = useI18n();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const usableSelection = entities.filter(e => selected.has(e.id) && e.kind === "note" && !e.deleted && !e.data.paused).map(e => e.id);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [tag, setTag] = useState("");
  const [deleting, setDeleting] = useState<Entity | null>(null);
  const notes = entities.filter((e) => e.kind === "note" && !e.deleted);
  const schedules = new Map<string, Exercise[]>();
  for (const exercise of exercises(entities)) {
    schedules.set(exercise.note.id, [...(schedules.get(exercise.note.id) ?? []), exercise]);
  }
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
          <div className="eyebrow">{t("ТВОЯ КОЛЛЕКЦИЯ")}</div>
          <h1>
            {t("Слова с историей")}
            <span>.</span>
          </h1>
          <p>
            {notes.length}
            {t(" карточек из твоей жизни.")}
          </p>
        </div>
        <button className="button" onClick={() => onAdd()}>
          <Plus size={18} />
          {t(" Добавить карточку")}
        </button>
      </div>
      <div className="filters">
        <div className="search">
          <Search size={18} />
          <input
            aria-label={t("Поиск карточек")}
            placeholder={t("Слово, предложение или перевод")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          aria-label={t("Тип карточек")}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">{t("Все карточки")}</option>
          <option value="word">{t("Слова")}</option>
          <option value="grammar">{t("Грамматика")}</option>
          <option value="paused">{t("На паузе")}</option>
        </select>
        <select
          aria-label={t("Тег")}
          value={tag}
          onChange={(e) => setTag(e.target.value)}
        >
          <option value="">{t("Все теги")}</option>
          {tags.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>
      {usableSelection.length > 0 && <div className="selection-toolbar">
        <span>{t("Выбрано карточек: {0}", [usableSelection.length])}</span>
        <button className="button" onClick={() => onPractice(usableSelection)}>{t("Повторять выбранные")}</button>
        <button className="text-button" onClick={() => setSelected(new Set())}>{t("Снять выбор")}</button>
      </div>}
      {!shown.length ? (
        <Empty
          icon={<Layers />}
          title={
            notes.length
              ? t("Ничего не нашлось")
              : t("Коллекция начинается с одного слова")
          }
          text={
            notes.length
              ? t("Попробуй другой запрос или убери фильтры.")
              : t(
                  "Сохрани знакомое предложение и выбери выражение, которое хочется запомнить.",
                )
          }
        />
      ) : (
        <div className="library-grid">
          {shown.map((e) => (
            <article className="note-card" key={e.id}>
              <label className="card-select"><input type="checkbox" disabled={e.data.paused} checked={selected.has(e.id)}
                onChange={() => setSelected(previous => {const next = new Set(previous); if (next.has(e.id)) next.delete(e.id); else next.add(e.id); return next;})} />{t("Выбрать для практики")}</label>
              <div className="queue-top">
                <span className="tag">
                  {e.data.type === "word" ? t("СЛОВО") : t("ГРАММАТИКА")}
                  {e.data.paused ? t(" · ПАУЗА") : ""}
                </span>
                <div className="inline-actions">
                  <button
                    aria-label={t("Редактировать карточку")}
                    onClick={() => onEdit(e)}
                  >
                    <PenLine size={16} />
                  </button>
                  <button
                    aria-label={
                      e.data.paused
                        ? t("Продолжить повторение")
                        : t("Приостановить")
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
                    aria-label={t("Удалить карточку")}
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
              <div className="card-schedule">
                <p>{creationDay(e, settings.timezone) ? t("Добавлена: {0}", [calendarDayLabel(creationDay(e, settings.timezone)!, locale)]) : t("Дата добавления неизвестна")}</p>
                <strong>{t("Расписание повторений")}</strong>
                {(schedules.get(e.id) ?? []).map((exercise) => (
                  <p key={exercise.id}>
                    <strong>{exercise.mode === "cloze" ? t("Вспомнить выражение: ") : t("Понять значение: ")}</strong>
                    {e.data.paused ? t("На паузе") : !exercise.events.length ? t("Ещё не изучалось — ждёт первого занятия") : (
                      <>{exercise.card.due.getTime() <= now && t("Пора повторить · ")}<time dateTime={exercise.card.due.toISOString()}>{dueDate(exercise.card.due, locale, settings.timezone)}</time></>
                    )}
                  </p>
                ))}
                <small>{settings.timezone}</small>
              </div>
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
        <Modal title={t("Удалить карточку?")} onClose={() => setDeleting(null)}>
          <p>
            {t(
              "Она исчезнет из библиотеки на всех устройствах после синхронизации. История повторений сохранится.",
            )}
          </p>
          <button
            className="button danger full"
            onClick={() =>
              void act(async () => {
                await save("note", deleting.data, deleting.id, true);
                setDeleting(null);
              }, t("Карточка удалена"))
            }
          >
            {t("Удалить карточку")}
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
  const { t } = useI18n();
  const [editing, setEditing] = useState<{
    id?: string;
    data: Reading;
  } | null>(null);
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
              {t("Все тексты")}
            </button>
            <h1>{current.data.title}</h1>
            <p>{current.data.source || t("Твой текст для новых открытий")}</p>
          </div>
          <div className="inline-actions">
            <button
              className="button secondary"
              onClick={() => setEditing({ id: current.id, data: current.data })}
            >
              <PenLine size={16} />
              {t(" Изменить")}
            </button>
            <button
              className="icon-button"
              aria-label={t("Удалить текст")}
              onClick={() => setDeleting(true)}
            >
              <Trash2 size={18} />
            </button>
          </div>
        </div>
        <div className="reader-hint">
          <PenLine size={18} />
          {t(" Выдели слово или выражение, чтобы создать карточку.")}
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
          {selection
            ? t("Карточка из выделенного")
            : t("Сначала выдели выражение")}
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
          <Modal title={t("Удалить текст?")} onClose={() => setDeleting(false)}>
            <p>{t("Созданные из него карточки останутся в библиотеке.")}</p>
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
              {t("Удалить текст")}
            </button>
          </Modal>
        )}
      </>
    );
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">{t("ЧИТАЙ ТО, ЧТО ИНТЕРЕСНО")}</div>
          <h1>
            {t("Тексты, полные открытий")}
            <span>.</span>
          </h1>
          <p>{t("Твоя небольшая библиотека живого английского.")}</p>
        </div>
        <button
          className="button"
          onClick={() =>
            setEditing({ data: { title: "", body: "", source: "" } })
          }
        >
          <Plus size={18} />
          {t(" Добавить текст")}
        </button>
      </div>
      {!texts.length ? (
        <Empty
          icon={<BookOpen />}
          title={t("Начни с небольшого отрывка")}
          text={t(
            "Статья, история или сообщение — вставь текст и собирай новые выражения прямо во время чтения.",
          )}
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
                {e.data.body.trim().split(/\s+/).length}
                {t(" слов")}{" "}
                <span>
                  {
                    entities.filter(
                      (n) =>
                        n.kind === "note" &&
                        !n.deleted &&
                        n.data.textId === e.id,
                    ).length
                  }{" "}
                  {t("карточек")}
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
  editing: {
    id?: string;
    data: Reading;
  };
  onClose: () => void;
  onSave: (d: Reading) => Promise<void>;
}) {
  const { t, errorText } = useI18n();
  const [d, setD] = useState(editing.data);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={editing.id ? t("Изменить текст") : t("Добавить текст")}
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
          {t("Название")}
          <input
            required
            value={d.title}
            onChange={(e) => setD({ ...d, title: e.target.value })}
          />
        </label>
        <label>
          {t("Текст на английском")}
          <textarea
            rows={10}
            required
            value={d.body}
            onChange={(e) => setD({ ...d, body: e.target.value })}
            placeholder={t("Вставь небольшой отрывок…")}
          />
        </label>
        <label>
          {t("Источник ")}
          <span>{t("необязательно")}</span>
          <input
            value={d.source}
            onChange={(e) => setD({ ...d, source: e.target.value })}
          />
        </label>
        {error && <p className="error">{errorText(error)}</p>}
        <button className="button full" disabled={busy}>
          {t("Сохранить текст")}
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
  const { t, locale } = useI18n();
  const reviews = entities.filter((e) => e.kind === "review" && !e.deleted);
  const days = Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (13 - i));
    const key = dayKey(d, settings.timezone);
    return {
      key,
      label: new Intl.DateTimeFormat(locale, {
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
          <div className="eyebrow">{t("КАЖДОЕ ПОВТОРЕНИЕ СЧИТАЕТСЯ")}</div>
          <h1>
            {t("Твой путь в английском")}
            <span>.</span>
          </h1>
          <p>
            {t("Здесь видны маленькие шаги, из которых складывается привычка.")}
          </p>
        </div>
      </div>
      <div className="metrics">
        <div>
          <span className="metric-icon green">
            <CheckCircle2 />
          </span>
          <div>
            <strong>{reviews.length}</strong>
            <span>{t("повторений всего")}</span>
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
            <span>{t("дней с занятиями")}</span>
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
            <span>{t("карточек в библиотеке")}</span>
          </div>
        </div>
      </div>
      <section className="panel">
        <h2>{t("Последние две недели")}</h2>
        <p className="muted">
          {t("Количество повторений за день · ")}
          {settings.timezone}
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
        <h2>{t("Стоит уделить внимание")}</h2>
        {hard.length ? (
          hard.map((e) => (
            <div className="hard-row" key={e.id}>
              <div>
                <p>
                  <Sentence note={e.note.data} />
                </p>
                <span className="muted">
                  {e.note.data.meaning} ·{" "}
                  {e.mode === "cloze" ? t("Воспроизведение") : t("Понимание")}
                </span>
              </div>
              <span className="tag">
                {e.lapses}
                {t(" ошибок")}
              </span>
            </div>
          ))
        ) : (
          <p className="muted">
            {t(
              "После занятий здесь появятся выражения, которые сложнее вспомнить.",
            )}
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
  const { t, errorText, locale } = useI18n();
  const [s, setS] = useState(settings);
  useEffect(() => setS(settings), [JSON.stringify(settings)]);
  const [importing, setImporting] = useState<unknown>(null);
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">{t("В ТВОЁМ РИТМЕ")}</div>
          <h1>
            {t("Настройки")}
            <span>.</span>
          </h1>
          <p>{t("Сделай занятия удобными для себя.")}</p>
        </div>
      </div>
      <div className="settings-grid">
        <section className="panel settings-guide">
          <h2>{t("Как устроено обучение")}</h2>
          <ol>
            <li><strong>{t("Сохраняй сколько угодно.")}</strong>{" "}{t("Карточки сразу попадают в библиотеку. Никакого дневного ограничения на добавление нет.")}</li>
            <li><strong>{t("Начинай с небольшой порции нового.")}</strong>{" "}{t("Числа ниже определяют только первое изучение: сколько новых упражнений предложить сегодня. Это помогает не перегружать будущие повторения.")}</li>
            <li><strong>{t("Возвращайся по расписанию.")}</strong>{" "}{t("После оценки FSRS рассчитывает дату следующего повторения каждого упражнения: не вспомнил — скоро, трудно — раньше, легко — позже. Это автоматическое расписание, а не время урока. Даты видны на главной и в библиотеке.")}</li>
            <li><strong>{t("Хочешь продолжать — занимайся свободно.")}</strong>{" "}{t("Свободная практика доступна на главной даже при пустой очереди. Она не сдвигает даты, не расходует дневной лимит и не записывает оценки.")}</li>
          </ol>
        </section>
        <section className="panel">
          <h2>{t("Сколько нового начинать изучать за день")}</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(
                () => save("settings", s, "settings"),
                t("Настройки сохранены"),
              );
            }}
          >
            <div className="form-row">
              <label>
                {t("Начинать изучать за день: слова")}
                <input
                  type="number"
                  min={0}
                  max={100}
                  aria-describedby="daily-limit-help daily-limit-example"
                  value={s.wordLimit}
                  onChange={(e) =>
                    setS({ ...s, wordLimit: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                {t("Начинать изучать за день: грамматика")}
                <input
                  type="number"
                  min={0}
                  max={100}
                  aria-describedby="daily-limit-help daily-limit-example"
                  value={s.grammarLimit}
                  onChange={(e) =>
                    setS({ ...s, grammarLimit: Number(e.target.value) })
                  }
                />
              </label>
            </div>
            <p className="field-help" id="daily-limit-help">
              {t(
                "Создавать и сохранять карточки можно без ограничений. Здесь выбери, сколько новых упражнений впервые попадёт в занятия за день. Остальные будут ждать следующих дней. Это помогает распределить нагрузку.",
              )}
            </p>
            <p className="field-help" id="daily-limit-example">
              {t("Например: сохранил 20 карточек, выбрал 5 — сегодня начнёшь изучать 5, остальные 15 останутся в библиотеке. Уже начатые упражнения повторяются по расписанию сверх этого числа. Если включены оба режима карточки, каждый считается отдельным упражнением. При значении 0 доступны только повторения по расписанию и свободная практика.")}
            </p>
            <p className="field-help">{t("Новый дневной лимит доступен после полуночи в выбранном часовом поясе.")}</p>
            <label>
              {t("Часовой пояс")}
              <input
                value={s.timezone}
                onChange={(e) => setS({ ...s, timezone: e.target.value })}
              />
            </label>
            <label>
              {t("Оформление")}
              <select
                value={s.theme}
                onChange={(e) =>
                  setS({ ...s, theme: e.target.value as Settings["theme"] })
                }
              >
                <option value="system">{t("Как на устройстве")}</option>
                <option value="light">{t("Светлое")}</option>
                <option value="dark">{t("Тёмное")}</option>
              </select>
            </label>
            <button className="button">{t("Сохранить")}</button>
          </form>
        </section>
        <section className="panel">
          <h2>{t("Всегда под рукой")}</h2>
          <div className="offline-state">
            <span className="metric-icon green">
              <Cloud size={23} />
            </span>
            <strong>
              {initialized && offlineReady
                ? t("Готово к работе офлайн")
                : initialized
                  ? t("Библиотека загружена")
                  : t("Нужна первая синхронизация")}
            </strong>
          </div>
          <p className="muted">
            {t(
              "На iPhone открой сайт в Safari → «Поделиться» → «На экран Домой». Первый запуск и загрузка библиотеки требуют интернета.",
            )}
          </p>
          <p className="field-help">
            {t(
              "После установки открой приложение с сетью и проверь статус готовности. Неотправленные изменения могут потеряться при очистке данных браузера.",
            )}
          </p>
          <div className="sync-details">
            <span>{t("Последняя синхронизация")}</span>
            <strong>
              {lastSync
                ? new Date(lastSync).toLocaleString(locale, {
                    timeZone: settings.timezone,
                  })
                : t("Ещё не было")}
            </strong>
            <span>{t("Ожидают отправки")}</span>
            <strong>{pending}</strong>
          </div>
          {error && <p className="error">{errorText(error)}</p>}
          <div className="button-row">
            <button className="button secondary" onClick={() => void sync()}>
              <RefreshCw size={16} />
              {t(" Синхронизировать")}
            </button>
            <button className="text-button" onClick={login}>
              {t("Войти")}
            </button>
          </div>
        </section>
        <section className="panel">
          <h2>{t("Твои данные")}</h2>
          <p className="muted">
            {t(
              "JSON сохраняет карточки, тексты и всю историю занятий. CSV подходит для переноса содержимого карточек.",
            )}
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
            {t("Восстановить из JSON")}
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
            {t(
              "Восстановление объединяет библиотеку с файлом; совпадающие карточки заменяются. Перед этим сохрани текущую копию.",
            )}
          </p>
        </section>
        <section className="panel">
          <h2>{t("Личный доступ")}</h2>
          {activeUser && (
            <>
              <p className="muted">
                {t("Аккаунт: ")}
                <strong>{activeUser.username}</strong>
              </p>
              <button
                className="button secondary"
                onClick={() => void act(logoutAccount)}
              >
                {t("Выйти из аккаунта")}
              </button>
              <p className="field-help" style={{ marginTop: 12 }}>
                {t(
                  "После выхода офлайн-копия этого аккаунта удалится с устройства. На сервере библиотека сохранится.",
                )}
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
              }, t("Пароль изменён. Войди заново."));
            }}
          >
            <label>
              {t("Текущий пароль")}
              <input
                type="password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </label>
            <label>
              {t("Новый пароль")}
              <input
                type="password"
                required
                minLength={12}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className="button secondary">{t("Изменить пароль")}</button>
          </form>
        </section>
      </div>
      {importing && (
        <Modal
          title={t("Восстановить библиотеку?")}
          onClose={() => setImporting(null)}
        >
          <p>
            {t(
              "Совпадающие карточки будут заменены данными из файла. История объединится без повторного добавления тех же ответов.",
            )}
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
              }, t("Данные восстановлены"))
            }
          >
            {t("Сохранить копию и восстановить")}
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
  const { t } = useI18n();
  const [opened, setOpened] = useState(false);
  return (
    <>
      <div className="alert">
        <strong>
          {t("Есть разные версии правок: ")}
          {conflicts.length}.
        </strong>
        {t(" Обе сохранены.")}{" "}
        <button onClick={() => setOpened(true)}>{t("Выбрать версию")}</button>
      </div>
      {opened && (
        <Modal
          title={t("Согласовать изменения")}
          onClose={() => setOpened(false)}
        >
          {conflicts.map((c) => {
            const data = c.data as Conflict;
            const current =
              entities.find((e) => e.id === data.entityId) ?? data.current;
            return (
              <div className="conflict" key={c.id}>
                <h3>
                  {current.data?.sentence ??
                    current.data?.title ??
                    t("Настройки")}
                </h3>
                <div className="conflict-options">
                  {[
                    { label: t("Текущая версия"), entity: current },
                    {
                      label: t("Правка с другого устройства"),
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
                            t("Версия выбрана"),
                          )
                        }
                      >
                        {t("Выбрать эту версию")}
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
  const { t, locale } = useI18n();
  if (entity.deleted)
    return <p className="version-preview muted">{t("Удалено")}</p>;
  const d = entity.data;
  return (
    <div className="version-preview">
      {entity.kind === "note" ? (
        <>
          <p>
            <Sentence note={d} />
          </p>
          <p>
            <strong>{t("Значение:")}</strong> {d.meaning}
          </p>
          {d.translation && <p>{d.translation}</p>}
          {d.explanation && <p>{d.explanation}</p>}
          <small>
            {d.tags.join(", ")}
            {d.paused ? t(" · На паузе") : ""}
            {d.recognition ? t(" · С упражнением на понимание") : ""}
          </small>
        </>
      ) : entity.kind === "text" ? (
        <>
          <h3>{d.title}</h3>
          <p>{d.body}</p>
        </>
      ) : entity.kind === "settings" ? (
        <>
          <p>
            {t("Новых слов: ")}
            {d.wordLimit}
          </p>
          <p>
            {t("Грамматики: ")}
            {d.grammarLimit}
          </p>
          <p>
            {t("Часовой пояс: ")}
            {d.timezone}
          </p>
          <p>
            {t("Тема:")}{" "}
            {
              {
                light: t("Светлая"),
                dark: t("Тёмная"),
                system: t("Как на устройстве"),
              }[d.theme as Settings["theme"]]
            }
          </p>
        </>
      ) : (
        <p>
          {t("Ответ от ")}
          {new Date(d.at).toLocaleString(locale)}
        </p>
      )}
      {d.source && (
        <p className="muted">
          {t("Источник: ")}
          {d.source}
        </p>
      )}
    </div>
  );
}

function LanguageSwitch() {
  const { language, setLanguage } = useI18n();
  return (
    <button
      type="button"
      className="language-switch"
      aria-label={
        language === "ru"
          ? "Switch interface to English"
          : "Переключить интерфейс на русский"
      }
      onClick={() => setLanguage(language === "ru" ? "en" : "ru")}
    >
      <span aria-hidden="true">◎</span>{" "}
      {language === "ru" ? "English" : "Русский"}
    </button>
  );
}
