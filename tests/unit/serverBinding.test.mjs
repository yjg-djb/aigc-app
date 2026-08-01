import { describe, expect, it } from "vitest";

import {
  resolveApiHost,
  resolveApiPort,
} from "../../server/config.mjs";

describe("server deployment binding", () => {
  it("keeps development private but exposes the production container port", () => {
    expect(resolveApiHost({ NODE_ENV: "development" })).toBe("127.0.0.1");
    expect(resolveApiHost({ NODE_ENV: "production" })).toBe("0.0.0.0");
    expect(resolveApiHost({
      API_HOST: "10.0.0.8",
      NODE_ENV: "production",
    })).toBe("10.0.0.8");
  });

  it("supports managed-platform PORT while preserving API_PORT precedence", () => {
    expect(resolveApiPort({ PORT: "10000" })).toBe(10000);
    expect(resolveApiPort({ API_PORT: "8787", PORT: "10000" })).toBe(8787);
    expect(resolveApiPort({})).toBe(8787);
  });

  it("rejects invalid deployment ports before the server starts", () => {
    expect(() => resolveApiPort({ PORT: "0" })).toThrow(/1–65535/);
    expect(() => resolveApiPort({ API_PORT: "not-a-port" })).toThrow(/1–65535/);
  });
});
