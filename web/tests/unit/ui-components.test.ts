import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Button, buttonClassName, Card, Field, FieldError, FieldHint, FieldLabel, FieldLegend, PageHeader, SectionHeading,
  Select, StatusBadge, TextArea, TextInput,
} from "@/components/ui";

const render = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(element);

/** 共通UI部品（#123）。見た目以外の属性を変えずに要素へ渡すこと。 */
describe("Button", () => {
  it("type・aria 属性・アクセシブルな名前をそのまま button に渡し、type を補わない", () => {
    const html = render(createElement(Button, { "aria-haspopup": "dialog", "aria-expanded": false }, "通報"));
    expect(html).toMatch(/^<button [^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"[^>]*>通報<\/button>$/);
    expect(html).not.toContain("type=");
    expect(render(createElement(Button, { type: "submit" }, "保存する"))).toContain('type="submit"');
  });

  it("送信中は操作できない状態にし、送信中の目印を付ける", () => {
    const html = render(createElement(Button, { type: "submit", pending: true }, "保存中…"));
    expect(html).toContain('disabled=""');
    expect(html).toContain('data-pending=""');
    expect(html).toContain(">保存中…<");
  });

  it("送信中でなければ、disabled の指定だけを反映する", () => {
    expect(render(createElement(Button, { type: "button" }, "x"))).not.toMatch(/disabled|data-pending/);
    const disabled = render(createElement(Button, { type: "button", disabled: true }, "x"));
    expect(disabled).toContain('disabled=""');
    expect(disabled).not.toContain("data-pending");
  });

  it("種類と横の余白をクラス名で切り替え、ページのクラス名を追加できる", () => {
    const primary = buttonClassName();
    const wideDanger = buttonClassName({ variant: "danger", wide: true, className: "page" });
    expect(primary).toMatch(/button/);
    expect(primary).toMatch(/primary/);
    expect(wideDanger).toMatch(/danger/);
    expect(wideDanger).toMatch(/wide/);
    expect(wideDanger.split(" ")).toContain("page");
    expect(wideDanger).not.toMatch(/primary/);
    const secondaryLink = buttonClassName({ variant: "secondaryLink" });
    expect(secondaryLink).toMatch(/secondaryLink/);
    expect(secondaryLink.split(" ").some((name) => /secondary(?!Link)/.test(name))).toBe(false);
  });
});

describe("入力項目", () => {
  it("「必須」「任意」をラベルの末尾に表示し、ラベルの名前に含める", () => {
    expect(render(createElement(FieldLabel, { htmlFor: "a", required: true }, "ログインID")))
      .toMatch(/^<label for="a" class="[^"]+">ログインID<span class="[^"]+">必須<\/span><\/label>$/);
    expect(render(createElement(FieldLabel, { htmlFor: "a", required: "任意" }, "理由"))).toContain(">任意</span>");
    expect(render(createElement(FieldLegend, { optional: true }, "職種"))).toMatch(/^<legend [^>]*>職種<span [^>]*>任意<\/span><\/legend>$/);
    expect(render(createElement(FieldLabel, { htmlFor: "a" }, "キーワード"))).not.toContain("<span");
  });

  it("控えめなラベルはクラス名で切り替え、compact を属性として渡さない", () => {
    const compact = render(createElement(FieldLabel, { htmlFor: "a", compact: true }, "状態"));
    expect(compact).toMatch(/^<label for="a" class="[^"]*compact[^"]*">状態<\/label>$/);
    expect(render(createElement(FieldLegend, { compact: true }, "開催形式"))).toMatch(/^<legend class="[^"]*compact[^"]*">開催形式<\/legend>$/);
    expect(render(createElement(FieldLabel, { htmlFor: "a" }, "状態"))).not.toContain("compact");
  });

  it("変更できない状態の背景色は markLocked を指定したときだけクラス名で付け、属性として渡さない", () => {
    const marked = render(createElement(TextInput, { id: "t", readOnly: true, markLocked: true }));
    expect(marked).toMatch(/class="[^"]*markLocked[^"]*"/);
    expect(marked).not.toMatch(/marklocked=/i);
    expect(render(createElement(TextArea, { id: "b", readOnly: true }))).not.toContain("markLocked");
    expect(render(createElement(Select, { id: "s", disabled: true, markLocked: true }))).toMatch(/class="[^"]*markLocked[^"]*"/);
  });

  it("入力欄の id・aria 属性・値をそのまま渡す", () => {
    const input = render(createElement(TextInput, {
      id: "q", name: "q", defaultValue: "x", "aria-invalid": true, "aria-describedby": "q-help q-error",
    }));
    expect(input).toMatch(/^<input [^>]*\/>$/);
    for (const attribute of ['id="q"', 'name="q"', 'value="x"', 'aria-invalid="true"', 'aria-describedby="q-help q-error"']) {
      expect(input).toContain(attribute);
    }
    const textarea = render(createElement(TextArea, { id: "b", rows: 4, readOnly: true }));
    for (const attribute of [/id="b"/, /rows="4"/, /readonly=""/i]) expect(textarea).toMatch(attribute);
    const select = render(createElement(Select, { id: "s", disabled: true }, createElement("option", { value: "" }, "選択")));
    expect(select).toMatch(/^<select [^>]*><option value="">選択<\/option><\/select>$/);
    for (const attribute of ['id="s"', 'disabled=""']) expect(select).toContain(attribute);
  });

  it("補足説明とエラーは id で参照できる段落にする", () => {
    expect(render(createElement(FieldHint, { id: "h" }, "100文字以内"))).toMatch(/^<p id="h" class="[^"]+">100文字以内<\/p>$/);
    expect(render(createElement(FieldError, { id: "e" }, "入力してください。"))).toMatch(/^<p id="e" class="[^"]+">入力してください。<\/p>$/);
    expect(render(createElement(Field, { relaxed: true }, "x"))).toMatch(/^<div class="[^"]*relaxed[^"]*">x<\/div>$/);
  });

  it("文字サイズの追従はクラス名で切り替え、scalable を属性として渡さない", () => {
    expect(render(createElement(FieldHint, { id: "h", scalable: true }, "500文字以内"))).toMatch(/^<p id="h" class="[^"]*scalable[^"]*">500文字以内<\/p>$/);
    expect(render(createElement(FieldError, { id: "e", scalable: true }, "入力してください。"))).toMatch(/^<p id="e" class="[^"]*scalable[^"]*">入力してください。<\/p>$/);
    expect(render(createElement(FieldHint, { id: "h" }, "100文字以内"))).not.toContain("scalable");
  });
});

describe("状態ラベル・カード・見出し", () => {
  it("状態ラベルは文字で状態を示し、種類をクラス名で切り替える", () => {
    for (const tone of ["info", "success", "warning", "danger", "neutral", "emphasis"] as const) {
      expect(render(createElement(StatusBadge, { tone }, "公開中"))).toMatch(new RegExp(`^<span class="[^"]*${tone}[^"]*">公開中</span>$`));
    }
  });

  it("白い背景の指定はクラス名で切り替え、plain を属性として渡さない", () => {
    const plain = render(createElement(StatusBadge, { tone: "info", plain: true }, "Q&A"));
    expect(plain).toMatch(/^<span class="[^"]*info[^"]*plain[^"]*">Q&amp;A<\/span>$/);
    expect(render(createElement(StatusBadge, { tone: "info" }, "Q&A"))).not.toMatch(/plain/);
  });

  it("カードは指定した要素で描画し、属性を渡す", () => {
    expect(render(createElement(Card, { as: "section", stack: true, "aria-labelledby": "t" }, "x")))
      .toMatch(/^<section aria-labelledby="t" class="[^"]*stack[^"]*">x<\/section>$/);
    expect(render(createElement(Card, null, "x"))).toMatch(/^<div class="[^"]+">x<\/div>$/);
  });

  it("ページの見出しはタイトル・説明・主要操作の順に並べ、説明がなければ出さない", () => {
    const html = render(createElement(PageHeader, {
      title: "Q&A", description: "質問を探せます。", actions: createElement("a", { href: "/questions/new" }, "質問を投稿"),
    }));
    expect(html).toMatch(/^<header [^>]*><h1 [^>]*>Q&amp;A<\/h1><p [^>]*>質問を探せます。<\/p><div [^>]*><a href="\/questions\/new">質問を投稿<\/a><\/div><\/header>$/);
    expect(render(createElement(PageHeader, { title: "ホーム", as: "div" }))).toMatch(/^<div [^>]*><h1 [^>]*>ホーム<\/h1><\/div>$/);
  });

  it("セクションの見出しは階層を指定でき、id を渡す", () => {
    expect(render(createElement(SectionHeading, { id: "s" }, "所属"))).toMatch(/^<h2 id="s" class="[^"]+">所属<\/h2>$/);
    expect(render(createElement(SectionHeading, { level: 3 }, "回答"))).toMatch(/^<h3 class="[^"]+">回答<\/h3>$/);
  });
});
