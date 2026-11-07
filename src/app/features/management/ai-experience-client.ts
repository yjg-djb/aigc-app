import { apiRequest } from "../../services/httpClient";
import type { ExperienceCommand, ExperiencePolicy, ExperienceSnapshot } from "../../../../shared/ai-experience-policy";
export interface ExperienceTransport {
  read(): Promise<ExperienceSnapshot>;
  update(command: ExperienceCommand): Promise<{ replayed: boolean; snapshot: ExperienceSnapshot }>;
}
export const experienceTransport: ExperienceTransport = {
  read: () => apiRequest("/api/admin/ai-experience-policy"),
  update: command => apiRequest("/api/admin/ai-experience-policy", { method: "POST", headers: { "Idempotency-Key": command.idempotencyKey }, body: JSON.stringify(command) }),
};
// Suggestions only: the schema installs no active policy and does not grant any allowance.
export const suggestedExperiencePolicy: ExperiencePolicy = {
  creation: { daily: 3 }, display: { daily: 6 }, reset: { hour: 0, timezone: "Asia/Shanghai" },
  protection: { concurrent: 1, requestsPerMinute: 6, cooldownSeconds: 10 },
  purchase: { enabled: false, minimumPaidFen: 10_000, creation: 5, display: 10, monthlyOrderCap: 3, expiresDays: 30 },
};
