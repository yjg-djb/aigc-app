"use strict";
const fs = require("node:fs"), path = require("node:path"), Module = require("node:module");

// Preserve a durable attempt before the remote mutation. An uncertain response
// never permits another cloud job under the same approval.
function guardMutation(mutation, options) {
  const { projectId, attemptFile, receiptFile, manifestSha256, verifySource } = options;
  const deny = () => { throw new Error("EAS_SINGLE_BUILD_OTHER_JOB_DENIED"); };
  const platform = options.platform ?? "ios";
  if (!["ios", "android"].includes(platform)) throw new Error("EAS_SINGLE_BUILD_PLATFORM_DENIED");
  const method = platform === "ios" ? "createIosBuildAsync" : "createAndroidBuildAsync";
  const original = mutation[method];
  if (typeof original !== "function") throw new Error("EAS_SINGLE_BUILD_API_CHANGED");
  for (const name of Object.keys(mutation)) {
    if (/^(?:create|retry).*BuildAsync$/.test(name) && name !== method) mutation[name] = deny;
  }
  mutation[method] = async function (client, input) {
    if (input?.appId !== projectId) throw new Error("EAS_SINGLE_BUILD_WRONG_PROJECT");
    if (fs.existsSync(attemptFile) || fs.existsSync(receiptFile)) throw new Error("EAS_SINGLE_BUILD_ALREADY_ATTEMPTED");
    verifySource();
    fs.writeFileSync(attemptFile, JSON.stringify({ at: new Date().toISOString(), projectId, platform, manifestSha256, requestStarting: true }) + "\n", { flag: "wx" });
    const result = await original.call(this, client, input);
    if (typeof result?.build?.id !== "string") throw new Error("EAS_SINGLE_BUILD_RECEIPT_MISSING");
    fs.writeFileSync(receiptFile, JSON.stringify({ id: result.build.id, status: result.build.status, createdAt: result.build.createdAt, projectId }, null, 2) + "\n", { flag: "wx" });
    return result;
  };
}

function installSingleBuildGuard(cliRoot, options) {
  const target = path.join(cliRoot, "build/graphql/mutations/BuildMutation.js");
  if (require.cache[target]) throw new Error("EAS_SINGLE_BUILD_GUARD_TOO_LATE");
  if (fs.existsSync(options.attemptFile) || fs.existsSync(options.receiptFile)) throw new Error("EAS_SINGLE_BUILD_ALREADY_ATTEMPTED");
  const originalLoad = Module._load;
  let installed = false;
  Module._load = function (request, parent, isMain) {
    const resolved = Module._resolveFilename(request, parent, isMain);
    const result = originalLoad.apply(this, arguments);
    if (resolved === target && !installed) {
      guardMutation(result.BuildMutation, options);
      installed = true;
    }
    return result;
  };
}

module.exports = { guardMutation, installSingleBuildGuard };
