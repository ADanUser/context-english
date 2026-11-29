import { test, expect, type Page } from "@playwright/test";
async function flipCard(page: Page) {
  const card = page.locator(".study-card");
  if (test.info().project.use.hasTouch) await card.tap();
  else await card.click();
}
async function nextPracticeCard(page: Page) {
  const position = await page.locator(".study-front .practice-position").textContent();
  const button = page.getByRole("button", {name: "Следующая карточка", exact: true});
  try {
    // Finish the flip before scrolling past its transformed faces in WebKit.
    await expect.poll(() => page.locator(".study-card-inner").evaluate(element =>
      new DOMMatrix(getComputedStyle(element).transform).m11,
    )).toBeLessThan(-0.9999);
    await button.evaluate(element => {
      const rect = element.getBoundingClientRect();
      window.scrollTo(scrollX, scrollY + rect.top - (innerHeight - rect.height) / 2);
    });
    await expect(button).toBeInViewport();
    if (test.info().project.use.hasTouch) await button.tap({timeout: 10000});
    else await button.click({timeout: 10000});
    await expect.poll(async () => await page.locator(".study-front .practice-position").count()
      ? page.locator(".study-front .practice-position").textContent() : null).not.toBe(position);
  }
  catch (error) {
    console.log("Practice layout", await page.evaluate(() => ({
      height: innerHeight, scroll: scrollY, pageHeight: document.documentElement.scrollHeight,
      clientHeight: document.documentElement.clientHeight, bodyHeight: document.body.clientHeight,
      viewport: window.visualViewport ? {height: visualViewport!.height, offset: visualViewport!.offsetTop, scale: visualViewport!.scale} : null,
      focus: document.activeElement?.outerHTML.slice(0, 400),
      scrollingElement: document.scrollingElement?.tagName,
      roots: [document.documentElement, document.body, document.querySelector("#root"), document.querySelector(".app"), document.querySelector(".main-wrap"), document.querySelector("main")].map(el => el && ({tag: el.className || el.tagName, height: el.clientHeight, scrollHeight: el.scrollHeight, overflow: getComputedStyle(el).overflow, rect: el.getBoundingClientRect().toJSON()})),
      button: document.querySelector(".practice-next")?.getBoundingClientRect().toJSON(),
      card: document.querySelector(".study-card")?.getBoundingClientRect().toJSON(),
    })));
    throw error;
  }
}
async function login(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Войти", exact: true })
    .first()
    .click();
  await page.getByLabel("Логин", { exact: true }).fill("owner");
  await page.getByLabel("Пароль", { exact: true }).fill("context-e2e-password");
  await page.getByRole("button", { name: "Войти и синхронизировать" }).click();
  await expect(page.getByText("Сохранено на сервере")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
async function navigate(page: Page, label: string) {
  const buttons = page.getByRole("button", { name: label, exact: true });
  for (let i = 0; i < (await buttons.count()); i++)
    if (await buttons.nth(i).isVisible()) {
      await buttons.nth(i).click();
      return;
    }
  throw new Error("Navigation missing: " + label);
}
async function selectText(
  page: Page,
  label: string,
  start: number,
  end: number,
) {
  await page.getByLabel(label).evaluate(
    (element, args) => {
      const el = element as HTMLTextAreaElement;
      el.focus();
      el.setSelectionRange(args[0], args[1]);
      document.dispatchEvent(new Event("selectionchange", { bubbles: true }));
      el.dispatchEvent(
        new KeyboardEvent("keyup", { key: "Shift", bubbles: true }),
      );
    },
    [start, end],
  );
}
test("manual card, review offline, reload, sync to second device", async ({
  page,
  context,
  browser,
  browserName,
}) => {
  await login(page);
  const state = await (await page.request.get("/api/sync/pull")).json();
  const ops = state.entities
    .filter((e: any) => e.kind === "note" && !e.deleted)
    .map((e: any) => ({
      id: crypto.randomUUID(),
      entityId: e.id,
      kind: e.kind,
      baseRev: e.rev,
      baseVersion: e.version,
      deleted: true,
      data: e.data,
      at: new Date().toISOString(),
    }));
  const settings = state.entities.find((e: any) => e.id === "settings");
  ops.push({
    id: crypto.randomUUID(),
    entityId: "settings",
    kind: "settings",
    baseRev: settings?.rev ?? 0,
    baseVersion: settings?.version,
    deleted: false,
    data: {
      wordLimit: 100,
      grammarLimit: 100,
      timezone: "Asia/Yekaterinburg",
      theme: "light",
    },
    at: new Date().toISOString(),
  });
  if (ops.length) {
    await page.request.post("/api/sync/push", {
      headers: { origin: "http://localhost:4173" },
      data: { operations: ops },
    });
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/sync/pull")),
      page.locator(".sync-status").click(),
    ]);
  }
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page
    .getByRole("button", { name: "Добавить карточку", exact: true })
    .first()
    .click();
  await page.getByLabel("Предложение на английском").fill("I had had lunch.");
  await selectText(page, "Предложение на английском", 6, 9);
  await expect(page.getByText("Выбрано:")).toBeVisible();
  const meaning = "Пообедал " + Date.now();
  await page.getByLabel("Значение / подсказка по-русски").fill(meaning);
  await page
    .getByRole("button", { name: "Сохранить карточку", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Сохранено на сервере")).toBeVisible();
  // Playwright WebKit's offline flag breaks SW-served navigations (issue #42775).
  // Closing the test origin exercises the real cached navigation path instead.
  if (browserName === "webkit")
    await fetch("http://127.0.0.1:4176/stop", { method: "POST" });
  else await context.setOffline(true);
  try {
    await page.reload();
    if (browserName !== "webkit")
      await expect(
        page.getByText("Без интернета", { exact: true }),
      ).toBeVisible();
    await page
      .getByRole("button", { name: "Начать повторение", exact: true })
      .click();
    const card = page.locator(".study-card");
    await expect(card).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".study-front .study-sentence")).toHaveText("I had ••• lunch.");
    await page.screenshot({path: `test-results/study-front-${test.info().project.name}.png`, fullPage: true});
    await card.click();
    await expect(card).toHaveAttribute("aria-expanded", "true");
    await expect.poll(() => page.locator(".study-card-inner").evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m11)).toBeLessThan(-0.9999);
    await page.screenshot({path: `test-results/study-back-${test.info().project.name}.png`, fullPage: true});
    await expect(page.locator(".study-back .study-sentence")).toHaveText("I had had lunch.");
    await expect(page.locator(".ratings button")).toHaveCount(3);
    await expect(page.getByRole("button", { name: /Хорошо/ })).toHaveCount(0);
    await card.click();
    await expect(card).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".ratings button")).toHaveCount(0);
    // Keyboard flip works too; neither direction records a review.
    await card.focus();
    await card.press("Enter");
    await expect(card).toHaveAttribute("aria-expanded", "true");
    await card.press("Space");
    await expect(card).toHaveAttribute("aria-expanded", "false");
    await card.click();
    await page.getByRole("button", { name: /Легко/ }).click();
    await page
      .getByRole("button", { name: "Вернуться на главную", exact: true })
      .click();
    await page.reload();
    if (browserName !== "webkit")
      await expect(
        page.getByText("Без интернета", { exact: true }),
      ).toBeVisible();
  } finally {
    if (browserName === "webkit")
      await fetch("http://127.0.0.1:4176/start", { method: "POST" });
    else await context.setOffline(false);
  }
  await page.locator(".sync-status").click();
  await expect(page.getByText("Сохранено на сервере")).toBeVisible();
  const second = await browser.newContext();
  const other = await second.newPage();
  await login(other);
  await navigate(other, "Карточки");
  await other.getByRole("textbox", { name: "Поиск карточек" }).fill(meaning);
  await expect(other.locator(".note-card")).toHaveCount(1);
  const synced = await (await other.request.get("/api/sync/pull")).json();
  const added = synced.entities.find(
    (e: any) => e.kind === "note" && e.data.meaning === meaning,
  );
  const events = synced.entities.filter(
    (e: any) => e.kind === "review" && e.data.noteId === added.id,
  );
  expect(events).toHaveLength(1);
  expect(events[0].data.rating).toBe(4);
  await second.close();
});
test("text selection creates an independent sentence card", async ({
  page,
}) => {
  await login(page);
  await navigate(page, "Тексты");
  await page
    .getByRole("button", { name: "Добавить текст", exact: true })
    .click();
  await page
    .getByLabel("Название", { exact: true })
    .fill("A small story " + Date.now());
  await page
    .getByLabel("Текст на английском")
    .fill("It was sunny. We put off the meeting. I went home.");
  await page
    .getByRole("button", { name: "Сохранить текст", exact: true })
    .click();
  await page.locator(".reader").evaluate((el) => {
    const text = el.firstChild!;
    const range = document.createRange();
    range.setStart(text, 17);
    range.setEnd(text, 24);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.getByRole("button", { name: "Карточка из выделенного" }).click();
  await expect(page.getByLabel("Предложение на английском")).toHaveValue(
    "We put off the meeting.",
  );
  await page.getByLabel("Значение / подсказка по-русски").fill("отложили");
  await page
    .getByRole("button", { name: "Сохранить карточку", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
test("mobile layout stays within viewport", async ({ page }) => {
  await login(page);
  await expect(page.locator("h1")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: `test-results/home-${test.info().project.name}.png`,
    fullPage: true,
  });
});

test("registration keeps offline libraries separate and logout clears local account", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Войти", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Нет аккаунта? Зарегистрироваться" })
    .click();
  const username = "student_" + Date.now();
  await page.getByLabel("Логин", { exact: true }).fill(username);
  await page.getByLabel("Пароль", { exact: true }).fill("student-password-123");
  await page
    .getByRole("button", { name: "Создать аккаунт", exact: true })
    .click();
  await expect(page.getByText("Сохранено на сервере")).toBeVisible();
  await navigate(page, "Карточки");
  await expect(page.locator(".note-card")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Добавить карточку", exact: true })
    .first()
    .click();
  await page.getByLabel("Предложение на английском").fill("I like tea.");
  await selectText(page, "Предложение на английском", 7, 10);
  await page
    .getByLabel("Значение / подсказка по-русски")
    .fill("личное слово " + username);
  await page
    .getByRole("button", { name: "Сохранить карточку", exact: true })
    .click();
  await expect(page.getByText("Сохранено на сервере")).toBeVisible();
  await navigate(page, "Настройки");
  await Promise.all([
    page.waitForNavigation({ waitUntil: "load" }),
    page
      .getByRole("button", { name: "Выйти из аккаунта", exact: true })
      .click(),
  ]);
  await expect(
    page.getByRole("button", { name: "Войти", exact: true }).first(),
  ).toBeVisible();
  await login(page);
  await navigate(page, "Карточки");
  await page.getByRole("textbox", { name: "Поиск карточек" }).fill(username);
  await expect(page.locator(".note-card")).toHaveCount(0);
});

test("interface language persists and leaves personal learning content untouched", async ({
  page,
  context,
}) => {
  await login(page);
  await page
    .getByRole("button", { name: "Добавить карточку", exact: true })
    .first()
    .click();
  await page.getByLabel("Предложение на английском").fill("I enjoy reading.");
  await selectText(page, "Предложение на английском", 8, 15);
  const meaning = "моя подсказка " + Date.now();
  await page.getByLabel("Значение / подсказка по-русски").fill(meaning);
  await page.getByLabel("Заметка", { exact: true }).fill("Моя личная заметка");
  await page
    .getByRole("button", { name: "Сохранить карточку", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Switch interface to English", exact: true })
    .click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    page.getByRole("button", { name: "Add card", exact: true }).first(),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await navigate(page, "Cards");
  await page.getByRole("textbox", { name: "Search cards" }).fill(meaning);
  await expect(page.locator(".note-card")).toHaveCount(1);
  await expect(page.locator(".note-card")).toContainText(meaning);
  await page.getByRole("button", { name: "Edit card", exact: true }).click();
  await expect(page.getByLabel("English sentence")).toHaveValue(
    "I enjoy reading.",
  );
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue(
    "Моя личная заметка",
  );
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await context.setOffline(true);
  await page
    .getByRole("button", {
      name: "Переключить интерфейс на русский",
      exact: true,
    })
    .click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(
    page.getByRole("textbox", { name: "Поиск карточек" }),
  ).toBeVisible();
  await expect(page.locator(".note-card")).toContainText(meaning);
  await context.setOffline(false);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});


test("daily limits explain starting study rather than creating cards in both languages", async ({ page }) => {
  await login(page);
  await navigate(page, "Настройки");
  await expect(page.getByLabel("Начинать изучать за день: слова")).toBeVisible();
  await expect(page.getByLabel("Начинать изучать за день: грамматика")).toBeVisible();
  await expect(page.getByText(/Создавать и сохранять карточки можно без ограничений/)).toBeVisible();
  await expect(page.getByText(/При значении 0 доступны только повторения/)).toBeVisible();
  await expect(page.getByRole("heading", {name: "Как устроено обучение"})).toBeVisible();
  await page.screenshot({path: `test-results/schedule-settings-${test.info().project.name}.png`, fullPage: true});
  await page.getByRole("button", { name: "Switch interface to English" }).click();
  await expect(page.getByLabel("Start learning each day: vocabulary")).toBeVisible();
  await expect(page.getByText(/Create and save as many cards as you like/)).toBeVisible();
});


test("three ratings keep their FSRS values across cloze, recognition and grammar", async ({ page }) => {
  await page.goto("/");
  const credentials = { username: "flip_" + Date.now(), password: "flip-test-password-123" };
  const registered = await page.request.post("/api/auth/register", {
    headers: { origin: "http://localhost:4173" }, data: credentials,
  });
  expect(registered.ok()).toBe(true);
  const signedIn = await page.request.post("/api/auth/login", {
    headers: { origin: "http://localhost:4173" }, data: credentials,
  });
  expect(signedIn.ok()).toBe(true);
  const wordId = crypto.randomUUID(), grammarId = crypto.randomUUID();
  const at = new Date().toISOString();
  const pushed = await page.request.post("/api/sync/push", {
    headers: { origin: "http://localhost:4173" },
    data: { operations: [
      { id: crypto.randomUUID(), entityId: wordId, kind: "note", baseRev: 0, deleted: false, at,
        data: { type: "word", sentence: "I enjoy reading.", start: 8, end: 15, meaning: "чтение", translation: "Мне нравится читать.", recognition: true } },
      { id: crypto.randomUUID(), entityId: grammarId, kind: "note", baseRev: 0, deleted: false, at,
        data: { type: "grammar", sentence: "She has lived here since 2020.", start: 19, end: 24, meaning: "начальная точка", explanation: "since указывает начальную точку" } },
    ] },
  });
  expect(pushed.ok()).toBe(true);
  await page.getByRole("button", { name: "Войти", exact: true }).first().click();
  await page.getByLabel("Логин", { exact: true }).fill(credentials.username);
  await page.getByLabel("Пароль", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Войти и синхронизировать" }).click();
  await expect(page.getByText("Сохранено на сервере")).toBeVisible();
  await page.getByRole("button", { name: "Начать повторение", exact: true }).click();
  const card = page.locator(".study-card");
  await card.click();
  await expect(page.locator(".study-back")).toContainText("Мне нравится читать.");
  await page.getByRole("button", { name: /Не вспомнил/ }).click();
  await expect(card).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".study-front .tag")).toHaveText("Вспомни значение выделенного");
  await expect(page.locator(".study-front .study-sentence")).toHaveText("I enjoy reading.");
  await card.click();
  await expect(page.locator(".study-back .answer h3")).toHaveText("чтение");
  await page.getByRole("button", { name: /Трудно/ }).click();
  await page.getByRole("button", { name: "Вернуться на главную", exact: true }).click();
  await page.locator(".queue-card").filter({has: page.getByRole("heading", {name: "Грамматика в контексте"})}).getByRole("button", {name: "Начать занятие"}).click();
  await expect(card).toHaveAttribute("aria-expanded", "false");
  await card.click();
  await expect(page.locator(".study-back .explanation")).toHaveText("since указывает начальную точку");
  await card.click();
  await expect(card).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".study-front .study-sentence")).toHaveText("She has lived here ••• 2020.");
  await card.click();
  await page.getByRole("button", {name: /Легко/}).click();
  await expect(page.getByRole("button", { name: "Вернуться на главную", exact: true })).toBeVisible();
  await expect.poll(async () => {
    const state = await (await page.request.get("/api/sync/pull")).json();
    return state.entities.filter((e: any) => e.kind === "review").length;
  }).toBe(3);
  const data = await (await page.request.get("/api/sync/pull")).json();
  const reviews = data.entities.filter((e: any) => e.kind === "review");
  expect(reviews).toHaveLength(3);
  expect(reviews.find((e: any) => e.data.noteId === wordId && e.data.mode === "cloze").data.rating).toBe(1);
  expect(reviews.find((e: any) => e.data.mode === "recognition").data.rating).toBe(2);
  expect(reviews.find((e: any) => e.data.noteId === grammarId).data.rating).toBe(4);
});

test("free practice works offline with an empty scheduled queue and preserves history and allowance", async ({ page, context }) => {
  await page.goto("/");
  const credentials = { username: "practice_" + Date.now(), password: "practice-password-123" };
  for (const path of ["register", "login"]) {
    const response = await page.request.post("/api/auth/" + path, {
      headers: { origin: "http://localhost:4173" }, data: credentials,
    });
    expect(response.ok()).toBe(true);
  }
  const learned = crypto.randomUUID(), fresh = crypto.randomUUID(), grammar = crypto.randomUUID();
  const at = new Date().toISOString();
  const note = {type: "word", sentence: "I enjoy reading.", start: 8, end: 15, meaning: "уже учил"};
  const fixture = [
    {entityId: learned, kind: "note", data: note},
    {entityId: fresh, kind: "note", data: {...note, meaning: "ещё не учил", recognition: true}},
    {entityId: grammar, kind: "note", data: {...note, type: "grammar", meaning: "грамматика"}},
    {entityId: crypto.randomUUID(), kind: "note", data: {...note, paused: true}},
    {entityId: crypto.randomUUID(), kind: "review", data: {noteId: learned, mode: "cloze", type: "word", rating: 4, at: new Date(Date.now() - 60000).toISOString()}},
    {entityId: "settings", kind: "settings", data: {wordLimit: 0, grammarLimit: 0, timezone: "Asia/Yekaterinburg", theme: "dark"}},
  ];
  const pushed = await page.request.post("/api/sync/push", {
    headers: { origin: "http://localhost:4173" },
    data: {operations: fixture.map(e => ({...e, id: crypto.randomUUID(), baseRev: 0, deleted: false, at}))},
  });
  expect(pushed.ok()).toBe(true);
  await page.getByRole("button", {name: "Войти", exact: true}).first().click();
  await page.getByLabel("Логин", {exact: true}).fill(credentials.username);
  await page.getByLabel("Пароль", {exact: true}).fill(credentials.password);
  await page.getByRole("button", {name: "Войти и синхронизировать"}).click();
  await expect(page.getByText("Сохранено на сервере")).toBeVisible();
  const baseline = await (await page.request.get("/api/sync/pull")).json();
  const words = page.locator(".queue-card").filter({has: page.getByRole("heading", {name: "Слова и выражения"})});
  await expect(words).toContainText("На сейчас всё по расписанию.");
  await expect(words).toContainText("Ближайшее повторение:");
  await expect(page.locator(".hero-meta")).toContainText("Ближайшее повторение:");
  await expect(words).toContainText("Ждут первого изучения: 2.");
  await expect(words.getByRole("button", {name: "Начать занятие"})).toHaveCount(0);
  await page.screenshot({path: `test-results/schedule-home-${test.info().project.name}.png`, fullPage: true});
  await page.locator(".queue-grid").screenshot({path: `test-results/schedule-queues-${test.info().project.name}.png`});
  await context.setOffline(true);
  await words.getByRole("button", {name: "Свободная практика", exact: true}).click();
  await page.getByRole("button", {name: "Начать практику", exact: true}).click();
  await expect(page.locator(".practice-notice")).toContainText("Без оценок и изменений расписания");
  for (let i = 0; i < 2; i++) {
    await expect(page.locator(".study-card")).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("button", {name: "Следующая карточка", exact: true})).toBeDisabled();
    await flipCard(page);
    await expect(page.locator(".ratings button")).toHaveCount(0);
    await nextPracticeCard(page);
  }
  await expect(page.getByRole("heading", {name: "Свободная практика завершена"})).toBeVisible();
  await page.getByRole("button", {name: "Начать новый круг"}).click();
  await expect(page.locator(".study-card")).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", {name: "Завершить занятие"}).click();
  const grammarQueue = page.locator(".queue-card").filter({has: page.getByRole("heading", {name: "Грамматика в контексте"})});
  await grammarQueue.getByRole("button", {name: "Свободная практика"}).click();
  await page.getByRole("button", {name: "Начать практику", exact: true}).click();
  await flipCard(page);
  await nextPracticeCard(page);
  await expect(page.getByRole("heading", {name: "Свободная практика завершена"})).toBeVisible();
  await page.getByRole("button", {name: "Вернуться на главную"}).click();
  await navigate(page, "Карточки");
  const studied = page.locator(".note-card").filter({has: page.locator("time")});
  await expect(studied).toHaveCount(1);
  await expect(studied).toContainText("Расписание повторений");
  await expect(page.getByText("Ещё не изучалось — ждёт первого занятия")).toHaveCount(3);
  await page.getByRole("button", {name: "Switch interface to English"}).click();
  await expect(studied).toContainText("Review schedule");
  await navigate(page, "Today");
  await expect(page.locator(".queue-card").first()).toContainText("Next scheduled review:");
  await expect(page.locator(".queue-card").first()).toContainText("Waiting to be studied for the first time: 2.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const local = await page.evaluate(() => new Promise<{pending: number; reviews: number}>((resolve, reject) => {
    const user = JSON.parse(localStorage.getItem("context-user")!);
    const opened = indexedDB.open("context-user-" + user.id);
    opened.onerror = () => reject(opened.error);
    opened.onsuccess = () => {
      const db = opened.result, transaction = db.transaction(["entities", "outbox"], "readonly");
      const count = transaction.objectStore("outbox").count();
      const all = transaction.objectStore("entities").getAll();
      transaction.oncomplete = () => {resolve({pending: count.result, reviews: all.result.filter(e => e.kind === "review").length}); db.close();};
      transaction.onerror = () => reject(transaction.error);
    };
  }));
  expect(local).toEqual({pending: 0, reviews: 1});
  await context.setOffline(false);
  const after = await (await page.request.get("/api/sync/pull")).json();
  expect(after.entities).toEqual(baseline.entities);
});

