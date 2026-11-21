import { test, expect, type Page } from "@playwright/test";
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
    await expect(page.locator(".study-sentence")).toContainText("I had");
    await page
      .getByRole("button", { name: "Показать ответ", exact: true })
      .click();
    await page.getByRole("button", { name: /Хорошо/ }).click();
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
  expect(
    synced.entities.filter(
      (e: any) => e.kind === "review" && e.data.noteId === added.id,
    ),
  ).toHaveLength(1);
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
