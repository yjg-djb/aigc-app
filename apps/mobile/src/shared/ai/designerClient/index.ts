import type { AgentAppTransport } from "../agentClient/types.ts";
import { decodeTask } from "../agentClient/decoder.ts";
import { boolean, integer, invalid, priceVersion, record, text, uuid } from "../agentClient/validation.ts";
import { decodeDesignerAttributes, decodeDesignerReceipt, decodeDesignerSession, decodeDesignerTemplate } from "./decoder.ts";
import type { DesignerClient, DesignerSession } from "./types.ts";
export type * from "./types.ts";

const root = "/api/ai/designer/sessions";
const templateOf = (session: DesignerSession) => ({ ...session.template, productId: session.template.productId ?? undefined });

/** No provider calls or credentials here: all requests use the account-bound platform transport. */
export function createDesignerClient(transport: AgentAppTransport, fence: () => void): DesignerClient {
  async function request<T>(path: string, decode: (value: unknown) => T, write?: { body: unknown; key: string; status: number }): Promise<T> {
    fence();
    try {
      const response = await transport.requestWithMetadata<unknown>(path, { method: write ? "POST" : "GET", auth: "required",
        replayPolicy: write ? "never" : "safe-read", assertSessionBinding: fence,
        ...(write ? { body: write.body, idempotencyKey: write.key } : {}) });
      fence();
      if (response.status !== (write?.status ?? 200)) return invalid("AI_DESIGNER_RESPONSE_INVALID");
      return decode(response.data);
    } catch (error) { fence(); throw error; }
  }
  return Object.freeze({
    latest(template) {
      const t = decodeDesignerTemplate(template);
      return request(`${root}/latest?templateId=${encodeURIComponent(t.id)}`, value => {
        const raw = record(value, ["item"]); return raw.item === null ? null : decodeDesignerSession(raw.item, t);
      });
    },
    get(id, template) { return request(`${root}/${uuid(id)}`, value => decodeDesignerSession(value, template, id)); },
    create(template, attributes, key) {
      const t = decodeDesignerTemplate(template), body = { idempotencyKey: uuid(key), template: t, attributes: decodeDesignerAttributes(attributes) };
      return request(root, value => decodeDesignerReceipt(value, t), { body, key, status: 201 });
    },
    turn(session, input) {
      if (input.generation && session.generationContinuationEnabled !== true) return invalid("AI_DESIGNER_CONTINUATION_UNAVAILABLE");
      const key = uuid(input.idempotencyKey), body = { idempotencyKey: key, expectedVersion: integer(input.expectedVersion),
        ...(input.referenceMaterialIds ? { referenceMaterialIds: input.referenceMaterialIds.map(uuid) } : {}),
        message: text(input.message.trim(), 5000), attributes: decodeDesignerAttributes(input.attributes),
        // This APP shows the designer's offered directions as cards, so the server may hold generation for the pick.
        ...(input.generation ? { generation: { expectedPriceVersion: priceVersion(input.generation.expectedPriceVersion), directions: true } } : {}) };
      return request(`${root}/${uuid(session.id)}/turns`, value => decodeDesignerReceipt(value, templateOf(session), session.id), { body, key, status: 202 });
    },
    generate(session, input) {
      const key = uuid(input.idempotencyKey), body = { idempotencyKey: key, expectedVersion: integer(input.expectedVersion), expectedPriceVersion: priceVersion(input.expectedPriceVersion),
        ...(input.conceptId === undefined ? {} : { conceptId: text(input.conceptId, 64) }) };
      return request(`${root}/${uuid(session.id)}/generate`, value => {
        const raw = record(value, ["item", "replayed"]); boolean(raw.replayed);
        const task = decodeTask(raw.item, { id: key, projectId: session.projectId, agent: "creative" });
        if (task.billing.priceVersion !== input.expectedPriceVersion) return invalid("AI_AGENT_APP_TERMS_MISMATCH");
        return task;
      }, { body, key, status: 202 });
    },
    generation(session, id) {
      return request(`/api/ai/agent-tasks/${uuid(id)}`, value => decodeTask(value, { id, projectId: session.projectId, agent: "creative" }));
    },
  } satisfies DesignerClient);
}
