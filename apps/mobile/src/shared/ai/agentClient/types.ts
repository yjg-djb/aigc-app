import type { TryOnInput } from "./tryOn.ts";
/** Framework-independent App contract. No provider credentials, fetch, or global store. */
export type AgentKind = "creative" | "display";
export type OutputKind = "model_display" | "scene" | "poster";
export type TaskState = "queued" | "processing" | "delivering" | "needs_review" | "completed" | "unavailable" | "cancelled" | "failed";
export type UndeliveredPolicy = "hold_for_review_v1" | "release_undelivered_v1";
export interface AgentTerms {
  readonly priceVersion: string;
  readonly credits: number;
  readonly dispatchTtlSeconds: number;
  readonly undeliveredPolicy: UndeliveredPolicy;
}
export interface TaskReference {
  readonly version: 1;
  readonly accountId: string;
  readonly projectId: string;
  readonly agent: AgentKind;
  readonly id: string;
}
export interface DesignVersion {
  readonly taskId: string;
  readonly taskVersion: number;
  readonly identitySha256: string;
}
export interface AgentAsset {
  readonly id: string;
  readonly kind: "design" | OutputKind;
  readonly contentPath: string;
  readonly expiresAt: string;
}
export interface AgentTask {
  readonly id: string;
  readonly agent: AgentKind;
  readonly projectId: string;
  readonly state: TaskState;
  readonly dispatchExpiresAt: string | null;
  readonly canCancel: boolean;
  readonly reason: string | null;
  readonly submissionState: string | null;
  readonly taskVersion: number | null;
  readonly updatedAt: string;
  readonly billing: Pick<AgentTerms, "credits" | "priceVersion" | "undeliveredPolicy"> & { readonly funding?: { readonly source: "daily" | "purchase" | "credits"; readonly reservedCredits: number; readonly chargedCredits: number }; readonly failurePolicy?: "delivered"; readonly state: "reserved" | "charged" | "released" };
  readonly assets: readonly AgentAsset[];
  readonly design: DesignVersion | null;
  readonly tryOn?: Pick<TryOnInput, "modelId" | "items" | "scene">;
}
export interface DisplaySource {
  readonly id: string; readonly projectId: string; readonly workId: string;
  readonly design: DesignVersion; readonly modelId: string | null; readonly scene: string;
  readonly vehicle?: DisplayVehicleSelection;
}
export interface DisplayVehicleSelection { readonly id:string; readonly sha256:string; readonly revision:string }
export interface AgentHistoryQuery { readonly projectId?: string; readonly after?: string; readonly creative?: "confirmed" }
export interface AgentHistoryPage { readonly items: readonly AgentTask[]; readonly nextAfter: string | null }
export interface CreativeInput {
  readonly projectId: string;
  readonly requestText: string;
  readonly productType?: string;
  readonly constraints?: readonly string[];
}
export interface ConfirmedDesign {
  readonly source: TaskReference;
  readonly design: DesignVersion;
  readonly confirmationId: string;
  readonly replayed: boolean;
}
export interface DisplayInput {
  readonly projectId: string;
  readonly modelId: string | null;
  readonly vehicle?: DisplayVehicleSelection;
  readonly selection: {
    readonly confirmationId: string;
    readonly sourceTaskId: string;
    readonly sourceTaskVersion: number;
    readonly identityFingerprintSha256: string;
    readonly outputs: readonly OutputKind[];
    readonly scene: string;
    readonly headline?: string;
  };
}
/** Persist before submitting through the existing account-scoped draft repository. */
export type CreateCommand = Readonly<{
  version: 1;
  accountId: string;
  terms: AgentTerms;
} & ({ agent: "creative"; body: { readonly idempotencyKey: string; readonly expectedPriceVersion: string; readonly input: CreativeInput } }
  | { agent: "display"; body: { readonly idempotencyKey: string; readonly expectedPriceVersion: string; readonly input: DisplayInput | TryOnInput } })>;
export interface ConfirmCommand {
  readonly version: 1;
  readonly source: TaskReference;
  readonly body: DesignVersion & { readonly idempotencyKey: string };
}
export interface SystemModel {
  readonly id: string;
  readonly title: string;
  readonly contentPath: string;
}
/** Short-lived display value. Keep in the current view only; never persist or share. */
export interface AgentImagePreview {
  readonly dataUri: string;
  readonly expiresAt: string;
}
export interface AgentDraft {
  readonly command: CreateCommand;
  readonly createdAt: string;
  readonly expiresAt: string;
}
export interface AgentDraftPage { readonly items: readonly AgentDraft[]; readonly nextAfter: string | null }
/** Structurally accepted by the existing MobileApiClient. Auth remains its responsibility. */
export interface AgentAppTransport {
  requestWithMetadata<T>(path: string, options: {
    readonly method: "GET" | "POST" | "DELETE";
    readonly auth: "required";
    readonly replayPolicy: "never" | "safe-read";
    readonly headers?: Readonly<Record<string, string>>;
    readonly responseType?: "private-image";
    readonly signal?: AbortSignal;
    readonly body?: unknown;
    readonly photoUpload?: { readonly bytes: Uint8Array; readonly contentType: "image/jpeg" | "image/png" | "image/webp" };
    readonly idempotencyKey?: string;
    readonly assertSessionBinding: () => void;
  }): Promise<{ readonly data: T; readonly status: number }>;
}
