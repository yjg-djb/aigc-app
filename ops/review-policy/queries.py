"""Fixed policy snapshot SQL; standard library only for the sealed host loader."""

def literal(value):
    # Standard-conforming strings is explicitly enabled before these literals run.
    return "'" + str(value).replace("'", "''") + "'"


def snapshot_query(scope):
    return f"""SELECT jsonb_build_object(
      'schema',(SELECT jsonb_agg(to_jsonb(s) ORDER BY version) FROM ai_operations.schema_version s),
      'settings',(SELECT to_jsonb(s) FROM ai_operations.settings s WHERE singleton),
      'allowance',(SELECT to_jsonb(a) FROM public.agent_model_allowances a WHERE id={literal(scope)}),
      'provision',(SELECT to_jsonb(p) FROM public.agent_model_allowance_provisions p WHERE allowance_id={literal(scope)}),
      'bindings',(SELECT jsonb_agg(to_jsonb(b) ORDER BY capability) FROM ai_operations.bindings b))"""
