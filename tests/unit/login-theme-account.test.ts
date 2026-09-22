import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
const script = readFileSync("ops/mobile-login-theme/ido-consumer/login/resources/js/ido-login.js", "utf8");
afterEach(() => { document.body.innerHTML = ""; });
it.each([
  [true, "19926587929", "19926587929", "+8619926587929"],
  [true, " +8619926587929 ", "19926587929", "+8619926587929"],
  [true, "0086 199 2658 7929", "19926587929", "+8619926587929"],
  [true, "199-2658-7929", "19926587929", "+8619926587929"],
  [true, "＋８６１９９２６５８７９２９", "19926587929", "+8619926587929"],
  [true, " store@example.com ", "store@example.com", "store@example.com"],
  [true, "19926587929@163.com", "19926587929@163.com", "19926587929@163.com"],
  [true, "+12025550123", "+12025550123", "+12025550123"],
  [true, "1992658792", "1992658792", "1992658792"],
  [false, "19926587929", "19926587929", "19926587929"],
])("keeps a friendly visible account and canonical request: %s %s", (enabled, value, display, submitted) => {
  document.body.innerHTML = `<form id="kc-form-login" data-ido-phone-login="${enabled}"><input name="username" aria-describedby="server-error"><input name="password" type="password"><input name="credentialId" value="session-binding"><p id="ido-account-help">Phone help</p></form>`;
  const form = document.querySelector("form")!;
  const account = form.querySelector<HTMLInputElement>('[name="username"]')!;
  const password = form.querySelector<HTMLInputElement>('[name="password"]')!;
  account.value = value; password.value = "unchanged-test-only";
  new Function(script)();
  expect(account.value).toBe(display);
  expect(account.getAttribute("aria-describedby")).toBe("server-error ido-account-help");
  // jsdom does not fire the browser's native formdata event on construction.
  const payload = new FormData(form);
  const event = new Event("formdata");
  Object.defineProperty(event, "formData", { value: payload });
  form.dispatchEvent(event);
  expect(payload.get("username")).toBe(submitted);
  expect(account.value).toBe(display);
  expect(payload.get("password")).toBe("unchanged-test-only");
  expect(payload.get("credentialId")).toBe("session-binding");
  // An edited value is read at submission time, not captured at page load.
  account.value = "user+tag@example.com";
  form.dispatchEvent(event);
  expect(payload.get("username")).toBe("user+tag@example.com");
});
