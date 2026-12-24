import type { TestCase, TestResult, TestStep } from "@playwright/test/reporter";
import { expect, it } from "vitest";
import RedactReporter from "../e2e/redact-reporter";

const password = `kaze-${"0a".repeat(10)}`;
const token = "Ab-_".repeat(10) + "xyz";

it("手順の名前とエラーから、パスワードと設定用リンクを伏せる", () => {
  const reporter = new RedactReporter();
  const step = {
    title: `Fill "${password}"`,
    subtitle: `getByText('${token}')`,
    error: {
      message: `Received: "http://127.0.0.1:3100/setup#${token}"`,
      // 期待値との違いの色付けが、値の途中に入る場合。
      stack: `Received: "/setup#\u001b[7m${token.slice(0, 20)}\u001b[27m${token.slice(20)}"`,
      cause: { value: password },
    },
  } as unknown as TestStep;
  const result = { errors: [{ message: `失敗 ${password}` }] } as TestResult;
  reporter.onStepBegin({} as TestCase, result, step);
  reporter.onStepEnd({} as TestCase, result, step);
  reporter.onTestEnd({} as TestCase, result);
  expect(step).toMatchObject({ title: 'Fill "（省略）"', subtitle: "getByText('（省略）')" });
  expect(step.error).toEqual({
    message: 'Received: "http://127.0.0.1:3100/setup#（省略）"', stack: 'Received: "/setup#（省略）"', cause: { value: "（省略）" },
  });
  expect(result.errors).toEqual([{ message: "失敗 （省略）" }]);
});

it("秘密の値がなければ、色付けも含めて変えない", () => {
  const title = "\u001b[31mExpect \"toHaveURL\"\u001b[39m /admin/users/00000000-0000-4000-8000-000000000000";
  const step = { title } as TestStep;
  new RedactReporter().onStepBegin({} as TestCase, {} as TestResult, step);
  expect(step.title).toBe(title);
});
