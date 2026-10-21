"""Fixed six-table process projection SQL; no connection, execution or user SQL input.

The returned snapshot is PRIVATE in-memory collector input, never a terminal receipt.
Catalog checks cover necessary columns/table kinds/keys, not complete business schema.
JSONB text measurement may detoast one column; byte gates precede row/array aggregation,
not every PostgreSQL allocation. The collector must retain time/output/resource limits.
"""

SOURCE_COMMIT = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
MAX_ROWS = 5000
MAX_ROW_BYTES = 1024 * 1024
MAX_TOTAL_BYTES = 16 * 1024 * 1024  # Fixed total budget; individual rows remain limited to 1 MiB.
MAX_OUTPUT_BYTES = 18 * 1024 * 1024  # Includes catalog and enumeration metadata.
TABLES = {
    "product_templates": ("id", (("manufacturing_rules", "jsonb"),)),
    "ai_designer_turns": ("id", (("input", "jsonb"),)),
    "ai_designer_generations": ("id", (("snapshot", "jsonb"),)),
    "ai_generation_jobs": ("id", (("kind", "text"), ("input", "jsonb"), ("prompt", "text"))),
    "ai_agent_submissions": ("generation_id", (("request_body", "text"),)),
    "agent_runtime_tasks": ("id", (("snapshot", "jsonb"),)),
}
BINDING = "ai_agent_app_tasks"
PREFIX = """BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='2s';
SET LOCAL idle_in_transaction_session_timeout='10s';
SET LOCAL search_path=pg_catalog,public;
SET LOCAL row_security=off;
SET LOCAL work_mem='8MB';
SET LOCAL max_parallel_workers_per_gather=0;
SET LOCAL jit=off;
"""


