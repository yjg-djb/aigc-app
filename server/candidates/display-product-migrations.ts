import type { QueryExecutor } from "../core/database.ts";
import { readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";
import { designerOrderIntentsMigrations } from "./designer-order-intents-migrations.ts";
import { wearableSlotsCandidate } from "../storage/postgres/wearable-slots-candidate.ts";
import { wearableItemsCandidate } from "../storage/postgres/wearable-items-candidate.ts";
import { wearableSourceGrantsCandidate } from "../storage/postgres/wearable-source-grants-candidate.ts";
import { wearableSubmissionCandidate } from "../storage/postgres/wearable-submission-candidate.ts";
import { vehicleProductAdmissionCandidate } from "../storage/postgres/vehicle-product-admission-candidate.ts";
import { vehicleProductSubmissionCandidate } from "../storage/postgres/vehicle-product-submission-candidate.ts";
import { vehicleProductGrantsCandidate } from "../storage/postgres/vehicle-product-grants-candidate.ts";

/** A release candidate ledger only. It never installs or authorizes a live migration. */
export const displayProductMigrations = Object.freeze([...designerOrderIntentsMigrations, wearableSlotsCandidate, wearableItemsCandidate,
  wearableSourceGrantsCandidate, wearableSubmissionCandidate, vehicleProductAdmissionCandidate, vehicleProductSubmissionCandidate, vehicleProductGrantsCandidate]);
export const DISPLAY_PRODUCT_SCHEMA = vehicleProductGrantsCandidate.id;
export const readDisplayProductSchema = (database: QueryExecutor) => readPostgresSchemaGate(database, displayProductMigrations, DISPLAY_PRODUCT_SCHEMA);
