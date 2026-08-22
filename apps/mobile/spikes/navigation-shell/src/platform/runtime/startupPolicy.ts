export type StartupResult =
  | { status: "ready" }
  | { status: "error"; message: string };

type TimeoutHandle = ReturnType<typeof setTimeout>;

type StartupDependencies = {
  prepare: () => Promise<void>;
  readConfig: () => void;
  hideSplash: () => Promise<void>;
  timeoutMs?: number;
  schedule?: (callback: () => void, delay: number) => TimeoutHandle;
  cancel?: (handle: TimeoutHandle) => void;
};

export async function initializeRootShell({
  prepare,
  readConfig,
  hideSplash,
  timeoutMs = 3000,
  schedule = setTimeout,
  cancel = clearTimeout,
}: StartupDependencies): Promise<StartupResult> {
  let timeout: TimeoutHandle | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = schedule(() => reject(new Error("启动初始化超时。")), timeoutMs);
  });

  try {
    await Promise.race([
      (async () => {
        await prepare();
        readConfig();
      })(),
      deadline,
    ]);
    return { status: "ready" };
  } catch (error) {
    return {
      status: "error",
      message: error instanceof Error ? error.message : "未知启动错误",
    };
  } finally {
    if (timeout !== undefined) cancel(timeout);
    await hideSplash();
  }
}
