const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export interface AiGenerationIntentRegistry {
  keyFor(fingerprint: string): string;
  confirm(fingerprint: string, key: string): void;
  clear(): void;
  readonly pendingCount: number;
}

export function createAiGenerationIntentRegistry(
  createKey: () => string = () => crypto.randomUUID(),
  capacity = 12,
): AiGenerationIntentRegistry {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 32) {
    throw new Error("AI 生成意图容量必须是 1 至 32 的整数");
  }
  const pending = new Map<string, string>();
  return {
    keyFor(fingerprint) {
      if (!fingerprint) throw new Error("AI 生成意图指纹不能为空");
      const retained = pending.get(fingerprint);
      if (retained) return retained;
      if (pending.size >= capacity) {
        throw new Error("仍有过多未确认的 AI 生成意图，请先重试原操作或刷新页面后重新开始");
      }
      const key = createKey().trim().toLowerCase();
      if (!UUID.test(key)) throw new Error("AI 生成幂等键无效");
      pending.set(fingerprint, key);
      return key;
    },
    confirm(fingerprint, key) {
      if (pending.get(fingerprint) === key) pending.delete(fingerprint);
    },
    clear() {
      pending.clear();
    },
    get pendingCount() {
      return pending.size;
    },
  };
}

export function fingerprintAiGeneration(scope: string, input: Readonly<Record<string, unknown>>): string {
  const normalizedScope = scope.trim();
  if (!normalizedScope) throw new Error("AI 生成意图范围不能为空");
  return JSON.stringify({ scope: normalizedScope, input });
}
