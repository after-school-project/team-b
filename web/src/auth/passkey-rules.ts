/**
 * パスキーの条件のうち、画面とサーバーの両方で使うもの（API設計書 §20）。
 * 画面から読み込むため、DBやサーバー専用の処理を含めない。
 */

/** 1人が登録できる件数。 */
export const maxPasskeys = 10;

/** 端末を見分けるための名前の文字数（コードポイントで数える）。 */
export const passkeyNameMaxLength = 50;

/**
 * パスキーの登録と、現在のパスワードなしでの変更を受け付ける、ログインからの時間（秒）。
 * 席を離れた間の操作で、ログインの手段を増やされたり変えられたりしないための制限。
 */
export const recentLoginSeconds = 10 * 60;

/** ログインから10分の期限。過ぎていれば null。 */
export function recentLoginExpiry(loggedInAt: Date, now: Date): Date | null {
  const expiresAt = new Date(loggedInAt.getTime() + recentLoginSeconds * 1000);
  return expiresAt > now ? expiresAt : null;
}

/** API-COM-04 の応答（PasskeySettings）。 */
export type PasskeySettings = {
  passkeys: { id: string; name: string; createdAt: string }[];
  /** ログインから10分以内で、10件に達していない。 */
  canRegister: boolean;
  /** パスワードの変更に、現在のパスワードが必要か。 */
  currentPasswordRequired: boolean;
  /** ログインから10分の期限。過ぎていれば null。 */
  recentLoginExpiresAt: string | null;
};
