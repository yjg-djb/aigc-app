import { expect, it } from "vitest";
import { phoneLoginHint } from "../../clients/phone-registration/login-hint.ts";
it.each([["13800138000", "+8613800138000"], [" +8613800138000 ", "+8613800138000"], ["legacy-user", "legacy-user"], ["", undefined]])("normalizes only mainland phone hints: %s", (input, expected) => {
  expect(phoneLoginHint(input)).toBe(expected);
});
it("rejects malformed hints without interpreting them as authorization", () => {
  expect(() => phoneLoginHint("id\npassword")).toThrow();
  expect(() => phoneLoginHint("a".repeat(129))).toThrow();
});
