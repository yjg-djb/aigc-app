import type { AgentTask } from "../agentClient/types.ts";

export interface DesignerTemplate {
  readonly id: string;
  readonly title: string;
  readonly productType: string;
  /** Only supplied by a real commerce product, never inferred from a template label. */
  readonly productId?: string;
}
export type DesignerAttributes = Readonly<Record<string, string>>;
export interface DesignerDesign {
  readonly mode: "live";
  readonly status: "needs_clarification" | "ready_to_generate";
  readonly reply: string;
  readonly nextQuestion: string;
  readonly missingFields: readonly string[];
  readonly brief: Readonly<{
    theme: string; style: string; colors: readonly string[]; personalization: readonly string[];
    useCase: string; constraints: readonly string[]; designElements: readonly string[];
  }>;
  readonly concepts: readonly Readonly<{
    id: string; title: string; summary: string; keywords: readonly string[];
    palette: readonly string[]; designMoves: readonly string[]; generationPrompt: string;
  }>[];
  readonly generationPrompt: string;
  readonly responseId?: string;
}
export interface DesignerMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly createdAt: string;
}
export interface DesignerSession {
  readonly id: string;
  readonly projectId: string;
  readonly template: Omit<DesignerTemplate, "productId"> & {
    readonly productId: string | null; readonly storeId: string | null; readonly storeName: string | null;
  };
  readonly attributes: DesignerAttributes;
  readonly version: number;
  readonly status: "idle" | "queued" | "running" | "failed" | "outcome_unknown";
  readonly messages: readonly DesignerMessage[];
  readonly design: DesignerDesign | null;
  readonly failureCode: string | null;
  readonly latestGeneration: { readonly id: string; readonly sessionVersion: number } | null;
  readonly generationContinuationEnabled?: boolean;
  readonly generationIntent?: {
    readonly id: string;
    readonly state: "pending" | "admitted" | "rejected" | "needs_clarification";
    readonly failureCode: string | null;
    readonly retryAt?: string | null;
    readonly taskId: string | null;
  } | null;
  readonly updatedAt: string;
}
export interface DesignerTurnInput {
  readonly referenceMaterialIds?: readonly string[];
  readonly idempotencyKey: string; readonly expectedVersion: number;
  readonly message: string; readonly attributes: DesignerAttributes;
  readonly generation?: { readonly expectedPriceVersion: string };
}
export interface DesignerGenerateInput {
  readonly idempotencyKey: string; readonly expectedVersion: number;
  readonly expectedPriceVersion: string; readonly conceptId?: string;
}
export interface DesignerClient {
  latest(template: DesignerTemplate): Promise<DesignerSession | null>;
  get(id: string, template: DesignerTemplate): Promise<DesignerSession>;
  create(template: DesignerTemplate, attributes: DesignerAttributes, idempotencyKey: string): Promise<DesignerSession>;
  turn(session: DesignerSession, input: DesignerTurnInput): Promise<DesignerSession>;
  generate(session: DesignerSession, input: DesignerGenerateInput): Promise<AgentTask>;
  generation(session: DesignerSession, id: string): Promise<AgentTask>;
}
