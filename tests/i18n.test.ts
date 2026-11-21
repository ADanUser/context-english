import { describe, it, expect } from "vitest";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { translate, translateError } from "../src/i18n";
import translations from "../src/translations.json";
describe("interface language", () => {
  it("keeps placeholders, whitespace and line breaks in translated messages", () => {
    expect(translate("{0} не отправлено", "en", [7])).toBe("7 pending");
    expect(translate(" · На паузе", "en")).toBe(" · Paused");
    expect(translate("Вернём слова\nв память?", "en")).toBe(
      "Bring those words\nback to mind?",
    );
    expect(translate("Сохранить карточку", "ru")).toBe("Сохранить карточку");
  });
  it("does not invent a translation for user text", () =>
    expect(translate("Моя личная заметка", "en")).toBe("Моя личная заметка"));
  it("localizes server errors without exposing untranslated validation details", () => {
    expect(translateError("Неверный логин или пароль", "en")).toBe(
      "Incorrect username or password",
    );
    expect(translateError("Проверьте данные: поле 123", "en")).toBe(
      "Please check your input or try again.",
    );
  });
  it("provides an English translation for every static interface label", () => {
    const source = ts.createSourceFile(
      "App.tsx",
      readFileSync("src/App.tsx", "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const missing: string[] = [];
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        node.expression.getText(source) === "t" &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        const key = node.arguments[0].text;
        if (!(key in translations || key.trim() in translations))
          missing.push(key);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(missing).toEqual([]);
  });
});
