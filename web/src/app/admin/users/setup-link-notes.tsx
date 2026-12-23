import manageStyles from "../manage.module.css";

/** 設定用リンクの渡し方の案内（docs/DESIGN.md §9.23）。発行の結果と、利用者詳細の発行し直しで使う。 */
export function SetupLinkNotes() {
  return (
    <ul className={manageStyles.notes}>
      <li>本人だけに届く方法で、1人ずつ送ってください。ほかの人が先に開くと、パスワードを決められてしまいます。</li>
      <li>本人はリンクを開いて、自分でパスワードを決めます。</li>
      <li>リンクは1回だけ使えます。期限が切れたときは、利用者詳細から発行し直せます。</li>
    </ul>
  );
}
