import { designerOrderIntentsMigrations } from "./designer-order-intents-migrations.ts";
import { displayAccountErasureMigrations } from "./display-account-erasure-migrations.ts";
import { aiExperienceReleaseMigrations } from "./ai-experience-release-migrations.ts";
export const AI_EXPERIENCE_RELEASE_SCHEMA = "0149_ai_experience_admission" as const;
export const DESIGNER_ORDER_SCHEMA = "0138_designer_order_intents" as const;
export const DISPLAY_RELEASE_SCHEMA = "0148_display_payload_erasure_candidate" as const;
export type DesignerOrderSchema = typeof DESIGNER_ORDER_SCHEMA | typeof DISPLAY_RELEASE_SCHEMA | typeof AI_EXPERIENCE_RELEASE_SCHEMA;
/** Exact release ledger selection; no prefix matching or automatic migration acceptance. */
export function designerOrderLedger(schema: DesignerOrderSchema) {
  if (schema === AI_EXPERIENCE_RELEASE_SCHEMA) return aiExperienceReleaseMigrations;
  if (schema === DESIGNER_ORDER_SCHEMA) return designerOrderIntentsMigrations;
  if (schema === DISPLAY_RELEASE_SCHEMA) return displayAccountErasureMigrations;
  throw Error("DESIGNER_ORDER_SCHEMA_UNSUPPORTED");
}
