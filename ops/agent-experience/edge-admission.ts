import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";

export const AI_ADMISSION_DIRECTORY = "/candidate-admission";
export const AI_ADMISSION_RECORD = '{"executionId":"34bcd68236c945dcaa6c181b1d505867","format":"ido-ai-admission-v1","open":true}\n';

/** The deployment installer owns this directory; containers receive a read-only bind. */
export function readAdmission(directory = AI_ADMISSION_DIRECTORY): boolean {
  let fd: number | undefined;
  try {
    const parent = lstatSync(directory);
    if (!parent.isDirectory() || parent.uid !== 0 || (parent.mode & 0o022)) return false;
    fd = openSync(directory + "/open.json", constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(fd);
    if (!before.isFile() || before.uid !== 0 || before.nlink !== 1 || (before.mode & 0o777) !== 0o444
      || before.size !== Buffer.byteLength(AI_ADMISSION_RECORD)) return false;
    const raw = Buffer.alloc(before.size + 1);
    const bytes = readSync(fd, raw, 0, raw.length, 0);
    const after = fstatSync(fd), current = lstatSync(directory + "/open.json");
    const identity = (value: typeof before) => [value.dev, value.ino, value.uid, value.mode, value.size, value.nlink, value.mtimeMs, value.ctimeMs].join(":");
    return bytes === before.size && raw.subarray(0, bytes).toString("ascii") === AI_ADMISSION_RECORD
      && identity(before) === identity(after) && identity(after) === identity(current);
  } catch { return false; } // Missing, partial or unsafe markers keep admission closed.
  finally { if (fd !== undefined) closeSync(fd); }
}

export function admitAiRoute(route: { service: "api" | "agent" | "identity"; path: string }, method: string, opened = readAdmission()): boolean {
  if (opened || route.service === "identity") return true;
  const path = route.path.split("?", 1)[0];
  // Agent GETs include authenticated submission lookup used by API startup. No task creation is allowed.
  if (route.service === "agent") return method === "GET" || method === "HEAD";
  return (method === "GET" || method === "HEAD") && (path === "/api/health" || path === "/api/health/ready");
}
