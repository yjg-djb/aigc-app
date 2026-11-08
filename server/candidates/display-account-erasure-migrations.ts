import { displayProductMigrations } from "./display-product-migrations.ts";
import { displaySourceErasureCandidate } from "../storage/postgres/display-source-erasure-candidate.ts";
import { displayPayloadErasureCandidate } from "../storage/postgres/display-payload-erasure-candidate.ts";

/** Install the display schema and its deletion support in ONE migration transaction, with
 * writers stopped. Grants to the actual executor role are a separate verified deployment step. */
export const displayAccountErasureMigrations = Object.freeze([
  ...displayProductMigrations, displaySourceErasureCandidate, displayPayloadErasureCandidate,
]);
export const DISPLAY_ACCOUNT_ERASURE_SCHEMA = displayPayloadErasureCandidate.id;
