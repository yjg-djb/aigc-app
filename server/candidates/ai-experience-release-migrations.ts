import { displayAccountErasureMigrations } from "./display-account-erasure-migrations.ts";
import { aiExperienceAdmissionMigration } from "../storage/postgres/ai-experience-admission-migration.ts";
export const aiExperienceReleaseMigrations = Object.freeze([...displayAccountErasureMigrations, aiExperienceAdmissionMigration]);
