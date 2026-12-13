"use client";

import Link from "next/link";
import {
  createContext, useContext, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode,
} from "react";
import { MoreIcon } from "@/components/icons/Icons";
import { VisuallyHidden } from "./VisuallyHidden";
import { cx } from "./cx";
import styles from "./MoreMenu.module.css";

const MenuContext = createContext<{ close: () => void; focusButton: () => void } | null>(null);

export type MoreMenuProps = {
  /** 「…」のボタンの名前（例：「この質問のその他の操作」）。 */
  label: string;
  className?: string;
  /** MenuButton・MenuLink を並べる。 */
  children: ReactNode;
};

/**
 * 「その他の操作」（…）のメニュー（docs/DESIGN.md §8.9）。編集・削除・通報など、頻度の低い操作をまとめる。
 * Escape と外側のクリック・フォーカスの移動で閉じ、Escape のときは「…」へフォーカスを戻す。
 * メニューの項目は閉じると消えるため、項目を選んだら、処理の前に「…」へフォーカスを移す（画面内で完結する操作の後も
 * フォーカスを失わない）。ダイアログを開く項目は、その後にダイアログへフォーカスが移る。ダイアログを閉じたときは
 * 「…」へフォーカスを戻す（<dialog> の showModal は閉じると元の要素へ戻す。そうでない場合は onSelect に渡す関数を呼ぶ）。
 */
export function MoreMenu({ label, className, children }: MoreMenuProps) {
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || !open) return;
    event.stopPropagation();
    setOpen(false);
    buttonRef.current?.focus();
  };

  return (
    <div
      className={cx(styles.more, className)}
      ref={rootRef}
      onKeyDown={handleKeyDown}
      onBlur={(event) => {
        // 別のタブ・ウィンドウへ移ったとき（ページ自体がフォーカスを失ったとき）は閉じない。戻ったときに同じ項目から続けられる。
        if (!document.hasFocus()) return;
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={styles.moreButton}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreIcon size={20} />
        <VisuallyHidden>{label}</VisuallyHidden>
      </button>
      <MenuContext.Provider value={{ close: () => setOpen(false), focusButton: () => buttonRef.current?.focus() }}>
        <ul id={menuId} className={styles.moreList} hidden={!open}>
          {children}
        </ul>
      </MenuContext.Provider>
    </div>
  );
}

export type MenuButtonProps = {
  /** 削除など、危険な操作。赤字にする。 */
  danger?: boolean;
  /** 選ぶとダイアログを開く項目。 */
  dialog?: boolean;
  /** 選んだときの処理。引数は、ダイアログを閉じたときに「…」へフォーカスを戻す関数。 */
  onSelect?: (returnFocus: () => void) => void;
  children: ReactNode;
};

/** メニューの中のボタンの項目。 */
export function MenuButton({ danger = false, dialog = false, onSelect, children }: MenuButtonProps) {
  const menu = useContext(MenuContext);
  return (
    <li>
      <button
        type="button"
        className={cx(styles.moreItem, danger && styles.moreItemDanger)}
        aria-haspopup={dialog ? "dialog" : undefined}
        onClick={() => {
          menu?.focusButton();
          menu?.close();
          onSelect?.(menu?.focusButton ?? (() => undefined));
        }}
      >
        {children}
      </button>
    </li>
  );
}

/**
 * メニューの中のリンクの項目（編集の画面へなど）。
 * 修飾キー付きのクリック（Ctrl・⌘・Shift・Alt。別のタブ・ウィンドウで開く）では、元のページに残るため
 * メニューを開いたままにし、フォーカスもリンクに残す。同じタブで開くときは、閉じる前に「…」へフォーカスを移す。
 */
export function MenuLink({ href, children }: { href: string; children: ReactNode }) {
  const menu = useContext(MenuContext);
  return (
    <li>
      <Link
        className={styles.moreItem}
        href={href}
        onClick={(event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
          menu?.focusButton();
          menu?.close();
        }}
      >
        {children}
      </Link>
    </li>
  );
}
