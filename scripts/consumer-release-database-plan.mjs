/** Fixed operations for the consumer release. The original host owns connections and service stop/start. */
const loginKeys = [
  "web_role", "worker_role", "identity_role", "payment_role",
  "management_role", "ai_worker_role", "crowdfunding_role", "python_role", "commerce_role",
];

const accessInstall = [
  "install-web-consumer-identity", "install-web-member-messages", "install-web-read-paths",
  "install-web-consumer-actions", "install-web-consumer-checkout", "install-web-consumer-receipts", "install-web-drafts-reviews",
  "install-web-deletion-admission", "install-web-viewing-history", "install-web-crowdfunding",
  "install-alipay-runtime", "install-finance-materialization", "install-management-book-reads",
  "install-agent-scheduler", "install-agent-web-media", "install-agent-web-drafts", "install-agent-job-operations",
  "install-agent-asset-cleanup", "install-agent-execution", "install-personal-vehicle-preview", "install-personal-photo-upload", "install-agent-publication",
  "install-designer-worker", "install-designer-funding", "install-specialist-display-admission", "install-specialist-source-grants", "install-personal-photo-intake", "install-designer-admission",
  "install-designer-continuation-input", "install-python-agent", "install-crowdfunding-settler",
];
const designerInstall = [
  "install-designer-consumer-sessions", "install-designer-consumer-generation",
  "install-designer-consumer-dialogue", "install-designer-consumer-results", "install-designer-consumer-task-read",
];
const accessRollback = [
  "uninstall-crowdfunding-settler", "rollback-python-agent", "rollback-designer-continuation-input",
  "rollback-designer-admission", "rollback-personal-photo-intake", "rollback-specialist-source-grants", "rollback-specialist-display-admission", "rollback-designer-funding", "rollback-designer-worker",
  "rollback-agent-publication", "rollback-personal-photo-upload", "rollback-personal-vehicle-preview", "rollback-agent-execution", "rollback-agent-asset-cleanup", "rollback-agent-job-operations",
  "rollback-agent-web-drafts", "rollback-agent-web-media", "rollback-agent-scheduler", "rollback-management-book-reads", "rollback-finance-materialization",
  "rollback-alipay-runtime", "uninstall-web-crowdfunding", "uninstall-web-viewing-history",
  "uninstall-web-deletion-admission", "rollback-web-consumer-receipts", "uninstall-web-member-messages",
];
const sql = (name, login = "admin") => ({ type: "sql", file: name + ".sql", login });
const cli = (name, args, login = "admin") => ({ type: "cli", file: name + ".mjs", args, login });

export function consumerDatabasePlan(mode, database, roles) {
  const names = loginKeys.map(key => roles[key]);
  if (!/^[a-zA-Z0-9_]{1,63}$/u.test(database) || names.some(name => typeof name !== "string" ||
    !/^[a-z_][a-z0-9_]{0,62}$/u.test(name) || /^(admin|public|postgres|pg_.*)$/u.test(name))
    || new Set(names).size !== names.length) throw Error("INVALID_RELEASE_DATABASE_BINDING");
  const target = ["--database", database];
  const web = roles.web_role;
  const grant = [...target, "--grant-role", web];
  const catalog = [...target, "--web-role", web];
  const deletion = [...catalog, "--worker-role", roles.worker_role, "--identity-role", roles.identity_role];
  const maintenance = [...catalog,"--maintenance-role",roles.commerce_role,"--receipt-days",String(roles.receipt_days??7),
    "--stale-hours",String(roles.stale_hours??72)];
  const metadata = action => [web, roles.ai_worker_role].map(role => ({
    ...sql(action + "-agent-readiness-metadata"), vars: { runtime_role: role },
  }));
  if (mode === "verify") return names.map(name => sql("verify-combined-roles", name));
  if (mode === "install") return [
    cli("content-mutation-receipt-schema", ["install", ...grant]),
    cli("content-mutation-receipt-schema", ["verify", ...target], web),
    cli("content-recommendation-schema", ["install", ...grant]),
    cli("content-recommendation-schema", ["verify", ...target], web),
    cli("order-reviews-schema", grant), cli("saved-creations-reader-schema", grant),
    cli("content-viewer-blocks-schema", grant),
    cli("account-deletion-runtime-schema", ["install", ...deletion]),
    ...metadata("install"), ...accessInstall.map(name => sql(name)), cli("public-catalog-runtime-schema", ["install", ...catalog]),
    ...designerInstall.map(name => sql(name)),cli("order-maintenance-schema",["install",...maintenance]),
  ];
  if (mode === "rollback") return [
    sql("fence-release-logins"),cli("order-maintenance-schema",["rollback",...maintenance]),
    ...designerInstall.toReversed().map(name => sql(name.replace("install-", "rollback-"))),
    cli("public-catalog-runtime-schema", ["rollback", ...catalog]), ...accessRollback.map(name => sql(name)),
    cli("account-deletion-runtime-schema", ["rollback", ...deletion]),
    cli("account-deletion-runtime-schema", ["restore-v1", ...target, "--quiesced"]), ...metadata("rollback"),
  ];
  throw Error("UNKNOWN_RELEASE_DATABASE_MODE");
}
