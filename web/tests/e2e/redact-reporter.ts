import type { Reporter, TestCase, TestError, TestResult, TestStep } from "@playwright/test/reporter";
import { redact } from "./redact";

function redactError(error: TestError | undefined) {
  if (!error) return;
  if (error.message) error.message = redact(error.message);
  if (error.stack) error.stack = redact(error.stack);
  if (error.value) error.value = redact(error.value);
  if (error.snippet) error.snippet = redact(error.snippet);
  redactError(error.cause);
}

/** 手順の名前と、開いたURLや検索条件が入る補足（`subtitle`）を伏せる。 */
function redactName(step: TestStep) {
  step.title = redact(step.title);
  if (step.subtitle) step.subtitle = redact(step.subtitle);
}

/**
 * 手順の名前とエラーから、パスワードと設定用リンクを伏せる。ほかのレポーターは同じ手順と結果を後から読むため、
 * playwright.config.ts の `reporter` の先頭に置く。`--reporter` を指定した実行では使われない。
 */
export default class RedactReporter implements Reporter {
  printsToStdio() {
    return false;
  }

  onStepBegin(_test: TestCase, _result: TestResult, step: TestStep) {
    redactName(step);
  }

  onStepEnd(_test: TestCase, _result: TestResult, step: TestStep) {
    redactName(step);
    redactError(step.error);
  }

  onTestEnd(_test: TestCase, result: TestResult) {
    redactError(result.error);
    result.errors.forEach(redactError);
  }
}
