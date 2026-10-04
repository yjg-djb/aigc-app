// Real isolated PostgreSQL catalog capture for the storage-only payload fixture.
// This fixture does not certify SQL behavior; real PostgreSQL integration tests do.
export const contentMutationSchemaCatalog: readonly {
  readonly statement: string; readonly rows: readonly Readonly<Record<string, unknown>>[];
}[] = [
  {
    "statement": "select to_regnamespace('content_mutation_receipts') is not null present",
    "rows": [
      {
        "present": true
      }
    ]
  },
  {
    "statement": "select version,checksum from content_mutation_receipts.schema_version",
    "rows": [
      {
        "version": 1,
        "checksum": "6f1efcea97949bc1e886bf66cd4470cd57aaab1654457518e9bb8b2ba489fedc"
      }
    ]
  },
  {
    "statement": "select a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,pg_get_expr(d.adbin,d.adrelid) initial\n      from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum\n      where a.attrelid='content_mutation_receipts.schema_version'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum",
    "rows": [
      {
        "name": "version",
        "type": "integer",
        "required": true,
        "initial": null
      },
      {
        "name": "checksum",
        "type": "text",
        "required": true,
        "initial": null
      }
    ]
  },
  {
    "statement": "select conname name,pg_get_constraintdef(oid) definition,convalidated validated,condeferrable deferred\n      from pg_constraint where conrelid='content_mutation_receipts.schema_version'::regclass",
    "rows": [
      {
        "name": "schema_version_pkey",
        "definition": "PRIMARY KEY (version)",
        "validated": true,
        "deferred": false
      },
      {
        "name": "schema_version_version_check",
        "definition": "CHECK ((version = 1))",
        "validated": true,
        "deferred": false
      }
    ]
  },
  {
    "statement": "select a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,pg_get_expr(d.adbin,d.adrelid) initial\n      from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum\n      where a.attrelid='content_mutation_receipts.receipts'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum",
    "rows": [
      {
        "name": "source_event_key",
        "type": "text",
        "required": true,
        "initial": null
      },
      {
        "name": "owner_id",
        "type": "uuid",
        "required": true,
        "initial": null
      },
      {
        "name": "creation_id",
        "type": "uuid",
        "required": true,
        "initial": null
      },
      {
        "name": "action",
        "type": "text",
        "required": true,
        "initial": null
      },
      {
        "name": "creation_event_id",
        "type": "uuid",
        "required": false,
        "initial": null
      },
      {
        "name": "publication_event_id",
        "type": "uuid",
        "required": false,
        "initial": null
      },
      {
        "name": "request_intent",
        "type": "jsonb",
        "required": true,
        "initial": null
      },
      {
        "name": "request_fingerprint",
        "type": "text",
        "required": true,
        "initial": null
      },
      {
        "name": "event_fingerprint",
        "type": "text",
        "required": true,
        "initial": null
      },
      {
        "name": "event_snapshot",
        "type": "jsonb",
        "required": true,
        "initial": null
      },
      {
        "name": "response_status",
        "type": "smallint",
        "required": true,
        "initial": null
      },
      {
        "name": "response_item",
        "type": "jsonb",
        "required": true,
        "initial": null
      },
      {
        "name": "created_at",
        "type": "timestamp with time zone",
        "required": true,
        "initial": "clock_timestamp()"
      }
    ]
  },
  {
    "statement": "select conname name,pg_get_constraintdef(oid) definition,convalidated validated,condeferrable deferred\n      from pg_constraint where conrelid='content_mutation_receipts.receipts'::regclass",
    "rows": [
      {
        "name": "receipt_action_check",
        "definition": "CHECK ((action = ANY (ARRAY['create'::text, 'publish'::text, 'withdraw'::text])))",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipt_event_check",
        "definition": "CHECK ((((action = 'create'::text) AND (creation_event_id IS NOT NULL) AND (publication_event_id IS NULL) AND (response_status = 201)) OR ((action = ANY (ARRAY['publish'::text, 'withdraw'::text])) AND (creation_event_id IS NULL) AND (publication_event_id IS NOT NULL) AND (response_status = 200))))",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipt_event_snapshot_check",
        "definition": "CHECK (((jsonb_typeof(event_snapshot) = 'object'::text) AND (octet_length((event_snapshot)::text) <= 131072)))",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipt_fingerprint_check",
        "definition": "CHECK (((request_fingerprint ~ '^[a-f0-9]{64}$'::text) AND (event_fingerprint ~ '^[a-f0-9]{64}$'::text)))",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipt_intent_check",
        "definition": "CHECK (((jsonb_typeof(request_intent) = 'object'::text) AND (octet_length((request_intent)::text) <= 131072)))",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipt_response_check",
        "definition": "CHECK (((jsonb_typeof(response_item) = 'object'::text) AND (octet_length((response_item)::text) <= 262144)))",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipts_creation_event_id_fkey",
        "definition": "FOREIGN KEY (creation_event_id) REFERENCES content_creation_events(id) ON DELETE CASCADE",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipts_creation_event_id_key",
        "definition": "UNIQUE (creation_event_id)",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipts_creation_id_fkey",
        "definition": "FOREIGN KEY (creation_id) REFERENCES creation_projects(id) ON DELETE CASCADE",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipts_owner_id_fkey",
        "definition": "FOREIGN KEY (owner_id) REFERENCES profiles(id) ON DELETE CASCADE",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipts_pkey",
        "definition": "PRIMARY KEY (source_event_key)",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipts_publication_event_id_fkey",
        "definition": "FOREIGN KEY (publication_event_id) REFERENCES content_publication_events(id) ON DELETE CASCADE",
        "validated": true,
        "deferred": false
      },
      {
        "name": "receipts_publication_event_id_key",
        "definition": "UNIQUE (publication_event_id)",
        "validated": true,
        "deferred": false
      }
    ]
  },
  {
    "statement": "select tgname name,tgtype type,tgenabled enabled,tgattr::text columns,tgqual::text \"when\",tgfoid::regprocedure::text function\n      from pg_trigger where tgrelid='content_mutation_receipts.receipts'::regclass and not tgisinternal",
    "rows": [
      {
        "name": "receipt_guard",
        "type": 31,
        "enabled": "O",
        "columns": "",
        "when": null,
        "function": "content_mutation_receipts.guard_receipt()"
      }
    ]
  },
  {
    "statement": "select p.prosrc body,l.lanname language,p.prosecdef definer,p.provolatile volatility,p.proconfig config,p.prorettype::regtype::text returns,\n      (p.proowner=(select relowner from pg_class where oid='content_mutation_receipts.receipts'::regclass)\n       and p.proowner=(select relowner from pg_class where oid='content_mutation_receipts.schema_version'::regclass)\n       and p.proowner=(select nspowner from pg_namespace where oid='content_mutation_receipts'::regnamespace)\n       and not exists(select 1 from pg_class c where c.oid in('public.profiles'::regclass,'public.creation_projects'::regclass,'public.content_creation_events'::regclass,'public.content_publication_events'::regclass)\n        and not(r.rolsuper or r.rolbypassrls or c.relowner=p.proowner and not c.relforcerowsecurity))) safe_owner\n      from pg_proc p join pg_language l on l.oid=p.prolang join pg_roles r on r.oid=p.proowner\n      where p.pronamespace='content_mutation_receipts'::regnamespace",
    "rows": [
      {
        "body": "\ndeclare evidence record; current_creation public.creation_projects%rowtype;\nbegin\n if tg_op='UPDATE' then raise exception 'CONTENT_MUTATION_RECEIPT_IMMUTABLE' using errcode='23514'; end if;\n if tg_op='DELETE' then\n  -- Losing only the event must not forget the idempotency key. Parent/account\n  -- erasure retains its existing cascade; RLS-hidden parents are not absent.\n  if pg_trigger_depth()>1 and (\n   not exists(select 1 from public.creation_projects where id=old.creation_id)\n   or not exists(select 1 from public.profiles where id=old.owner_id)) then return old; end if;\n  raise exception 'CONTENT_MUTATION_RECEIPT_IMMUTABLE' using errcode='23514';\n end if;\n if nullif(current_setting('app.account_id',true),'')::uuid is distinct from new.owner_id then\n  raise exception 'CONTENT_MUTATION_RECEIPT_OWNER_INVALID' using errcode='23514'; end if;\n select * into current_creation from public.creation_projects where id=new.creation_id and user_id=new.owner_id;\n if not found or not exists(select 1 from public.profiles where id=new.owner_id and account_status='active') then\n  raise exception 'CONTENT_MUTATION_RECEIPT_OWNER_INVALID' using errcode='23514'; end if;\n if new.action='create' then\n  select creation_id,user_id actor_id,action,source_event_key,request_fingerprint,0 as to_version,'draft'::text as to_status,(to_jsonb(e) || jsonb_build_object('created_at',to_char(e.created_at at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"'))) snapshot\n   into evidence from public.content_creation_events e where id=new.creation_event_id;\n else\n  select creation_id,actor_id,action,source_event_key,request_fingerprint,to_version,to_status,(to_jsonb(e) || jsonb_build_object('created_at',to_char(e.created_at at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"'))) snapshot\n   into evidence from public.content_publication_events e where id=new.publication_event_id and actor_role='consumer';\n end if;\n if not found or evidence.creation_id is distinct from new.creation_id or evidence.actor_id is distinct from new.owner_id\n  or evidence.action is distinct from (case new.action when 'withdraw' then 'delete' else new.action end)\n  or evidence.source_event_key is distinct from new.source_event_key\n  or evidence.request_fingerprint is distinct from new.event_fingerprint\n  or evidence.snapshot is distinct from new.event_snapshot\n  or new.response_item->>'id' is distinct from new.creation_id::text\n  or new.response_item->'publication_version' is distinct from to_jsonb(evidence.to_version)\n  or new.response_item->>'publication_status' is distinct from evidence.to_status\n  or new.response_item->'publication_version' is distinct from to_jsonb(current_creation.publication_version)\n  or new.response_item->>'publication_status' is distinct from current_creation.publication_status\n  or new.response_item->>'creation_status' is distinct from current_creation.status\n  or new.response_item->>'visibility' is distinct from current_creation.visibility\n  or new.response_item->>'moderation_status' is distinct from current_creation.moderation_status\n  or new.response_item->'payload' is distinct from current_creation.payload then\n  raise exception 'CONTENT_MUTATION_RECEIPT_BINDING_INVALID' using errcode='23514'; end if;\n if array(select jsonb_object_keys(new.response_item) order by 1) is distinct from\n  array(select unnest(array['id','product_id','title','body','kind','creation_status','publication_status','moderation_status','visibility',\n   'policy_decision','review_note','publication_version','cover_asset_ref','video_asset_ref','related_product_ids','published_at','created_at','updated_at','payload']) order by 1) then\n  raise exception 'CONTENT_MUTATION_RECEIPT_BINDING_INVALID' using errcode='23514'; end if;\n return new;\nend; ",
        "language": "plpgsql",
        "definer": true,
        "volatility": "v",
        "config": [
          "search_path=pg_catalog, public",
          "row_security=off"
        ],
        "returns": "trigger",
        "safe_owner": true
      }
    ]
  },
  {
    "statement": "select polname name,polcmd command,polpermissive permissive,polroles::text roles,\n      pg_get_expr(polqual,polrelid) expression,pg_get_expr(polwithcheck,polrelid) \"check\" from pg_policy where polrelid='content_mutation_receipts.receipts'::regclass",
    "rows": [
      {
        "name": "receipt_owner",
        "command": "*",
        "permissive": true,
        "roles": "{0}",
        "expression": "(owner_id = (NULLIF(current_setting('app.account_id'::text, true), ''::text))::uuid)",
        "check": null
      }
    ]
  },
  {
    "statement": "select\n      (select count(*)=2 from pg_class where relnamespace='content_mutation_receipts'::regnamespace and relkind in('r','p','v','m','S','f'))\n      and (select relkind='r' and not relrowsecurity and not relhasrules from pg_class where oid='content_mutation_receipts.schema_version'::regclass)\n      and (select relkind='r' and relrowsecurity and not relforcerowsecurity and not relhasrules from pg_class where oid='content_mutation_receipts.receipts'::regclass)\n      and not exists(select 1 from pg_trigger where tgrelid='content_mutation_receipts.schema_version'::regclass and not tgisinternal)\n      and (select count(*)=3 from pg_index where indrelid='content_mutation_receipts.receipts'::regclass)\n      and (select count(*)=1 from pg_index where indrelid='content_mutation_receipts.schema_version'::regclass)\n      and not exists(select 1 from pg_index i where i.indrelid in('content_mutation_receipts.receipts'::regclass,'content_mutation_receipts.schema_version'::regclass)\n       and (not i.indisvalid or not i.indisready or not i.indislive or not i.indisunique or i.indpred is not null or i.indexprs is not null\n        or not exists(select 1 from pg_constraint c where c.conindid=i.indexrelid and c.contype in('p','u')))) valid",
    "rows": [
      {
        "valid": true
      }
    ]
  },
  {
    "statement": "select\n      not exists(select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a\n        where c.relnamespace='content_mutation_receipts'::regnamespace and\n         (a.grantee=0 or a.grantee<>c.relowner and (a.is_grantable or\n          case c.relname when 'receipts' then a.privilege_type not in('SELECT','INSERT') else a.privilege_type<>'SELECT' end)))\n      and not exists(select 1 from pg_attribute col join pg_class c on c.oid=col.attrelid\n        cross join lateral aclexplode(col.attacl) a\n        where c.relnamespace='content_mutation_receipts'::regnamespace and col.attnum>0 and not col.attisdropped and\n         (a.grantee=0 or a.grantee<>c.relowner and (a.is_grantable or\n          case c.relname when 'receipts' then a.privilege_type not in('SELECT','INSERT') else a.privilege_type<>'SELECT' end)))\n      and not exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a\n        where p.pronamespace='content_mutation_receipts'::regnamespace and a.grantee<>p.proowner)\n      and not exists(select 1 from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a\n        where n.oid='content_mutation_receipts'::regnamespace and\n         (a.grantee=0 or a.grantee<>n.nspowner and (a.is_grantable or a.privilege_type<>'USAGE'))) valid",
    "rows": [
      {
        "valid": true
      }
    ]
  }
];
