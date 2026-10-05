import { createPurchaseMaintenanceChannel } from './purchase-channel.ts';
import { openPurchaseMaintenanceDatabase } from './purchase-input.ts';
import { purchaseMaintenancePlanSha, runPurchaseMaintenance } from './purchase-maintenance.ts';

// Public plan and target only. The source-verified supervisor supplies credentials on stdin.
let database;
try {
  if (process.argv.length !== 4) throw Error();
  const plan = JSON.parse(process.argv[2]!), target = JSON.parse(process.argv[3]!);
  database = await openPurchaseMaintenanceDatabase(process.stdin, plan, target);
  const host = createPurchaseMaintenanceChannel(process.stdin, process.stdout, purchaseMaintenancePlanSha(plan));
  await runPurchaseMaintenance(database, plan, host);
} catch {
  console.error('PURCHASE_MAINTENANCE_ENTRY_FAILED'); process.exitCode = 1;
} finally {
  if (database) try { await database.close(); } catch { console.error('PURCHASE_MAINTENANCE_ENTRY_FAILED'); process.exitCode = 1; }
  process.stdin.destroy();
}
