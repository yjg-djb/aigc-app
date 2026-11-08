import type { Database } from "../../server/core/database.ts";
type Fingerprint = {
  tables: { name: string; rows: number; sha256: string }[];
  sequences: { name: string; last_value: string; is_called: boolean }[];
  sha256: string;
};
export function parseDesignerSchemaFrame(raw: Buffer): string;
export function designerDatabaseSnapshot(database: Database, expectedDatabaseName: string): Promise<{
  format: "ido-designer-database-fingerprint-v1";
  executionId: string;
  full: Fingerprint;
  baseline: Fingerprint;
}>;