def build_projection_sql() -> str:
    """One fixed SELECT suitable for an outer collector CTE/scalar subquery."""
    all_tables = {**TABLES, BINDING: ("generation_id", (("agent", "text"),))}
    column_values = []
    table_values = []
    for table, (key, fields) in all_tables.items():
        table_values.append(f"('{table}','{key}')")
        for column, typename in ((key, "uuid"), *fields):
            column_values.append(f"('{table}','{column}','{typename}')")
    ctes = [
        "expected_columns(table_name,column_name,type_name) AS (VALUES "
        + ",".join(column_values)
        + ")",
        "expected_tables(table_name,key_name) AS (VALUES " + ",".join(table_values) + ")",
        """columns_seen AS MATERIALIZED (
 SELECT e.*,COALESCE(a.atttypid=('pg_catalog.'||e.type_name)::regtype
   AND a.atttypmod=-1 AND a.attnotnull AND NOT a.attisdropped,false) AS matches,
   CASE WHEN a.attnum IS NULL THEN NULL ELSE format_type(a.atttypid,a.atttypmod) END AS actual_type,
   a.attnotnull AS actual_not_null
 FROM expected_columns e
 LEFT JOIN pg_namespace n ON n.nspname='public'
 LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=e.table_name
 LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=e.column_name AND a.attnum>0
)""",
        """tables_seen AS MATERIALIZED (
 SELECT e.*,c.oid,c.relkind::text AS kind,c.relpersistence::text AS persistence,
   c.relrowsecurity AS rls_enabled,c.relforcerowsecurity AS rls_forced,
   COALESCE(c.relkind='r' AND c.relpersistence='p' AND NOT c.relispartition
     AND NOT EXISTS(SELECT 1 FROM pg_inherits i
       WHERE i.inhrelid=c.oid OR i.inhparent=c.oid),false) AS table_ok,
   (SELECT count(*)=1 FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='p'
     AND k.conkey=ARRAY[a.attnum]::smallint[] AND k.convalidated
     AND NOT k.condeferrable AND NOT k.condeferred) AS primary_key_ok
 FROM expected_tables e
 LEFT JOIN pg_namespace n ON n.nspname='public'
 LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=e.table_name
 LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=e.key_name AND a.attnum>0
)""",
        """binding_key AS MATERIALIZED (
 SELECT count(*)=1 AS ok FROM pg_constraint k
 JOIN tables_seen b ON b.table_name='ai_agent_app_tasks' AND b.oid=k.conrelid
 JOIN tables_seen j ON j.table_name='ai_generation_jobs' AND j.oid=k.confrelid
 JOIN pg_attribute ba ON ba.attrelid=b.oid AND ba.attname='generation_id' AND NOT ba.attisdropped
 JOIN pg_attribute ja ON ja.attrelid=j.oid AND ja.attname='id' AND NOT ja.attisdropped
 WHERE k.contype='f' AND k.conkey=ARRAY[ba.attnum]::smallint[]
 AND k.confkey=ARRAY[ja.attnum]::smallint[] AND k.convalidated
 AND NOT k.condeferrable AND NOT k.condeferred
 AND k.confdeltype='r' AND k.confupdtype='a' AND k.confmatchtype='s'
)""",
        """guards AS MATERIALIZED (
 SELECT current_setting('transaction_read_only')='on'
   AND current_setting('transaction_isolation')='repeatable read'
   AND current_setting('row_security')='off' AS transaction_ok,
   COALESCE((SELECT rolsuper OR rolbypassrls FROM pg_roles
     WHERE rolname=current_user),false) AS rls_bypass,
   (SELECT bool_and(matches) FROM columns_seen)
   AND (SELECT bool_and(table_ok AND primary_key_ok) FROM tables_seen)
   AND (SELECT ok FROM binding_key)
   AND COALESCE((SELECT rolsuper OR rolbypassrls FROM pg_roles
     WHERE rolname=current_user),false) AS catalog_ok
)""",
    ]
    for index, (table, (key, _)) in enumerate(TABLES.items()):
        ctes.append(f"""picked_{index} AS MATERIALIZED (
 SELECT {key} AS row_id FROM public.{table}
 WHERE (SELECT transaction_ok AND catalog_ok FROM guards)
 ORDER BY {key} LIMIT {MAX_ROWS + 1}
)""")
    counts = []
    for index, (table, _) in enumerate(TABLES.items()):
        counts.append(f"""SELECT '{table}'::text AS table_name,
 (SELECT count(*) FROM public.{table}
   WHERE (SELECT transaction_ok AND catalog_ok FROM guards)) AS total_rows,
 (SELECT count(*) FROM picked_{index}) AS selected_rows""")
    ctes.append("enumeration AS MATERIALIZED (" + "\nUNION ALL\n".join(counts) + ")")
    ctes.append(f"""row_gate AS MATERIALIZED (
 SELECT COALESCE(sum(total_rows),0)<={MAX_ROWS}
 AND bool_and(total_rows<={MAX_ROWS} AND selected_rows=total_rows) AS ok FROM enumeration
)""")
    for index, (table, (key, fields)) in enumerate(TABLES.items()):
        columns = ",".join("t." + column for column, _ in fields)
        join, binding = "", ""
        if table == "ai_generation_jobs":
            join = """LEFT JOIN LATERAL (
 SELECT count(*) AS binding_count,min(a.agent) AS binding_agent
 FROM public.ai_agent_app_tasks a WHERE a.generation_id=t.id
) b ON true"""
            binding = ",b.binding_count,b.binding_agent"
        ctes.append(f"""source_{index} AS MATERIALIZED (
 SELECT t.{key} AS row_id,{columns}{binding}
 FROM public.{table} t JOIN picked_{index} p ON p.row_id=t.{key}
 {join}
 WHERE (SELECT transaction_ok AND catalog_ok FROM guards) AND (SELECT ok FROM row_gate)
)""")
        coarse, measured = [], []
        for column, typename in fields:
            measure = "pg_column_size" if typename == "jsonb" else "octet_length"
            coarse.append(f"COALESCE({measure}(s.{column}),4)::bigint")
            expression = (
                f"s.{column}::text" if typename == "jsonb" else f"to_jsonb(s.{column})::text"
            )
            measured.append(f"COALESCE(octet_length({expression}),4)::bigint")
        if table == "ai_generation_jobs":
            coarse.append("COALESCE(octet_length(s.binding_agent),4)::bigint")
            measured.append("COALESCE(octet_length(to_jsonb(s.binding_agent)::text),4)::bigint")
        ctes.append(
            f"coarse_{index} AS MATERIALIZED (SELECT 512+"
            + "+".join(coarse)
            + f" AS bytes FROM source_{index} s)"
        )
        # Measurement is dependent on all coarse checks, but is still a detoast operation.
        ctes.append(
            f"measured_{index} AS MATERIALIZED (SELECT s.row_id,512+"
            + "+".join(measured)
            + f" AS bytes FROM source_{index} s WHERE (SELECT ok FROM coarse_gate))"
        )
    coarse_union = " UNION ALL ".join(f"SELECT bytes FROM coarse_{i}" for i in range(6))
    ctes.append(f"""coarse_gate AS MATERIALIZED (
 SELECT COALESCE(max(bytes),0)<={MAX_ROW_BYTES}
 AND COALESCE(sum(bytes),0)+4096<={MAX_TOTAL_BYTES} AS ok,
 COALESCE(max(bytes),0) AS max_row_bytes,
 count(*) FILTER (WHERE bytes>{MAX_ROW_BYTES}) AS oversized_rows,
 COALESCE(sum(bytes),0)+4096 AS upper_bound,
 COALESCE(sum(bytes),0)+4096>{MAX_TOTAL_BYTES} AS total_exceeded
 FROM ({coarse_union}) sizes
)""")
    measured_union = " UNION ALL ".join(f"SELECT bytes FROM measured_{i}" for i in range(6))
    ctes.append(f"""byte_gate AS MATERIALIZED (
 SELECT COALESCE(max(bytes),0)<={MAX_ROW_BYTES}
 AND COALESCE(sum(bytes),0)+4096<={MAX_TOTAL_BYTES} AS ok,
 COALESCE(sum(bytes),0)+4096 AS measured_upper_bound,
 COALESCE(max(bytes),0) AS max_row_bytes,
 count(*) FILTER (WHERE bytes>{MAX_ROW_BYTES}) AS oversized_rows,
 COALESCE(sum(bytes),0)+4096>{MAX_TOTAL_BYTES} AS total_exceeded
 FROM ({measured_union}) sizes
)""")
    for index, (table, (_, fields)) in enumerate(TABLES.items()):
        pairs = [f"'{column}',s.{column}" for column, _ in fields]
        if table == "ai_generation_jobs":
            pairs.append("""'agent_binding',CASE WHEN s.binding_count=1
 THEN jsonb_build_object('count',s.binding_count,'agent',s.binding_agent)
 ELSE jsonb_build_object('count',s.binding_count) END""")
        ctes.append(f"""payload_{index} AS MATERIALIZED (
 SELECT s.row_id,jsonb_build_object({",".join(pairs)}) AS value FROM source_{index} s
 WHERE (SELECT ok FROM coarse_gate) AND (SELECT ok FROM byte_gate)
)""")
    table_pairs = []
    for index, table in enumerate(TABLES):
        table_pairs.append(f"""'{table}',jsonb_build_object(
 'totalRows',(SELECT total_rows FROM enumeration WHERE table_name='{table}'),
 'rows',(SELECT COALESCE(jsonb_agg(value ORDER BY row_id),'[]'::jsonb) FROM payload_{index}))""")
    ctes.append("""verdict AS MATERIALIZED (
 SELECT CASE WHEN NOT transaction_ok THEN 'PROCESS_TRANSACTION'
 WHEN NOT catalog_ok THEN 'PROCESS_CATALOG'
 WHEN NOT (SELECT ok FROM row_gate) THEN 'PROCESS_ROW_LIMIT'
 WHEN NOT (SELECT ok FROM coarse_gate) THEN 'PROCESS_STORAGE_LIMIT'
 WHEN NOT (SELECT ok FROM byte_gate) THEN 'PROCESS_SERIALIZED_LIMIT'
 ELSE 'PROCESS_SNAPSHOT_COMPLETE' END AS reason FROM guards
)""")
    ctes.append(
        """report AS MATERIALIZED (
 SELECT jsonb_build_object(
 'format','ido-review11-process-query-v1',
 'status',CASE WHEN v.reason='PROCESS_SNAPSHOT_COMPLETE' THEN 'complete' ELSE 'refused' END,
 'reason',v.reason,
 'catalog',jsonb_build_object('verified',g.catalog_ok,'roleBypassesRls',g.rls_bypass,
   'bindingForeignKeyVerified',(SELECT ok FROM binding_key),
   'tables',(SELECT jsonb_agg(jsonb_build_object('table',table_name,'kind',kind,
     'persistence',persistence,'rlsEnabled',rls_enabled,'rlsForced',rls_forced,
     'tableMatches',table_ok,'primaryKeyVerified',primary_key_ok) ORDER BY table_name)
     FROM tables_seen),
   'columns',(SELECT jsonb_agg(jsonb_build_object('table',table_name,'column',column_name,
     'expectedType',type_name,'actualType',actual_type,'notNull',actual_not_null,
     'matches',matches) ORDER BY table_name,column_name) FROM columns_seen)),
 'enumeration',CASE WHEN g.catalog_ok AND g.transaction_ok THEN
   (SELECT jsonb_object_agg(table_name,jsonb_build_object('totalRows',total_rows,
      'selectedRows',selected_rows)) FROM enumeration) ELSE NULL END,
 'snapshot',CASE WHEN v.reason='PROCESS_SNAPSHOT_COMPLETE' THEN
   jsonb_build_object('format','ido-review11-process-snapshot-v1','tables',jsonb_build_object(
"""
        + ",\n".join(table_pairs)
        + f""")) ELSE NULL END,
 'limits',jsonb_build_object('maxRows',{MAX_ROWS},'sentinelLimit',{MAX_ROWS + 1},
   'maxRowBytes',{MAX_ROW_BYTES},'maxProjectedBytes',{MAX_TOTAL_BYTES},
   'maxOutputBytes',{MAX_OUTPUT_BYTES},'serializedUpperBound',
   CASE WHEN g.transaction_ok AND g.catalog_ok AND (SELECT ok FROM row_gate)
     AND (SELECT ok FROM coarse_gate) THEN (SELECT measured_upper_bound FROM byte_gate)
   ELSE NULL END,
   'storageUpperBound',CASE WHEN g.transaction_ok AND g.catalog_ok AND (SELECT ok FROM row_gate)
     THEN (SELECT upper_bound FROM coarse_gate) ELSE NULL END,
   'storageMaxRowBytes',CASE WHEN g.transaction_ok AND g.catalog_ok AND (SELECT ok FROM row_gate)
     THEN (SELECT max_row_bytes FROM coarse_gate) ELSE NULL END,
   'storageOversizedRows',CASE WHEN g.transaction_ok AND g.catalog_ok AND (SELECT ok FROM row_gate)
     THEN (SELECT oversized_rows FROM coarse_gate) ELSE NULL END,
   'storageTotalExceeded',CASE WHEN g.transaction_ok AND g.catalog_ok AND (SELECT ok FROM row_gate)
     THEN (SELECT total_exceeded FROM coarse_gate) ELSE NULL END,
   'serializedMaxRowBytes',CASE WHEN g.transaction_ok AND g.catalog_ok AND (SELECT ok FROM row_gate)
     AND (SELECT ok FROM coarse_gate)
     THEN (SELECT max_row_bytes FROM byte_gate) ELSE NULL END,
   'serializedOversizedRows',CASE WHEN g.transaction_ok AND g.catalog_ok AND (SELECT ok FROM row_gate)
     AND (SELECT ok FROM coarse_gate)
     THEN (SELECT oversized_rows FROM byte_gate) ELSE NULL END,
   'serializedTotalExceeded',CASE WHEN g.transaction_ok AND g.catalog_ok AND (SELECT ok FROM row_gate)
     AND (SELECT ok FROM coarse_gate)
     THEN (SELECT total_exceeded FROM byte_gate) ELSE NULL END),
 'scope','six-table-process-projections','allStatusesIncluded',true,
 'transactionReadOnlyVerified',g.transaction_ok,'writerBarrierEstablished',false,
 'wholeDatabaseCompatibilityVerified',false,'rolloutReady',false
 ) AS value FROM guards g CROSS JOIN verdict v
)"""
    )
    # CTE forward references are forbidden: measurements depend on coarse_gate.
    measured_ctes = [part for part in ctes if part.startswith("measured_")]
    ctes = [part for part in ctes if not part.startswith("measured_")]
    insertion = next(i for i, part in enumerate(ctes) if part.startswith("byte_gate"))
    ctes[insertion:insertion] = measured_ctes
    return (
        "WITH\n"
        + ",\n".join(ctes)
        + f"""
SELECT CASE WHEN octet_length(value::text)<={MAX_OUTPUT_BYTES} THEN value
 ELSE jsonb_build_object('format','ido-review11-process-query-v1','status','refused',
 'reason','PROCESS_OUTPUT_LIMIT','snapshot',NULL,'rolloutReady',false) END FROM report;
"""
    )


