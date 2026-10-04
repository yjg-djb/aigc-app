import pathlib

root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
relative = 'tests/unit/mobile-current-api-payloads.test.ts'
text = (root / relative).read_text(encoding='utf-8')

def replace(before, after):
    global text
    assert text.count(before) == 1, before[:100]
    text = text.replace(before, after)

replace('import { randomUUID } from "node:crypto";', 'import { randomUUID } from "node:crypto";\nimport { contentMutationSchemaCatalog } from "../fixtures/content-mutation-schema-catalog.ts";')
replace('  let events = new Map<string, Row>();', '  let events = new Map<string, Row>();\n  let receipts = new Map<string, Row>();')
replace('    const sql = statement.replace(/\\s+/gu, " ").trim();', '''    const rawSql = statement.replace(/\\s+/gu, " ").trim();
    // Captured from the real isolated PG schema smoke. This payload-only fixture
    // does not certify SQL constraints; the dedicated PostgreSQL suite does.
    const catalog = contentMutationSchemaCatalog.find(entry => entry.statement.replace(/\\s+/gu, " ").trim() === rawSql);
    if (catalog) return catalog.rows.map(row => ({ ...row }));
    const sql = rawSql.replaceAll("public.", "");''')
replace('    if (sql.startsWith("select e.request_fingerprint,c.* from content_creation_events")) {', '''    if (sql === "select account_status from profiles where id=$1::uuid for share") {
      return [owner, other].some(item => item.accountId === a) ? [{ account_status: "active" }] : [];
    }
    if (sql.startsWith("select * from content_mutation_receipts.receipts where source_event_key=$1")) {
      const receipt = receipts.get(String(a)); return receipt ? [receipt] : [];
    }
    if (sql.startsWith("insert into content_mutation_receipts.receipts(")) {
      if (receipts.has(String(a))) throw new Error("Duplicate synthetic receipt key");
      receipts.set(String(a), { source_event_key: a, owner_id: b, creation_id: c, action: d,
        creation_event_id: parameters[4], publication_event_id: parameters[5],
        request_intent: JSON.parse(String(parameters[6])) as unknown, request_fingerprint: parameters[7],
        event_fingerprint: parameters[8], response_status: parameters[9],
        response_item: JSON.parse(String(parameters[10])) as unknown, event_snapshot: JSON.parse(String(parameters[11])) as unknown });
      return [];
    }
    if (sql.includes(" event_snapshot from content_creation_events e where source_event_key=$1")) {
      const event = events.get(String(a));
      return event ? [{ ...event, actor_id: event.user_id, to_version: 0, to_status: "draft", event_snapshot: event }] : [];
    }
    if (sql.includes(" event_snapshot from content_publication_events e where source_event_key=$1")) {
      const event = events.get(String(a)); return event ? [{ ...event, event_snapshot: event }] : [];
    }
    if (sql.includes(" snapshot from content_creation_events e where id=$1::uuid")
      || sql.includes(" snapshot from content_publication_events e where id=$1::uuid")) {
      const event = [...events.values()].find(item => item.id === a); return event ? [{ snapshot: event }] : [];
    }
    if (sql.startsWith("select e.request_fingerprint,c.* from content_creation_events")) {''')
replace('''      events.set(String(c), { creation_id: b, user_id: a, request_fingerprint: d });
      return [];''', '''      const event = { id: randomUUID(), creation_id: b, user_id: a, action: "create", source_event_key: c,
        request_fingerprint: d, created_at: new Date().toISOString() };
      events.set(String(c), event);
      return [{ id: event.id }];''')
replace('''      const event = { id: randomUUID(), creation_id: a, actor_id: b, request_fingerprint: parameters[11] };''', '''      const event = { id: randomUUID(), creation_id: a, actor_id: b, actor_role: c, action: d,
        from_status: parameters[4], to_status: parameters[5], from_version: parameters[6], to_version: parameters[7],
        reason: parameters[8], policy_decision: parameters[9], source_event_key: parameters[10],
        request_fingerprint: parameters[11], created_at: new Date().toISOString() };''')
replace('''      const previousCreations = structuredClone(creations), previousEvents = structuredClone(events);''', '''      const previousCreations = structuredClone(creations), previousEvents = structuredClone(events), previousReceipts = structuredClone(receipts);''')
replace('''      catch (error) { creations = previousCreations; events = previousEvents; throw error; }''', '''      catch (error) { creations = previousCreations; events = previousEvents; receipts = previousReceipts; throw error; }''')
replace('''    async close() { creations.clear(); events.clear(); },''', '''    async close() { creations.clear(); events.clear(); receipts.clear(); },''')
target = stage / relative
assert not target.exists()
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(text, encoding='utf-8')
print(relative)
