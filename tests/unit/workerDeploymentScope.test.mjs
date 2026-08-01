import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  resolveWorkerDeploymentScope,
} from "../../server/config.mjs";
import {
  createWorkerRuntimeIdentity,
} from "../../server/services/operations.mjs";

describe("AI Worker deployment scope", () => {
  it("derives stable scopes for development and deployed environments", () => {
    expect(resolveWorkerDeploymentScope({ NODE_ENV:"development" }))
      .toBe("development");
    expect(resolveWorkerDeploymentScope({
      APP_ENV:"preview",
      NODE_ENV:"production",
    })).toBe("preview");
    expect(resolveWorkerDeploymentScope({
      APP_ENV:"staging",
      NODE_ENV:"production",
    })).toBe("staging");
    expect(resolveWorkerDeploymentScope({ NODE_ENV:"production" }))
      .toBe("production");
  });

  it("prefers an explicit Worker scope and rejects unsafe values", () => {
    expect(resolveWorkerDeploymentScope({
      AI_WORKER_DEPLOYMENT_SCOPE:"preview-blue",
      APP_ENV:"preview",
      NODE_ENV:"production",
    })).toBe("preview-blue");
    expect(() => resolveWorkerDeploymentScope({
      AI_WORKER_DEPLOYMENT_SCOPE:"Preview Friends",
    })).toThrow("AI_WORKER_DEPLOYMENT_SCOPE/APP_ENV");
    expect(() => resolveWorkerDeploymentScope({
      AI_WORKER_DEPLOYMENT_SCOPE:"../preview",
    })).toThrow("AI_WORKER_DEPLOYMENT_SCOPE/APP_ENV");
  });

  it("carries the scope in Worker identity, health and queue boundaries", () => {
    expect(createWorkerRuntimeIdentity("test-worker", "development"))
      .toMatchObject({
        runtimeName:"test-worker",
        deploymentScope:"development",
      });

    const generationJobs = readFileSync(
      path.resolve(process.cwd(), "server/services/generation-jobs.mjs"),
      "utf8",
    );
    const operations = readFileSync(
      path.resolve(process.cwd(), "server/services/operations.mjs"),
      "utf8",
    );
    const catalogTasks = readFileSync(
      path.resolve(process.cwd(), "server/services/catalog-batch-tasks.mjs"),
      "utf8",
    );
    const alertDelivery = readFileSync(
      path.resolve(process.cwd(), "server/services/alert-delivery.mjs"),
      "utf8",
    );
    const worker = readFileSync(
      path.resolve(process.cwd(), "server/worker.mjs"),
      "utf8",
    );
    expect(generationJobs).toContain(
      "deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}",
    );
    expect(operations).toContain(
      'supabaseRpc("get_ai_operations_snapshot_for_scope"',
    );
    expect(operations).toContain(
      "p_deployment_scope: AI_WORKER_DEPLOYMENT_SCOPE",
    );
    expect(catalogTasks).toContain(
      "p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE",
    );
    expect(catalogTasks).toContain(
      "deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE",
    );
    expect(alertDelivery).toContain(
      "p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE",
    );
    expect(worker).toContain("evaluateSloAlertTransitionsForDelivery");
    expect(worker).toContain("processNextAlertDelivery");
  });
});
