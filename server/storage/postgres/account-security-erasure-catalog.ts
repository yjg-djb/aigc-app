export const securityErasureSourceCatalog={
  "relations": [
    {
      "force_rls": false,
      "kind": "r",
      "name": "account_security_events",
      "rls": false,
      "schema": "public"
    }
  ],
  "columns": [
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "account_security_events",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "account_security_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "subject_hash",
      "position": 3,
      "relation": "account_security_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "event_type",
      "position": 4,
      "relation": "account_security_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "summary",
      "position": 5,
      "relation": "account_security_events",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 6,
      "relation": "account_security_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    }
  ],
  "constraints": [
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "account_security_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "account_security_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "df1a69021779bcc67957056f03ffe853b563c83c1c1d24c58ff556cf0e913d5f",
      "name": "account_security_events_user_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "account_security_events",
      "schema": "public",
      "type": "f",
      "validated": true
    }
  ],
  "triggers": [],
  "policies": [],
  "incoming": []
} as const;