async function customPracticeAccount(page: Page) {
  await page.goto("/");
  const credentials = {username: "custom_" + Date.now(), password: "custom-practice-password"};
  for (const path of ["register", "login"]) expect((await page.request.post("/api/auth/" + path, {headers: {origin: "http://localhost:4173"}, data: credentials})).ok()).toBe(true);
  const operations = Array.from({length: 32}, (_, i) => {
    const createdAt = new Date(Date.now() - (i < 12 ? 0 : 86400000)).toISOString();
    return {id: crypto.randomUUID(), entityId: crypto.randomUUID(), kind: "note", baseRev: 0, deleted: false, at: new Date().toISOString(),
      data: {type: i % 3 === 0 ? "grammar" : "word", sentence: "I like item " + String(i).padStart(2, "0") + ".", start: 7, end: 11, meaning: "карточка " + i, createdAt, paused: i === 11, recognition: i % 3 !== 0}};
  });
  expect((await page.request.post("/api/sync/push", {headers: {origin: "http://localhost:4173"}, data: {operations}})).ok()).toBe(true);
  await page.getByRole("button", {name: "Войти", exact: true}).first().click();
  await page.getByLabel("Логин", {exact: true}).fill(credentials.username);
  await page.getByLabel("Пароль", {exact: true}).fill(credentials.password);
  await page.getByRole("button", {name: "Войти и синхронизировать"}).click();
  await expect(page.getByText("Сохранено на сервере")).toBeVisible();
  return (await page.request.get("/api/sync/pull")).json();
}
async function finishCustomPractice(page: Page, count: number) {
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    await expect(page.locator(".study-front .practice-position")).toHaveText(`Карточка ${i + 1} из ${count}`);
    seen.add((await page.locator(".study-front .study-sentence").innerText()).trim());
    await flipCard(page);
    await expect(page.locator(".study-back .practice-position")).toHaveText(`Карточка ${i + 1} из ${count}`);
    await expect(page.locator(".ratings button")).toHaveCount(0);
    await nextPracticeCard(page);
  }
  expect(seen.size).toBe(count);
  await expect(page.getByRole("heading", {name: "Свободная практика завершена"})).toBeVisible();
  return seen;
}
test("addition calendar groups each day and launches only that day's cards, with numbering offline", async ({page, context}) => {
  const before = await customPracticeAccount(page);
  await expect(page.locator(".today-added strong")).toHaveText("12");
  await page.locator(".addition-calendar").screenshot({path: `test-results/additions-calendar-${test.info().project.name}.png`});
  await page.locator(".calendar-day").filter({has: page.locator("strong", {hasText: /^12$/})}).click();
  await expect(page.getByLabel("Какие карточки", {exact: true})).toHaveValue("day");
  await expect(page.locator(".practice-choice")).toHaveCount(11);
  await expect(page.locator(".practice-pool")).not.toContainText("item 12.");
  await page.getByLabel("Карточек за занятие").fill("2");
  await page.locator(".modal-head").scrollIntoViewIfNeeded();
  await page.screenshot({path: `test-results/day-practice-${test.info().project.name}.png`, fullPage: true});
  await context.setOffline(true);
  await page.getByRole("button", {name: "Начать практику", exact: true}).click();
  await finishCustomPractice(page, 2);
  await page.getByRole("button", {name: "Вернуться на главную"}).click();
  const previousDay = page.locator(".calendar-day").filter({has: page.locator("strong", {hasText: /^20$/})});
  if (!(await previousDay.count())) await page.getByRole("button", {name: "Предыдущий месяц"}).click();
  await previousDay.click();
  await expect(page.locator(".practice-choice")).toHaveCount(20);
  await expect(page.locator(".practice-pool")).not.toContainText("item 00.");
  await page.getByLabel("Отметить вручную", {exact: true}).check();
  await page.locator(".practice-choice input").first().check();
  await page.locator(".practice-choice input").last().check();
  await expect(page.locator(".practice-planned")).toHaveText("В занятии будет карточек: 2");
  await page.getByRole("button", {name: "Начать практику", exact: true}).click();
  await finishCustomPractice(page, 2);
  await context.setOffline(false);
  expect((await (await page.request.get("/api/sync/pull")).json()).entities).toEqual(before.entities);
});
test("random twenty cards and manual library selections produce unique mixed practice decks", async ({page}) => {
  test.setTimeout(90000);
  const before = await customPracticeAccount(page);
  await page.getByRole("button", {name: "Выбрать карточки для практики"}).click();
  await expect(page.getByLabel("Тип карточек", {exact: true})).toHaveValue("all");
  await page.getByLabel("Карточек за занятие").fill("20");
  await expect(page.locator(".practice-planned")).toHaveText("В занятии будет карточек: 20");
  await page.getByRole("button", {name: "Начать практику", exact: true}).click();
  await finishCustomPractice(page, 20);
  await page.getByRole("button", {name: "Вернуться на главную"}).click();
  await navigate(page, "Карточки");
  await page.locator(".card-select input:not(:disabled)").first().check();
  await page.locator(".card-select input:not(:disabled)").last().check();
  await page.getByRole("button", {name: "Повторять выбранные", exact: true}).click();
  await expect(page.getByLabel("Отметить вручную", {exact: true})).toBeChecked();
  await expect(page.locator(".practice-planned")).toHaveText("В занятии будет карточек: 2");
  await page.getByRole("button", {name: "Начать практику", exact: true}).click();
  await finishCustomPractice(page, 2);
  expect((await (await page.request.get("/api/sync/pull")).json()).entities).toEqual(before.entities);
  await page.getByRole("button", {name: "Вернуться на главную"}).click();
  await page.getByRole("button", {name: "Switch interface to English"}).click();
  await page.getByRole("button", {name: "Choose cards to practise"}).click();
  await expect(page.getByRole("heading", {name: "Set up free practice"})).toBeVisible();
  await expect(page.getByLabel("Cards per session")).toBeVisible();
  await page.screenshot({path: `test-results/custom-practice-${test.info().project.name}.png`, fullPage: true});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("random batches cover a whole round without repeats before an explicit reset", async ({page}) => {
  test.setTimeout(90000);
  const before = await customPracticeAccount(page);
  await page.getByRole("button", {name: "Выбрать карточки для практики"}).click();
  await page.getByLabel("Карточек за занятие").fill("20");
  await page.getByRole("button", {name: "Начать практику", exact: true}).click();
  const first = await finishCustomPractice(page, 20);
  await page.getByRole("button", {name: "Следующая порция: 11 карточек", exact: true}).click();
  const second = await finishCustomPractice(page, 11);
  for (const card of second) expect(first.has(card)).toBe(false);
  await expect(page.getByText("Все карточки этого круга пройдены. Можно начать новый круг.")).toBeVisible();
  await page.getByRole("button", {name: "Начать новый круг", exact: true}).click();
  await expect(page.locator(".study-front .practice-position")).toHaveText("Карточка 1 из 20");
  expect((await (await page.request.get("/api/sync/pull")).json()).entities).toEqual(before.entities);
});
test("marked cards get priority, overflow survives smaller batches, and unmarked repeats leave the queue", async ({page, context}) => {
  test.setTimeout(90000);
  const before = await customPracticeAccount(page);
  await page.getByRole("button", {name: "Выбрать карточки для практики"}).click();
  await page.getByLabel("Карточек за занятие").fill("5");
  await context.setOffline(true);
  await page.getByRole("button", {name: "Начать практику", exact: true}).click();
  const marked: string[] = [];
  for (let i = 0; i < 5; i++) {
    marked.push((await page.locator(".study-front .study-sentence").innerText()).trim());
    await page.getByLabel("Повторить в следующей порции", {exact: true}).check();
    await expect(page.locator(".study-card")).toHaveAttribute("aria-expanded", "false");
    await flipCard(page);
    await nextPracticeCard(page);
  }
  await page.getByLabel("Карточек в следующей порции").fill("2");
  await page.getByRole("button", {name: "Следующая порция: 2 карточек", exact: true}).click();
  const repeated = await finishCustomPractice(page, 2);
  expect([...repeated].sort()).toEqual(marked.slice(0, 2).sort());
  await page.getByLabel("Карточек в следующей порции").fill("5");
  await page.getByRole("button", {name: "Следующая порция: 5 карточек", exact: true}).click();
  const next = await finishCustomPractice(page, 5);
  expect(marked.filter(card => next.has(card)).sort()).toEqual(marked.slice(2).sort());
  for (const card of repeated) expect(next.has(card)).toBe(false);
  await context.setOffline(false);
  await page.reload();
  await page.getByRole("button", {name: "Выбрать карточки для практики"}).click();
  await expect(page.locator(".practice-round-summary")).toContainText("пройдено 7 из 31");
  await expect(page.locator(".practice-round-summary")).toContainText("Отмечено на повтор: 0");
  await expect(page.locator(".practice-choice")).toHaveCount(24);
  await page.screenshot({path: `test-results/practice-round-${test.info().project.name}.png`, fullPage: true});
  expect((await (await page.request.get("/api/sync/pull")).json()).entities).toEqual(before.entities);
});
