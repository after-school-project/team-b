import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Avatar, avatarTone, Button, buttonClassName, Card, ChoiceChips, Field, FieldError, FieldHint, FieldLabel, FieldLegend,
  FilterDisclosure, MenuButton, MoreMenu, PageHeader, Pager, SectionHeading, Select, StatusBadge, TextArea, TextInput,
  VisuallyHidden,
} from "@/components/ui";
import type { FilterDisclosureProps, MenuButtonProps, MoreMenuProps } from "@/components/ui";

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
  });

  it("ピル型と小さいサイズをクラス名で切り替え、属性として渡さない", () => {
    expect(buttonClassName({ pill: true })).toMatch(/pill/);
    expect(buttonClassName({ variant: "secondary", compact: true })).toMatch(/compact/);
    expect(buttonClassName()).not.toMatch(/pill|compact/);
    const html = render(createElement(Button, { type: "button", pill: true, compact: true }, "x"));
    expect(html).not.toMatch(/ pill=| compact=/);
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

  it("ピル型の選択肢はラジオボタンで、見出し・name・値・既定の選択を出力する", () => {
    const html = render(createElement(ChoiceChips, {
      name: "status", legend: "解決状態", defaultValue: "open",
      options: [{ value: "", label: "すべて" }, { value: "open", label: "未解決" }],
    }));
    expect(html).toMatch(/^<fieldset [^>]*><legend [^>]*>解決状態<\/legend>/);
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html).toMatch(/<input [^>]*name="status"[^>]*checked=""[^>]*value="open"/);
    expect(html).not.toMatch(/<input [^>]*value=""[^>]*checked/);
    expect(html).toContain(">未解決</span>");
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

  it("英字の見出しを指定すると帯で表示し、英字は読み上げず、戻るリンク・主要操作を置く", () => {
    const html = render(createElement(PageHeader, {
      label: "QUESTIONS", title: "Q&A", description: "質問を探せます。", even: true,
      back: createElement("a", { href: "/" }, "ホームへ戻る"), actions: createElement("a", { href: "/questions/new" }, "質問を投稿"),
    }));
    expect(html).toMatch(/^<header class="[^"]*band[^"]*even[^"]*">/);
    expect(html).toMatch(/<p class="[^"]*" aria-hidden="true">QUESTIONS<\/p><h1 [^>]*>Q&amp;A<\/h1><p [^>]*>質問を探せます。<\/p>/);
    expect(html.indexOf("ホームへ戻る")).toBeLessThan(html.indexOf("QUESTIONS"));
    expect(html.indexOf("質問を投稿")).toBeGreaterThan(html.indexOf("質問を探せます。"));
  });

  it("管理エリアの帯は低い帯にし、戻るリンクがなくても同じ場所を空ける", () => {
    const html = render(createElement(PageHeader, { label: "ADMIN", title: "管理エリア", tone: "admin" }));
    expect(html).toMatch(/^<header class="[^"]*admin[^"]*compact[^"]*">/);
    expect(html).toMatch(/<div class="[^"]*backSpace[^"]*" aria-hidden="true"><\/div>/);
    expect(render(createElement(PageHeader, { title: "x" }))).not.toMatch(/band|backSpace|aria-hidden/);
  });

  it("セクションの見出しは階層を指定でき、id を渡す", () => {
    expect(render(createElement(SectionHeading, { id: "s" }, "所属"))).toMatch(/^<h2 id="s" class="[^"]+">所属<\/h2>$/);
    expect(render(createElement(SectionHeading, { level: 3 }, "回答"))).toMatch(/^<h3 class="[^"]+">回答<\/h3>$/);
  });
});

describe("v0.2 で追加した部品", () => {
  it("ページ送りは件数の範囲・今の位置・前後のリンクを出し、読み上げに移る先の範囲を添える", () => {
    const html = render(createElement(Pager, {
      label: "Q&A一覧のページ", page: 2, pageSize: 20, totalCount: 47, prevHref: "/questions?page=1", nextHref: "/questions?page=3", firstHref: "/questions", itemCount: 20,
    }));
    expect(html).toMatch(/^<nav [^>]*aria-label="Q&amp;A一覧のページ"/);
    expect(html).toContain("全47件中 21〜40件目");
    expect(html).toMatch(/<a [^>]*href="\/questions\?page=1"[^>]*rel="prev"|<a [^>]*rel="prev"[^>]*href="\/questions\?page=1"/);
    expect(html).toContain("前へ<span");
    expect(html).toContain("（1〜20件目）");
    expect(html).toContain("（41〜47件目）");
    expect(html).toMatch(/<span aria-hidden="true">2 \/ 3<\/span>/);
    expect(html).toContain("3ページ中2ページ目");
  });

  it("何ページ目か分からないとき（ページ送りを入れる前の URL）は、範囲の代わりに表示中の件数と「最初のページへ」「次へ」を出す", () => {
    // 全41件の旧3ページ目（41件目だけ）を開いた場合。結果が変わったとは扱わない。
    const html = render(createElement(Pager, {
      label: "p", page: null, pageSize: 20, totalCount: 41, prevHref: null, nextHref: null, firstHref: "/x", itemCount: 1,
    }));
    expect(html).toContain("全41件のうち、続きの1件");
    expect(html).toContain('href="/x"');
    expect(html).toContain("最初のページへ");
    expect(html).not.toContain("一覧が変わった");
    expect(html).not.toContain('rel="next"');
    expect(render(createElement(Pager, {
      label: "p", page: null, pageSize: 20, totalCount: 60, prevHref: null, nextHref: "/x?cursor=c", firstHref: "/x", itemCount: 20,
    }))).toContain('rel="next"');
    // 続きが空になったときだけ、結果が変わった案内を出す。
    expect(render(createElement(Pager, {
      label: "p", page: null, pageSize: 20, totalCount: 41, prevHref: null, nextHref: null, firstHref: "/x", itemCount: 0,
    }))).toContain("最初のページを表示");
  });

  it("ページ送りは端のページでその側のリンクを出さず、1ページに収まるときは何も出さない", () => {
    const first = render(createElement(Pager, {
      label: "p", page: 1, pageSize: 20, totalCount: 47, prevHref: null, nextHref: "/x?page=2", firstHref: "/x", itemCount: 20,
    }));
    expect(first).not.toContain('rel="prev"');
    expect(first).toContain('rel="next"');
    expect(render(createElement(Pager, {
      label: "p", page: 1, pageSize: 20, totalCount: 12, prevHref: null, nextHref: null, firstHref: "/x", itemCount: 12,
    }))).toBe("");
    // 1ページ目が空のとき（結果が0件）も出さない。
    expect(render(createElement(Pager, {
      label: "p", page: 1, pageSize: 20, totalCount: 0, prevHref: null, nextHref: null, firstHref: "/x", itemCount: 0,
    }))).toBe("");
  });

  it("2ページ目以降で前のページのリンク先がないときは、「前へ」の位置に「最初のページへ」を出す", () => {
    const html = render(createElement(Pager, {
      label: "p", page: 30, pageSize: 20, totalCount: 1000, prevHref: null, nextHref: "/x?cursor=n", firstHref: "/x", itemCount: 20,
    }));
    expect(html).toContain("最初のページへ<span");
    expect(html).toContain("（1〜20件目）");
    expect(html).toContain('href="/x"');
    expect(html).not.toContain("前へ");
    expect(html).toContain("50ページ中30ページ目");
  });

  it("ページ送りの途中で結果が変わり、取得した件数・次のページの有無が全体の件数と合わなくなったら、案内と「最初のページを表示」だけを出す", () => {
    const html = render(createElement(Pager, {
      label: "p", page: 3, pageSize: 20, totalCount: 30, prevHref: "/x?page=2", nextHref: null, firstHref: "/x", itemCount: 0,
    }));
    expect(html).toMatch(/^<nav [^>]*aria-label="p">/);
    expect(html).toContain("一覧が変わったため、このページに表示できるものはありません。最初のページから確認してください。");
    expect(html).toMatch(/<a [^>]*href="\/x"[^>]*>最初のページを表示<\/a>/);
    expect(html).not.toContain("件目");
    expect(html).not.toContain('rel="prev"');
    expect(html).not.toContain(" / ");
    // 全体が0件になった場合も同じ。案内の文言は画面ごとに変えられる。
    const empty = render(createElement(Pager, {
      label: "p", page: 2, pageSize: 20, totalCount: 0, prevHref: "/x", nextHref: null, firstHref: "/x", itemCount: 0, changedMessage: "通知が変わりました。",
    }));
    expect(empty).toContain("通知が変わりました。");
    expect(empty).toContain("最初のページを表示");
    // 件数は範囲内でも、カーソルの先が空（取得した件数が0件）なら同じ案内にする。
    const emptyCursor = render(createElement(Pager, {
      label: "p", page: 2, pageSize: 20, totalCount: 30, prevHref: "/x", nextHref: null, firstHref: "/x", itemCount: 0,
    }));
    expect(emptyCursor).toContain("最初のページを表示");
    expect(emptyCursor).not.toContain("件目");
    // 取得した件数が全体の件数より多くても、全体の件数を超える範囲は表示しない。
    expect(render(createElement(Pager, {
      label: "p", page: 3, pageSize: 20, totalCount: 30, prevHref: "/x?page=2", nextHref: null, firstHref: "/x", itemCount: 5,
    }))).toContain("最初のページを表示");
    // 43件の1ページ目から18件が削除され全25件になったが、元のカーソルの先に23件残り、2ページ目に20件と次のページが返った。
    const shrunk = render(createElement(Pager, {
      label: "p", page: 2, pageSize: 20, totalCount: 25, prevHref: "/x", nextHref: "/x?page=3", firstHref: "/x", itemCount: 20,
    }));
    expect(shrunk).toContain("一覧が変わったため、ページの位置を正しく表示できません。最初のページから確認してください。");
    expect(shrunk).toContain("最初のページを表示");
    expect(shrunk).not.toContain("件目");
    expect(shrunk).not.toContain('rel="next"');
    // 次のページがあるのに、今のページが満杯でない／全体の件数に届いている。
    for (const props of [{ totalCount: 30, itemCount: 5 }, { totalCount: 40, itemCount: 20 }]) {
      expect(render(createElement(Pager, {
        label: "p", page: 2, pageSize: 20, prevHref: "/x", nextHref: "/x?page=3", firstHref: "/x", ...props,
      }))).toContain("最初のページを表示");
    }
    // 先頭側に追加され全60件になったが、最後のページ（3ページ目）は7件で次のページがない。
    expect(render(createElement(Pager, {
      label: "p", page: 3, pageSize: 20, totalCount: 60, prevHref: "/x?page=2", nextHref: null, firstHref: "/x", itemCount: 7,
    }))).toContain("最初のページを表示");
    // 1ページ目でも、行の取得と件数の集計の間に結果が変わると合わなくなる。
    // 21件あって次のカーソルが返った後、集計までに1件削除され全20件になった。
    const firstShrunk = render(createElement(Pager, {
      label: "p", page: 1, pageSize: 20, totalCount: 20, prevHref: null, nextHref: "/x?page=2", firstHref: "/x", itemCount: 20,
    }));
    expect(firstShrunk).toContain("一覧が変わったため、ページの位置を正しく表示できません。最初のページから確認してください。");
    expect(firstShrunk).not.toContain("21〜20件目");
    expect(firstShrunk).not.toContain('rel="next"');
    // 20件で次のカーソルがない状態で取得した後、集計までに1件追加され全21件になった。
    expect(render(createElement(Pager, {
      label: "p", page: 1, pageSize: 20, totalCount: 21, prevHref: null, nextHref: null, firstHref: "/x", itemCount: 20,
    }))).toContain("最初のページを表示");
    // 1ページ目に残りがある通常の状態は、範囲と「次へ」を出す。
    const firstOk = render(createElement(Pager, {
      label: "p", page: 1, pageSize: 20, totalCount: 21, prevHref: null, nextHref: "/x?page=2", firstHref: "/x", itemCount: 20,
    }));
    expect(firstOk).toContain("全21件中 1〜20件目");
    expect(firstOk).toContain("（21〜21件目）");
    // 最後のページに残りがあれば、通常どおり範囲を出す。範囲は実際に取得した件数から示す。
    expect(render(createElement(Pager, {
      label: "p", page: 2, pageSize: 20, totalCount: 21, prevHref: "/x", nextHref: null, firstHref: "/x", itemCount: 1,
    }))).toContain("全21件中 21〜21件目");
    expect(render(createElement(Pager, {
      label: "p", page: 2, pageSize: 20, totalCount: 38, prevHref: "/x", nextHref: null, firstHref: "/x", itemCount: 18,
    }))).toContain("全38件中 21〜38件目");
  });

  it("頭文字のアイコンは最初の1文字を出し、読み上げず、同じ名前は同じ色にする", () => {
    expect(render(createElement(Avatar, { name: " 山田 花子" }))).toMatch(/^<span class="[^"]+" aria-hidden="true">山<\/span>$/);
    expect(avatarTone("山田 花子")).toBe(avatarTone("山田 花子"));
    expect(render(createElement(Avatar, { name: "" }))).toContain(">?<");
  });

  it("絞り込みの折りたたみは、サーバーでは開いた状態で見出しと現在の条件を出す", () => {
    const html = render(createElement(FilterDisclosure, { summary: "すべての状態", applied: false } as FilterDisclosureProps, "条件"));
    expect(html).toMatch(/^<details [^>]*open=""><summary [^>]*><span [^>]*>絞り込み<\/span><span [^>]*>すべての状態<\/span><\/summary>/);
  });

  it("その他の操作は名前のあるボタンで、閉じた状態ではメニューを隠す", () => {
    const html = render(createElement(
      MoreMenu, { label: "この質問のその他の操作" } as MoreMenuProps,
      createElement(MenuButton, { danger: true, dialog: true } as MenuButtonProps, "削除する"),
    ));
    expect(html).toMatch(/<button type="button" [^>]*aria-expanded="false" aria-controls="([^"]+)"/);
    expect(html).toContain("この質問のその他の操作");
    expect(html).toMatch(/<ul id="[^"]+" class="[^"]+" hidden="">/);
    expect(html).toMatch(/<button type="button" class="[^"]+" aria-haspopup="dialog">削除する<\/button>/);
  });

  it("画面に表示しない文字は span で出す", () => {
    expect(render(createElement(VisuallyHidden, null, "（未読3件）"))).toMatch(/^<span class="[^"]+">（未読3件）<\/span>$/);
  });
});
