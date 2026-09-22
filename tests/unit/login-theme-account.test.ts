import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
const script = readFileSync("ops/mobile-login-theme/ido-consumer/login/resources/js/ido-login.js", "utf8");
afterEach(() => { document.body.innerHTML = ""; });
it.each([
  [true, "19926587929", "+8619926587929"],
  [true, " +8619926587929 ", "+8619926587929"],
  [true, "store@example.com", "store@example.com"],
  [false, "19926587929", "19926587929"],
  [false, " 19926587929@163.com ", "19926587929@163.com"],
])("normalizes only mainland store identifiers: %s %s", (store, value, expected) => {
  document.body.innerHTML = `<form id="kc-form-login" data-ido-phone-login="${store}"><input name="username"><input name="password" type="password"><input name="credentialId" value="session-binding"></form>`;
  const form = document.querySelector("form")!;
  const account = form.querySelector<HTMLInputElement>('[name="username"]')!;
  const password = form.querySelector<HTMLInputElement>('[name="password"]')!;
  account.value = value; password.value = "unchanged-test-only";
  new Function(script)();
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(account.value).toBe(expected); expect(password.value).toBe("unchanged-test-only");
  expect(form.querySelector<HTMLInputElement>('[name="credentialId"]')!.value).toBe("session-binding");
});