def validate_projection_result(value: dict) -> dict:
    """Validate private query evidence and return its private strict scanner envelope."""

    def require(ok):
        if not ok:
            raise ValueError("REVIEW11_PROCESS_QUERY_RESULT")

    require(type(value) is dict)
    refused = {
        "PROCESS_TRANSACTION",
        "PROCESS_CATALOG",
        "PROCESS_ROW_LIMIT",
        "PROCESS_STORAGE_LIMIT",
        "PROCESS_SERIALIZED_LIMIT",
        "PROCESS_OUTPUT_LIMIT",
    }
    if value.get("status") == "refused":
        reason = value.get("reason")
        require(type(reason) is str and reason in refused and value.get("snapshot") is None)
        raise ValueError("REVIEW11_PROCESS_QUERY_" + reason)
    keys = {
        "format",
        "status",
        "reason",
        "catalog",
        "enumeration",
        "snapshot",
        "limits",
        "scope",
        "allStatusesIncluded",
        "transactionReadOnlyVerified",
        "writerBarrierEstablished",
        "wholeDatabaseCompatibilityVerified",
        "rolloutReady",
    }
    require(set(value) == keys and value["format"] == "ido-review11-process-query-v1")
    require(value["status"] == "complete" and value["reason"] == "PROCESS_SNAPSHOT_COMPLETE")
    require(value["scope"] == "six-table-process-projections")
    require(value["allStatusesIncluded"] is True and value["transactionReadOnlyVerified"] is True)
    require(
        all(
            value[key] is False
            for key in (
                "writerBarrierEstablished",
                "wholeDatabaseCompatibilityVerified",
                "rolloutReady",
            )
        )
    )
    catalog = value["catalog"]
    require(
        type(catalog) is dict
        and set(catalog)
        == {"verified", "roleBypassesRls", "bindingForeignKeyVerified", "tables", "columns"}
    )
    require(
        all(
            catalog[key] is True
            for key in ("verified", "roleBypassesRls", "bindingForeignKeyVerified")
        )
    )
    expected = {**TABLES, BINDING: ("generation_id", (("agent", "text"),))}
    rows = catalog["tables"]
    require(type(rows) is list and len(rows) == len(expected))
    require([row.get("table") if type(row) is dict else None for row in rows] == sorted(expected))
    for row in rows:
        require(
            set(row)
            == {
                "table",
                "kind",
                "persistence",
                "rlsEnabled",
                "rlsForced",
                "tableMatches",
                "primaryKeyVerified",
            }
        )
        require(row["kind"] == "r" and row["persistence"] == "p")
        require(row["tableMatches"] is True and row["primaryKeyVerified"] is True)
        require(type(row["rlsEnabled"]) is bool and type(row["rlsForced"]) is bool)
    expected_columns = sorted(
        (table, column, typename)
        for table, (key, fields) in expected.items()
        for column, typename in ((key, "uuid"), *fields)
    )
    rows = catalog["columns"]
    require(type(rows) is list and len(rows) == len(expected_columns))
    for row, (table, column, typename) in zip(rows, expected_columns, strict=True):
        require(
            type(row) is dict
            and set(row) == {"table", "column", "expectedType", "actualType", "notNull", "matches"}
        )
        require(
            (row["table"], row["column"], row["expectedType"], row["actualType"])
            == (table, column, typename, typename)
        )
        require(row["notNull"] is True and row["matches"] is True)
    limits = value["limits"]
    expected_limits = {
        "maxRows": MAX_ROWS,
        "sentinelLimit": MAX_ROWS + 1,
        "maxRowBytes": MAX_ROW_BYTES,
        "maxProjectedBytes": MAX_TOTAL_BYTES,
        "maxOutputBytes": MAX_OUTPUT_BYTES,
    }
    observed_limits = {
        "serializedUpperBound", "storageUpperBound", "storageMaxRowBytes",
        "storageOversizedRows", "storageTotalExceeded", "serializedMaxRowBytes",
        "serializedOversizedRows", "serializedTotalExceeded",
    }
    require(type(limits) is dict and set(limits) == set(expected_limits) | observed_limits)
    require(
        all(
            type(limits[key]) is int and limits[key] == item
            for key, item in expected_limits.items()
        )
    )
    require(
        type(limits["serializedUpperBound"]) is int
        and 4096 <= limits["serializedUpperBound"] <= MAX_TOTAL_BYTES
    )
    require(type(limits["storageUpperBound"]) is int
            and 4096 <= limits["storageUpperBound"] <= MAX_TOTAL_BYTES)
    for stage in ("storage", "serialized"):
        require(type(limits[stage + "MaxRowBytes"]) is int
                and 0 <= limits[stage + "MaxRowBytes"] <= MAX_ROW_BYTES)
        require(type(limits[stage + "OversizedRows"]) is int
                and limits[stage + "OversizedRows"] == 0)
        require(limits[stage + "TotalExceeded"] is False)
    snap, enumeration = value["snapshot"], value["enumeration"]
    require(
        type(snap) is dict
        and set(snap) == {"format", "tables"}
        and snap["format"] == "ido-review11-process-snapshot-v1"
    )
    require(type(snap["tables"]) is dict and set(snap["tables"]) == set(TABLES))
    require(type(enumeration) is dict and set(enumeration) == set(TABLES))
    total = 0
    for table, (_, fields) in TABLES.items():
        count, entry = enumeration[table], snap["tables"][table]
        require(type(count) is dict and set(count) == {"totalRows", "selectedRows"})
        require(all(type(count[key]) is int and 0 <= count[key] <= MAX_ROWS for key in count))
        require(count["totalRows"] == count["selectedRows"])
        require(type(entry) is dict and set(entry) == {"totalRows", "rows"})
        require(type(entry["totalRows"]) is int and entry["totalRows"] == count["totalRows"])
        require(type(entry["rows"]) is list and len(entry["rows"]) == entry["totalRows"])
        row_keys = {column for column, _ in fields}
        if table == "ai_generation_jobs":
            row_keys.add("agent_binding")
        require(all(type(row) is dict and set(row) == row_keys for row in entry["rows"]))
        total += entry["totalRows"]
    require(total <= MAX_ROWS)
    return snap


def build_transaction_sql() -> str:
    return PREFIX + build_projection_sql() + "ROLLBACK;\n"
