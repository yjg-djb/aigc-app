export type RuntimeMode = "development" | "demo" | "staging" | "production";
export type RuntimeReadinessScope = "public-read" | "protected-core" | "ai";

export type RuntimeHealthSnapshot = {
  readonly ok: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly configured: {
    readonly postgres: boolean;
    readonly identity: boolean;
    readonly image: boolean;
  };
  readonly apiContractVersion: string;
  readonly releaseSha: string | null;
  readonly expectedSchemaVersion: string | null;
};

export type RuntimeDependencySnapshot = {
  readonly ok: boolean;
  readonly status: string;
  readonly inFlightRequests: number;
  readonly releaseSha: string | null;
  readonly expectedSchemaVersion: string | null;
  readonly databaseSchemaVersion: string | null;
  readonly schemaCompatible: boolean | null;
  readonly workerReleaseCompatible: boolean | null;
};

export type RuntimeReadinessBlockerCode =
  | "RUNTIME_MODE_NOT_DEPLOYABLE"
  | "API_CONTRACT_MISMATCH"
  | "RUNTIME_NOT_READY"
  | "POSTGRES_NOT_CONFIGURED"
  | "IDENTITY_NOT_CONFIGURED"
  | "IMAGE_PROVIDER_NOT_CONFIGURED"
  | "RELEASE_SHA_MISSING"
  | "SCHEMA_NOT_VERIFIED"
  | "AI_WORKER_NOT_VERIFIED";

export type RuntimeReadinessBlocker = {
  readonly code: RuntimeReadinessBlockerCode;
  readonly message: string;
};

export type RuntimeReadinessAssessment =
  | { readonly status: "ready"; readonly scope: RuntimeReadinessScope }
  | {
      readonly status: "blocked";
      readonly scope: RuntimeReadinessScope;
      readonly blockers: readonly RuntimeReadinessBlocker[];
    };

export type RuntimeReadinessSnapshots = {
  readonly health: RuntimeHealthSnapshot;
  readonly readiness: RuntimeDependencySnapshot;
  readonly evidence: {
    readonly health: RuntimeProbeEvidence;
    readonly readiness: RuntimeProbeEvidence;
  };
};

export type RuntimeProbeEvidence = {
  readonly requestId: string;
  readonly traceId: string | null;
};
