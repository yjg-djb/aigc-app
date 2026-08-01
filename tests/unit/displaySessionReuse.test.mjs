import { describe, expect, it } from "vitest";

import { hasRunningDisplayJob } from "../../server/services/display-sessions.mjs";

describe("display session reuse", () => {
  it.each(["queued", "processing", "cancel_requested"])(
    "recognizes a %s job as still running",
    status => {
      expect(hasRunningDisplayJob({
        angles: { front: { status } },
      })).toBe(true);
    },
  );

  it.each(["completed", "failed", "cancelled"])(
    "does not reuse a %s job as an active generation",
    status => {
      expect(hasRunningDisplayJob({
        angles: { front: { status } },
      })).toBe(false);
    },
  );
});
