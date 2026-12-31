import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("public payment preflight repository admission", () => {
  it("ignores user-declared native approval and reads actual registry/main adapter", () => {
    const command = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import { inspectRepositoryPublicPlan, syntheticPublicPlan } from './scripts/inspect-physical-commerce-public.mjs';
      const plan = syntheticPublicPlan('consistent');
      Object.defineProperty(plan, 'native', { get() { throw new Error('caller admission must not be read'); } });
      console.log(JSON.stringify(inspectRepositoryPublicPlan(plan)));
    `], { encoding: "utf8", windowsHide: true, timeout: 10000 });
    expect(command.status).toBe(0); expect(command.stderr).toBe("");
    const result = JSON.parse(command.stdout);
    expect(result.publicConfigurationConsistent).toBe(true);
    expect(result.admissionSource.providers.wechatpay).toMatchObject({ registryStatus: "spike-required", adapterStatus: "unavailable", adapterReason: "registry-not-approved" });
    // The checked-in SDK approval is independent of availability in this offline runtime.
    expect(result.admissionSource.providers.alipay).toMatchObject({ capability: "alipay-app-sdk", registryStatus: "approved", adapterStatus: "unavailable" });
    expect(result.status).toBe("blocked"); expect(result.paymentEnabled).toBe(false); expect(result.paymentAccepted).toBe(false);
  });
  it.each(["consistent", "missing", "conflict"])("executes the fixed synthetic %s scenario without credentials or channel requests", scenario => {
    const result = spawnSync(process.execPath, ["scripts/inspect-physical-commerce-public.mjs", "--synthetic", scenario], {
      encoding: "utf8", windowsHide: true, timeout: 10000,
    });
    expect(result.status).toBe(2); expect(result.stderr).toBe("");
    const report = JSON.parse(result.stdout);
    expect(report).toMatchObject({ scenario, synthetic: true, status: "blocked", paymentEnabled: false, paymentAccepted: false });
    expect(report.publicConfigurationConsistent).toBe(scenario === "consistent");
    if (scenario === "missing") expect(report.issues).toContainEqual({ field: "server.wechatpay.merchantCertificateSerial", code: "MISSING" });
    if (scenario === "conflict") expect(report.issues).toContainEqual({ field: "server.channelEnvironment", code: "CHANNEL_ENVIRONMENT_UNSUPPORTED" });
  });
});
