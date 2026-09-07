function readCandidatePasswordFrame(input, timeoutMs = 25e3) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    const timer = setTimeout(() => finish(Error("CANDIDATE_SECRET_FRAME_TIMEOUT")), timeoutMs);
    const end = () => finish(Error("CANDIDATE_SECRET_FRAME_INCOMPLETE"));
    const failure = () => finish(Error("CANDIDATE_SECRET_FRAME_STREAM_FAILED"));
    function finish(error, password) {
      clearTimeout(timer);
      input.off("data", data);
      input.off("end", end);
      input.off("error", failure);
      input.pause();
      for (const part of parts) part.fill(0);
      if (error) reject(error);
      else resolve(password);
    }
    function data(part) {
      const bytes = Buffer.from(part);
      size += bytes.length;
      parts.push(bytes);
      if (size > 65) {
        finish(Error("CANDIDATE_SECRET_FRAME_INVALID"));
        return;
      }
      if (size === 65 || bytes.includes(10)) {
        const frame = Buffer.concat(parts), text = frame.toString("utf8");
        frame.fill(0);
        if (!/^[a-f0-9]{64}\n$/u.test(text)) finish(Error("CANDIDATE_SECRET_FRAME_INVALID"));
        else finish(void 0, text.slice(0, 64));
      }
    }
    input.on("data", data);
    input.once("end", end);
    input.once("error", failure);
  });
}
try {
  const password = await readCandidatePasswordFrame(process.stdin);
  process.stdin.destroy();
  if (!/^ido_mobile_candidate_[a-f0-9]{32}$/u.test(process.env.CANDIDATE_DATABASE_NAME ?? "")) throw Error("CANDIDATE_SECRET_DATABASE_NAME_INVALID");
  process.env.DATABASE_URL = `postgresql://postgres:${password}@app-db:5432/${process.env.CANDIDATE_DATABASE_NAME}`;
  const modulePath = "/app/server/api/app-api.mjs";
  const { startAppApi } = await import(
    /* @vite-ignore */
    modulePath
  );
  await startAppApi();
} catch {
  process.stdin.destroy();
  process.stderr.write("CANDIDATE_SECRET_API_START_FAILED\n");
  process.exitCode = 64;
}
