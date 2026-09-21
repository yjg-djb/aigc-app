import { createMaintenanceChannel } from './maintenance-channel.ts';
import { openMaintenanceDatabase } from './maintenance-input.ts';
import { designerMigrationPlanSha, runDesignerMaintenanceMigration } from './maintenance-migration.ts';

// Public plan and target only. The source-verified supervisor supplies credentials on stdin.
let database;
try {
  if (process.argv.length !== 4) throw Error();
  const plan = JSON.parse(process.argv[2]!), target = JSON.parse(process.argv[3]!);
  database = await openMaintenanceDatabase(process.stdin, plan, target);
  const host = createMaintenanceChannel(process.stdin, process.stdout, designerMigrationPlanSha(plan));
  await runDesignerMaintenanceMigration(database, plan, host);
} catch {
  console.error('DESIGNER_MAINTENANCE_ENTRY_FAILED'); process.exitCode = 1;
} finally {
  if (database) try { await database.close(); } catch { console.error('DESIGNER_MAINTENANCE_ENTRY_FAILED'); process.exitCode = 1; }
  process.stdin.destroy();
}
