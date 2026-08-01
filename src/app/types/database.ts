export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      account_search_history: {
        Row: {
          filters: Json
          id: string
          query_fingerprint: string
          query_text: string
          resource_type: string
          searched_at: string
          user_id: string
        }
        Insert: {
          filters?: Json
          id?: string
          query_fingerprint: string
          query_text: string
          resource_type?: string
          searched_at?: string
          user_id: string
        }
        Update: {
          filters?: Json
          id?: string
          query_fingerprint?: string
          query_text?: string
          resource_type?: string
          searched_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_search_history_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      addresses: {
        Row: {
          city: string
          created_at: string
          detail: string
          district: string
          id: string
          is_default: boolean
          phone: string
          province: string
          recipient: string
          updated_at: string
          user_id: string
        }
        Insert: {
          city?: string
          created_at?: string
          detail: string
          district?: string
          id?: string
          is_default?: boolean
          phone: string
          province?: string
          recipient: string
          updated_at?: string
          user_id: string
        }
        Update: {
          city?: string
          created_at?: string
          detail?: string
          district?: string
          id?: string
          is_default?: boolean
          phone?: string
          province?: string
          recipient?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "addresses_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      after_sale_events: {
        Row: {
          action: string
          actor_id: string | null
          actor_role: string
          created_at: string
          evidence: Json
          from_status: string | null
          id: string
          note: string
          request_id: string
          to_status: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          actor_role: string
          created_at?: string
          evidence?: Json
          from_status?: string | null
          id?: string
          note?: string
          request_id: string
          to_status: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_role?: string
          created_at?: string
          evidence?: Json
          from_status?: string | null
          id?: string
          note?: string
          request_id?: string
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "after_sale_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "after_sale_events_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "after_sale_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      after_sale_requests: {
        Row: {
          approved_amount: number | null
          consumer_evidence: Json
          created_at: string
          fulfillment_id: string
          id: string
          inspected_at: string | null
          inspection_note: string
          merchant_responded_at: string | null
          merchant_response: string
          order_id: string
          order_item_id: string | null
          platform_decided_at: string | null
          platform_decision: string
          reason: string
          reason_code: string
          request_no: string
          request_type: string
          requested_amount: number
          replacement_shipped_at: string | null
          replacement_tracking_carrier: string | null
          replacement_tracking_no: string | null
          response_due_at: string | null
          refund_confirmed_at: string | null
          refund_due_at: string | null
          refund_reference: string | null
          refund_requested_at: string | null
          resolved_at: string | null
          return_address: Json
          return_due_at: string | null
          return_received_at: string | null
          return_shipped_at: string | null
          return_tracking_carrier: string | null
          return_tracking_no: string | null
          status: string
          store_id: string
          updated_at: string
          user_id: string
          version: number
        }
        Insert: {
          approved_amount?: number | null
          consumer_evidence?: Json
          created_at?: string
          fulfillment_id: string
          id?: string
          inspected_at?: string | null
          inspection_note?: string
          merchant_responded_at?: string | null
          merchant_response?: string
          order_id: string
          order_item_id?: string | null
          platform_decided_at?: string | null
          platform_decision?: string
          reason: string
          reason_code?: string
          request_no: string
          request_type: string
          requested_amount: number
          replacement_shipped_at?: string | null
          replacement_tracking_carrier?: string | null
          replacement_tracking_no?: string | null
          response_due_at?: string | null
          refund_confirmed_at?: string | null
          refund_due_at?: string | null
          refund_reference?: string | null
          refund_requested_at?: string | null
          resolved_at?: string | null
          return_address?: Json
          return_due_at?: string | null
          return_received_at?: string | null
          return_shipped_at?: string | null
          return_tracking_carrier?: string | null
          return_tracking_no?: string | null
          status?: string
          store_id: string
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          approved_amount?: number | null
          consumer_evidence?: Json
          created_at?: string
          fulfillment_id?: string
          id?: string
          inspected_at?: string | null
          inspection_note?: string
          merchant_responded_at?: string | null
          merchant_response?: string
          order_id?: string
          order_item_id?: string | null
          platform_decided_at?: string | null
          platform_decision?: string
          reason?: string
          reason_code?: string
          request_no?: string
          request_type?: string
          requested_amount?: number
          replacement_shipped_at?: string | null
          replacement_tracking_carrier?: string | null
          replacement_tracking_no?: string | null
          response_due_at?: string | null
          refund_confirmed_at?: string | null
          refund_due_at?: string | null
          refund_reference?: string | null
          refund_requested_at?: string | null
          resolved_at?: string | null
          return_address?: Json
          return_due_at?: string | null
          return_received_at?: string | null
          return_shipped_at?: string | null
          return_tracking_carrier?: string | null
          return_tracking_no?: string | null
          status?: string
          store_id?: string
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "after_sale_requests_fulfillment_id_fkey"
            columns: ["fulfillment_id"]
            isOneToOne: false
            referencedRelation: "order_fulfillments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "after_sale_requests_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "after_sale_requests_order_item_id_fkey"
            columns: ["order_item_id"]
            isOneToOne: false
            referencedRelation: "order_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "after_sale_requests_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "after_sale_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_content_safety_events: {
        Row: {
          categories: string[]
          created_at: string
          decision: string
          deployment_scope: string
          enforcement_mode: string
          id: string
          input_fingerprint: string
          metadata: Json
          policy_version: string
          request_id: string
          request_type: string
          rule_ids: string[]
          stage: string
          user_id: string | null
        }
        Insert: {
          categories?: string[]
          created_at?: string
          decision: string
          deployment_scope?: string
          enforcement_mode: string
          id?: string
          input_fingerprint: string
          metadata?: Json
          policy_version: string
          request_id: string
          request_type: string
          rule_ids?: string[]
          stage: string
          user_id?: string | null
        }
        Update: {
          categories?: string[]
          created_at?: string
          decision?: string
          deployment_scope?: string
          enforcement_mode?: string
          id?: string
          input_fingerprint?: string
          metadata?: Json
          policy_version?: string
          request_id?: string
          request_type?: string
          rule_ids?: string[]
          stage?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_content_safety_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_generation_admissions: {
        Row: {
          created_at: string
          deployment_scope: string
          generation_id: string
          id: string
          request_kind: string
          user_id: string
        }
        Insert: {
          created_at?: string
          deployment_scope?: string
          generation_id: string
          id?: string
          request_kind: string
          user_id: string
        }
        Update: {
          created_at?: string
          deployment_scope?: string
          generation_id?: string
          id?: string
          request_kind?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_generation_admissions_generation_id_fkey"
            columns: ["generation_id"]
            isOneToOne: false
            referencedRelation: "generation_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_generation_admissions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_manual_tasks: {
        Row: {
          assigned_to: string | null
          created_at: string
          deployment_scope: string
          generation_id: string | null
          id: string
          priority: string
          reason: string
          resolution: string | null
          resolved_at: string | null
          safety_event_id: string | null
          source_event_key: string
          source_id: string
          source_type: string
          status: string
          task_type: string
          title: string
          updated_at: string
          user_id: string | null
        }
        Insert: {
          assigned_to?: string | null
          created_at?: string
          deployment_scope?: string
          generation_id?: string | null
          id?: string
          priority?: string
          reason?: string
          resolution?: string | null
          resolved_at?: string | null
          safety_event_id?: string | null
          source_event_key: string
          source_id: string
          source_type: string
          status?: string
          task_type: string
          title: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          assigned_to?: string | null
          created_at?: string
          deployment_scope?: string
          generation_id?: string | null
          id?: string
          priority?: string
          reason?: string
          resolution?: string | null
          resolved_at?: string | null
          safety_event_id?: string | null
          source_event_key?: string
          source_id?: string
          source_type?: string
          status?: string
          task_type?: string
          title?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          { foreignKeyName: "ai_manual_tasks_assigned_to_fkey"; columns: ["assigned_to"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "ai_manual_tasks_generation_id_fkey"; columns: ["generation_id"]; isOneToOne: false; referencedRelation: "generation_jobs"; referencedColumns: ["id"] },
          { foreignKeyName: "ai_manual_tasks_safety_event_id_fkey"; columns: ["safety_event_id"]; isOneToOne: false; referencedRelation: "ai_content_safety_events"; referencedColumns: ["id"] },
          { foreignKeyName: "ai_manual_tasks_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ]
      }
      ai_operations_events: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          deployment_scope: string
          from_status: string | null
          id: string
          metadata: Json
          reason: string
          source_event_key: string
          task_id: string
          to_status: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          deployment_scope: string
          from_status?: string | null
          id?: string
          metadata?: Json
          reason?: string
          source_event_key: string
          task_id: string
          to_status: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          deployment_scope?: string
          from_status?: string | null
          id?: string
          metadata?: Json
          reason?: string
          source_event_key?: string
          task_id?: string
          to_status?: string
        }
        Relationships: [
          { foreignKeyName: "ai_operations_events_actor_id_fkey"; columns: ["actor_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "ai_operations_events_task_id_fkey"; columns: ["task_id"]; isOneToOne: false; referencedRelation: "ai_manual_tasks"; referencedColumns: ["id"] },
        ]
      }
      ai_worker_heartbeats: {
        Row: {
          current_job_id: string | null
          deployment_scope: string
          failed_count: number
          heartbeat_at: string
          last_error_at: string | null
          last_job_at: string | null
          processed_count: number
          release_sha: string | null
          runtime_name: string
          started_at: string
          status: string
          updated_at: string
          worker_id: string
        }
        Insert: {
          current_job_id?: string | null
          deployment_scope?: string
          failed_count?: number
          heartbeat_at?: string
          last_error_at?: string | null
          last_job_at?: string | null
          processed_count?: number
          release_sha?: string | null
          runtime_name: string
          started_at: string
          status?: string
          updated_at?: string
          worker_id: string
        }
        Update: {
          current_job_id?: string | null
          deployment_scope?: string
          failed_count?: number
          heartbeat_at?: string
          last_error_at?: string | null
          last_job_at?: string | null
          processed_count?: number
          release_sha?: string | null
          runtime_name?: string
          started_at?: string
          status?: string
          updated_at?: string
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_worker_heartbeats_current_job_id_fkey"
            columns: ["current_job_id"]
            isOneToOne: false
            referencedRelation: "generation_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_registry: {
        Row: {
          aliases: string[]
          created_at: string
          created_by: string | null
          id: string
          logo_url: string | null
          name: string
          normalized_name: string
          owner_entity_name: string
          owner_store_id: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          updated_at: string
          verification_note: string | null
        }
        Insert: {
          aliases?: string[]
          created_at?: string
          created_by?: string | null
          id?: string
          logo_url?: string | null
          name: string
          normalized_name: string
          owner_entity_name: string
          owner_store_id: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          verification_note?: string | null
        }
        Update: {
          aliases?: string[]
          created_at?: string
          created_by?: string | null
          id?: string
          logo_url?: string | null
          name?: string
          normalized_name?: string
          owner_entity_name?: string
          owner_store_id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          verification_note?: string | null
        }
        Relationships: []
      }
      ip_license_grants: {
        Row: {
          brand_id: string | null
          category_ids: string[]
          channels: string[]
          created_at: string
          created_by: string | null
          evidence_object_path: string | null
          expires_at: string
          id: string
          ip_name: string
          license_reference: string
          licensee_store_id: string
          licensor_name: string
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          starts_at: string
          status: string
          territories: string[]
          updated_at: string
        }
        Insert: {
          brand_id?: string | null
          category_ids?: string[]
          channels?: string[]
          created_at?: string
          created_by?: string | null
          evidence_object_path?: string | null
          expires_at: string
          id?: string
          ip_name: string
          license_reference: string
          licensee_store_id: string
          licensor_name: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          starts_at: string
          status?: string
          territories?: string[]
          updated_at?: string
        }
        Update: {
          brand_id?: string | null
          category_ids?: string[]
          channels?: string[]
          created_at?: string
          created_by?: string | null
          evidence_object_path?: string | null
          expires_at?: string
          id?: string
          ip_name?: string
          license_reference?: string
          licensee_store_id?: string
          licensor_name?: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          starts_at?: string
          status?: string
          territories?: string[]
          updated_at?: string
        }
        Relationships: []
      }
      policy_governance_events: {
        Row: {
          action: string
          actor_id: string | null
          after_state: Json
          before_state: Json
          created_at: string
          from_status: string | null
          id: string
          reason: string
          resource_id: string
          resource_type: string
          source_event_key: string
          to_status: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          after_state?: Json
          before_state?: Json
          created_at?: string
          from_status?: string | null
          id?: string
          reason: string
          resource_id: string
          resource_type: string
          source_event_key: string
          to_status?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          after_state?: Json
          before_state?: Json
          created_at?: string
          from_status?: string | null
          id?: string
          reason?: string
          resource_id?: string
          resource_type?: string
          source_event_key?: string
          to_status?: string | null
        }
        Relationships: []
      }
      sensitive_term_rules: {
        Row: {
          created_at: string
          created_by: string | null
          decision: string
          id: string
          match_mode: string
          normalized_term: string
          note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          scopes: string[]
          status: string
          term: string
          updated_at: string
          version: number
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          decision: string
          id?: string
          match_mode?: string
          normalized_term: string
          note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          scopes: string[]
          status?: string
          term: string
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          decision?: string
          id?: string
          match_mode?: string
          normalized_term?: string
          note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          scopes?: string[]
          status?: string
          term?: string
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      cart_items: {
        Row: {
          created_at: string
          customization: Json
          id: string
          product_id: string
          quantity: number
          updated_at: string
          user_id: string
          variant_id: string | null
        }
        Insert: {
          created_at?: string
          customization?: Json
          id?: string
          product_id: string
          quantity?: number
          updated_at?: string
          user_id: string
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          customization?: Json
          id?: string
          product_id?: string
          quantity?: number
          updated_at?: string
          user_id?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cart_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cart_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cart_items_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      category_attributes: {
        Row: {
          applies_to_descendants: boolean
          category_id: string
          created_at: string
          id: string
          key: string
          label: string
          layer: string
          options: Json
          required: boolean
          sort_order: number
          status: string
          unit: string | null
          updated_at: string
          value_type: string
        }
        Insert: {
          applies_to_descendants?: boolean
          category_id: string
          created_at?: string
          id?: string
          key: string
          label: string
          layer: string
          options?: Json
          required?: boolean
          sort_order?: number
          status?: string
          unit?: string | null
          updated_at?: string
          value_type?: string
        }
        Update: {
          applies_to_descendants?: boolean
          category_id?: string
          created_at?: string
          id?: string
          key?: string
          label?: string
          layer?: string
          options?: Json
          required?: boolean
          sort_order?: number
          status?: string
          unit?: string | null
          updated_at?: string
          value_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "category_attributes_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "product_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      content_comments: {
        Row: {
          body: string
          created_at: string
          creation_id: string
          deleted_at: string | null
          id: string
          moderated_at: string | null
          moderated_by: string | null
          moderation_reason: string | null
          moderation_status: string
          parent_id: string | null
          policy_decision: string | null
          policy_matched_count: number
          policy_rule_ids: string[]
          policy_rule_ids_truncated: boolean
          policy_version: string | null
          source_event_key: string | null
          status: string
          updated_at: string
          user_id: string | null
        }
        Insert: {
          body: string
          created_at?: string
          creation_id: string
          deleted_at?: string | null
          id?: string
          moderated_at?: string | null
          moderated_by?: string | null
          moderation_reason?: string | null
          moderation_status?: string
          parent_id?: string | null
          policy_decision?: string | null
          policy_matched_count?: number
          policy_rule_ids?: string[]
          policy_rule_ids_truncated?: boolean
          policy_version?: string | null
          source_event_key?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          body?: string
          created_at?: string
          creation_id?: string
          deleted_at?: string | null
          id?: string
          moderated_at?: string | null
          moderated_by?: string | null
          moderation_reason?: string | null
          moderation_status?: string
          parent_id?: string | null
          policy_decision?: string | null
          policy_matched_count?: number
          policy_rule_ids?: string[]
          policy_rule_ids_truncated?: boolean
          policy_version?: string | null
          source_event_key?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          { foreignKeyName: "content_comments_creation_id_fkey"; columns: ["creation_id"]; isOneToOne: false; referencedRelation: "creation_projects"; referencedColumns: ["id"] },
          { foreignKeyName: "content_comments_parent_id_fkey"; columns: ["parent_id"]; isOneToOne: false; referencedRelation: "content_comments"; referencedColumns: ["id"] },
          { foreignKeyName: "content_comments_moderated_by_fkey"; columns: ["moderated_by"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "content_comments_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ]
      }
      content_follows: {
        Row: { created_at: string; creator_id: string; follower_id: string; updated_at: string }
        Insert: { created_at?: string; creator_id: string; follower_id: string; updated_at?: string }
        Update: { created_at?: string; creator_id?: string; follower_id?: string; updated_at?: string }
        Relationships: [
          { foreignKeyName: "content_follows_creator_id_fkey"; columns: ["creator_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "content_follows_follower_id_fkey"; columns: ["follower_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ]
      }
      content_interaction_events: {
        Row: { action: string; created_at: string; creation_id: string | null; id: string; metadata: Json; request_fingerprint: string; source_event_key: string; target_user_id: string | null; user_id: string | null }
        Insert: { action: string; created_at?: string; creation_id?: string | null; id?: string; metadata?: Json; request_fingerprint: string; source_event_key: string; target_user_id?: string | null; user_id?: string | null }
        Update: { action?: string; created_at?: string; creation_id?: string | null; id?: string; metadata?: Json; request_fingerprint?: string; source_event_key?: string; target_user_id?: string | null; user_id?: string | null }
        Relationships: [
          { foreignKeyName: "content_interaction_events_creation_id_fkey"; columns: ["creation_id"]; isOneToOne: false; referencedRelation: "creation_projects"; referencedColumns: ["id"] },
          { foreignKeyName: "content_interaction_events_target_user_id_fkey"; columns: ["target_user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "content_interaction_events_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ]
      }
      content_reactions: {
        Row: { created_at: string; creation_id: string; reaction_kind: string; user_id: string }
        Insert: { created_at?: string; creation_id: string; reaction_kind: string; user_id: string }
        Update: { created_at?: string; creation_id?: string; reaction_kind?: string; user_id?: string }
        Relationships: [
          { foreignKeyName: "content_reactions_creation_id_fkey"; columns: ["creation_id"]; isOneToOne: false; referencedRelation: "creation_projects"; referencedColumns: ["id"] },
          { foreignKeyName: "content_reactions_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ]
      }
      content_share_events: {
        Row: { channel: string; created_at: string; creation_id: string; id: string; request_fingerprint: string; source_event_key: string; user_id: string | null }
        Insert: { channel: string; created_at?: string; creation_id: string; id?: string; request_fingerprint: string; source_event_key: string; user_id?: string | null }
        Update: { channel?: string; created_at?: string; creation_id?: string; id?: string; request_fingerprint?: string; source_event_key?: string; user_id?: string | null }
        Relationships: [
          { foreignKeyName: "content_share_events_creation_id_fkey"; columns: ["creation_id"]; isOneToOne: false; referencedRelation: "creation_projects"; referencedColumns: ["id"] },
          { foreignKeyName: "content_share_events_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ]
      }
      content_moderation_appeals: {
        Row: { created_at: string; id: string; reason: string; resolution_note: string | null; resource_id: string; resource_type: string; reviewed_at: string | null; reviewed_by: string | null; source_event_key: string; status: string; submitted_by: string | null; updated_at: string }
        Insert: { created_at?: string; id?: string; reason: string; resolution_note?: string | null; resource_id: string; resource_type: string; reviewed_at?: string | null; reviewed_by?: string | null; source_event_key: string; status?: string; submitted_by?: string | null; updated_at?: string }
        Update: { created_at?: string; id?: string; reason?: string; resolution_note?: string | null; resource_id?: string; resource_type?: string; reviewed_at?: string | null; reviewed_by?: string | null; source_event_key?: string; status?: string; submitted_by?: string | null; updated_at?: string }
        Relationships: [
          { foreignKeyName: "content_moderation_appeals_reviewed_by_fkey"; columns: ["reviewed_by"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "content_moderation_appeals_submitted_by_fkey"; columns: ["submitted_by"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ]
      }
      content_moderation_events: {
        Row: { action: string; actor_id: string | null; actor_role: string; appeal_id: string | null; created_at: string; from_status: string; id: string; metadata: Json; reason: string; report_id: string | null; resource_id: string; resource_type: string; source_event_key: string; to_status: string }
        Insert: { action: string; actor_id?: string | null; actor_role: string; appeal_id?: string | null; created_at?: string; from_status: string; id?: string; metadata?: Json; reason?: string; report_id?: string | null; resource_id: string; resource_type: string; source_event_key: string; to_status: string }
        Update: { action?: string; actor_id?: string | null; actor_role?: string; appeal_id?: string | null; created_at?: string; from_status?: string; id?: string; metadata?: Json; reason?: string; report_id?: string | null; resource_id?: string; resource_type?: string; source_event_key?: string; to_status?: string }
        Relationships: [
          { foreignKeyName: "content_moderation_events_actor_id_fkey"; columns: ["actor_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "content_moderation_events_appeal_id_fkey"; columns: ["appeal_id"]; isOneToOne: false; referencedRelation: "content_moderation_appeals"; referencedColumns: ["id"] },
          { foreignKeyName: "content_moderation_events_report_id_fkey"; columns: ["report_id"]; isOneToOne: false; referencedRelation: "content_reports"; referencedColumns: ["id"] },
        ]
      }
      content_publication_appeals: {
        Row: {
          created_at: string
          creation_id: string
          id: string
          publication_version: number
          reason: string
          request_fingerprint: string
          resolution_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          source_event_key: string
          status: string
          submitted_by: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          creation_id: string
          id?: string
          publication_version: number
          reason: string
          request_fingerprint: string
          resolution_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_event_key: string
          status?: string
          submitted_by?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          creation_id?: string
          id?: string
          publication_version?: number
          reason?: string
          request_fingerprint?: string
          resolution_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_event_key?: string
          status?: string
          submitted_by?: string | null
          updated_at?: string
        }
        Relationships: [
          { foreignKeyName: "content_publication_appeals_creation_id_fkey"; columns: ["creation_id"]; isOneToOne: false; referencedRelation: "creation_projects"; referencedColumns: ["id"] },
          { foreignKeyName: "content_publication_appeals_reviewed_by_fkey"; columns: ["reviewed_by"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "content_publication_appeals_submitted_by_fkey"; columns: ["submitted_by"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ]
      }
      content_publication_events: {
        Row: {
          action: string
          actor_id: string | null
          actor_role: string
          created_at: string
          creation_id: string
          from_status: string
          from_version: number
          id: string
          metadata: Json
          policy_decision: string | null
          policy_matched_count: number
          policy_rule_ids: string[]
          policy_rule_ids_truncated: boolean
          policy_version: string | null
          reason: string
          source_event_key: string
          to_status: string
          to_version: number
        }
        Insert: {
          action: string
          actor_id?: string | null
          actor_role: string
          created_at?: string
          creation_id: string
          from_status: string
          from_version: number
          id?: string
          metadata?: Json
          policy_decision?: string | null
          policy_matched_count?: number
          policy_rule_ids?: string[]
          policy_rule_ids_truncated?: boolean
          policy_version?: string | null
          reason?: string
          source_event_key: string
          to_status: string
          to_version: number
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_role?: string
          created_at?: string
          creation_id?: string
          from_status?: string
          from_version?: number
          id?: string
          metadata?: Json
          policy_decision?: string | null
          policy_matched_count?: number
          policy_rule_ids?: string[]
          policy_rule_ids_truncated?: boolean
          policy_version?: string | null
          reason?: string
          source_event_key?: string
          to_status?: string
          to_version?: number
        }
        Relationships: [
          { foreignKeyName: "content_publication_events_actor_id_fkey"; columns: ["actor_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "content_publication_events_creation_id_fkey"; columns: ["creation_id"]; isOneToOne: false; referencedRelation: "creation_projects"; referencedColumns: ["id"] },
        ]
      }
      content_reports: {
        Row: { assigned_to: string | null; category: string; created_at: string; details: string; id: string; reporter_id: string | null; request_fingerprint: string; resolution: string | null; resolved_at: string | null; resource_id: string; resource_type: string; source_event_key: string; status: string; updated_at: string }
        Insert: { assigned_to?: string | null; category: string; created_at?: string; details?: string; id?: string; reporter_id?: string | null; request_fingerprint: string; resolution?: string | null; resolved_at?: string | null; resource_id: string; resource_type: string; source_event_key: string; status?: string; updated_at?: string }
        Update: { assigned_to?: string | null; category?: string; created_at?: string; details?: string; id?: string; reporter_id?: string | null; request_fingerprint?: string; resolution?: string | null; resolved_at?: string | null; resource_id?: string; resource_type?: string; source_event_key?: string; status?: string; updated_at?: string }
        Relationships: [
          { foreignKeyName: "content_reports_assigned_to_fkey"; columns: ["assigned_to"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "content_reports_reporter_id_fkey"; columns: ["reporter_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ]
      }
      creation_assets: {
        Row: {
          asset_type: string
          created_at: string
          id: string
          metadata: Json
          project_id: string | null
          url: string
        }
        Insert: {
          asset_type: string
          created_at?: string
          id?: string
          metadata?: Json
          project_id?: string | null
          url: string
        }
        Update: {
          asset_type?: string
          created_at?: string
          id?: string
          metadata?: Json
          project_id?: string | null
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "creation_assets_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "creation_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      creation_projects: {
        Row: {
          content_kind: string | null
          cover_asset_ref: string | null
          created_at: string
          deleted_at: string | null
          id: string
          moderated_at: string | null
          moderated_by: string | null
          moderation_reason: string | null
          moderation_status: string
          payload: Json
          product_id: string | null
          public_body: string | null
          public_title: string | null
          publication_policy_decision: string
          publication_policy_matched_count: number
          publication_policy_rule_ids: string[]
          publication_policy_rule_ids_truncated: boolean
          publication_policy_version: string | null
          publication_review_note: string | null
          publication_reviewed_at: string | null
          publication_reviewed_by: string | null
          publication_status: string
          publication_version: number
          published_at: string | null
          related_product_ids: string[]
          status: string
          title: string | null
          updated_at: string
          user_id: string | null
          video_asset_ref: string | null
          visibility: string
        }
        Insert: {
          content_kind?: string | null
          cover_asset_ref?: string | null
          created_at?: string
          deleted_at?: string | null
          id?: string
          moderated_at?: string | null
          moderated_by?: string | null
          moderation_reason?: string | null
          moderation_status?: string
          payload?: Json
          product_id?: string | null
          public_body?: string | null
          public_title?: string | null
          publication_policy_decision?: string
          publication_policy_matched_count?: number
          publication_policy_rule_ids?: string[]
          publication_policy_rule_ids_truncated?: boolean
          publication_policy_version?: string | null
          publication_review_note?: string | null
          publication_reviewed_at?: string | null
          publication_reviewed_by?: string | null
          publication_status?: string
          publication_version?: number
          published_at?: string | null
          related_product_ids?: string[]
          status?: string
          title?: string | null
          updated_at?: string
          user_id?: string | null
          video_asset_ref?: string | null
          visibility?: string
        }
        Update: {
          content_kind?: string | null
          cover_asset_ref?: string | null
          created_at?: string
          deleted_at?: string | null
          id?: string
          moderated_at?: string | null
          moderated_by?: string | null
          moderation_reason?: string | null
          moderation_status?: string
          payload?: Json
          product_id?: string | null
          public_body?: string | null
          public_title?: string | null
          publication_policy_decision?: string
          publication_policy_matched_count?: number
          publication_policy_rule_ids?: string[]
          publication_policy_rule_ids_truncated?: boolean
          publication_policy_version?: string | null
          publication_review_note?: string | null
          publication_reviewed_at?: string | null
          publication_reviewed_by?: string | null
          publication_status?: string
          publication_version?: number
          published_at?: string | null
          related_product_ids?: string[]
          status?: string
          title?: string | null
          updated_at?: string
          user_id?: string | null
          video_asset_ref?: string | null
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "creation_projects_moderated_by_fkey"
            columns: ["moderated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creation_projects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creation_projects_publication_reviewed_by_fkey"
            columns: ["publication_reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creation_projects_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      design_sessions: {
        Row: {
          ai_strategy: Json
          completed_at: string | null
          created_at: string
          current_stage: string
          design_intent: Json
          final_design: Json
          id: string
          input: Json
          manufacturing_profile_id: string | null
          manufacturing_validation: Json
          status: string
          template_id: string | null
          template_match: Json
          template_snapshot: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          ai_strategy?: Json
          completed_at?: string | null
          created_at?: string
          current_stage?: string
          design_intent?: Json
          final_design?: Json
          id?: string
          input?: Json
          manufacturing_profile_id?: string | null
          manufacturing_validation?: Json
          status?: string
          template_id?: string | null
          template_match?: Json
          template_snapshot?: Json
          updated_at?: string
          user_id: string
        }
        Update: {
          ai_strategy?: Json
          completed_at?: string | null
          created_at?: string
          current_stage?: string
          design_intent?: Json
          final_design?: Json
          id?: string
          input?: Json
          manufacturing_profile_id?: string | null
          manufacturing_validation?: Json
          status?: string
          template_id?: string | null
          template_match?: Json
          template_snapshot?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "design_sessions_manufacturing_profile_id_fkey"
            columns: ["manufacturing_profile_id"]
            isOneToOne: false
            referencedRelation: "manufacturing_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "design_sessions_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "product_templates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "design_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      display_generation_sessions: {
        Row: {
          completed_at: string | null
          created_at: string
          expires_at: string
          generation_ids: Json
          id: string
          product_type: string
          scene_preset: string
          status: string
          subject_kind: string
          title: string
          updated_at: string
          user_id: string
          work_key: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          expires_at?: string
          generation_ids?: Json
          id?: string
          product_type: string
          scene_preset?: string
          status?: string
          subject_kind: string
          title: string
          updated_at?: string
          user_id: string
          work_key: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          expires_at?: string
          generation_ids?: Json
          id?: string
          product_type?: string
          scene_preset?: string
          status?: string
          subject_kind?: string
          title?: string
          updated_at?: string
          user_id?: string
          work_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "display_generation_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      display_scenes: {
        Row: {
          created_at: string
          id: string
          image_url: string
          input: Json
          mode: string
          model: string
          project_id: string | null
          prompt: string
          status: string
          title: string | null
          user_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          image_url: string
          input?: Json
          mode?: string
          model: string
          project_id?: string | null
          prompt: string
          status?: string
          title?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          image_url?: string
          input?: Json
          mode?: string
          model?: string
          project_id?: string | null
          prompt?: string
          status?: string
          title?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "display_scenes_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "creation_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "display_scenes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversion_funnel_events: {
        Row: {
          deployment_scope: string
          event_name: string
          id: number
          quantity: number
          received_at: string
          release_sha: string | null
          route_group: string
          schema_version: number
          source_event_hash: string | null
          source_group: string
          trust_level: string
        }
        Insert: {
          deployment_scope: string
          event_name: string
          id?: number
          quantity?: number
          received_at?: string
          release_sha?: string | null
          route_group: string
          schema_version?: number
          source_event_hash?: string | null
          source_group: string
          trust_level: string
        }
        Update: {
          deployment_scope?: string
          event_name?: string
          id?: number
          quantity?: number
          received_at?: string
          release_sha?: string | null
          route_group?: string
          schema_version?: number
          source_event_hash?: string | null
          source_group?: string
          trust_level?: string
        }
        Relationships: []
      }
      experience_metric_events: {
        Row: {
          api_surface: string | null
          deployment_scope: string
          id: number
          metric_name: string
          metric_value: number
          outcome: string | null
          rating: string
          received_at: string
          release_sha: string | null
          request_id: string | null
          route_group: string
          schema_version: number
        }
        Insert: {
          api_surface?: string | null
          deployment_scope: string
          id?: number
          metric_name: string
          metric_value: number
          outcome?: string | null
          rating: string
          received_at?: string
          release_sha?: string | null
          request_id?: string | null
          route_group: string
          schema_version?: number
        }
        Update: {
          api_surface?: string | null
          deployment_scope?: string
          id?: number
          metric_name?: string
          metric_value?: number
          outcome?: string | null
          rating?: string
          received_at?: string
          release_sha?: string | null
          request_id?: string | null
          route_group?: string
          schema_version?: number
        }
        Relationships: []
      }
      favorites: {
        Row: {
          created_at: string
          product_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          product_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          product_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "favorites_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "favorites_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      generation_cost_events: {
        Row: {
          attempt_count: number
          completed_at: string | null
          currency: string
          deployment_scope: string
          estimated_cost_micros: number
          generation_id: string
          id: string
          metadata: Json
          model: string
          provider: string
          provider_invoked: boolean
          provider_request_id: string | null
          started_at: string
          status: string
          updated_at: string
          user_id: string | null
        }
        Insert: {
          attempt_count: number
          completed_at?: string | null
          currency?: string
          deployment_scope?: string
          estimated_cost_micros?: number
          generation_id: string
          id?: string
          metadata?: Json
          model: string
          provider: string
          provider_invoked?: boolean
          provider_request_id?: string | null
          started_at?: string
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          attempt_count?: number
          completed_at?: string | null
          currency?: string
          deployment_scope?: string
          estimated_cost_micros?: number
          generation_id?: string
          id?: string
          metadata?: Json
          model?: string
          provider?: string
          provider_invoked?: boolean
          provider_request_id?: string | null
          started_at?: string
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "generation_cost_events_generation_id_fkey"
            columns: ["generation_id"]
            isOneToOne: false
            referencedRelation: "generation_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "generation_cost_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      generation_jobs: {
        Row: {
          attempt_count: number
          cancel_requested_at: string | null
          completed_at: string | null
          created_at: string
          deployment_scope: string
          error_message: string | null
          id: string
          image_url: string | null
          input: Json
          mode: string
          model: string
          project_id: string | null
          prompt: string
          started_at: string | null
          status: string
          updated_at: string
          user_id: string | null
        }
        Insert: {
          attempt_count?: number
          cancel_requested_at?: string | null
          completed_at?: string | null
          created_at?: string
          deployment_scope?: string
          error_message?: string | null
          id?: string
          image_url?: string | null
          input?: Json
          mode?: string
          model: string
          project_id?: string | null
          prompt: string
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          attempt_count?: number
          cancel_requested_at?: string | null
          completed_at?: string | null
          created_at?: string
          deployment_scope?: string
          error_message?: string | null
          id?: string
          image_url?: string | null
          input?: Json
          mode?: string
          model?: string
          project_id?: string | null
          prompt?: string
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "generation_jobs_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "creation_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "generation_jobs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      manufacturing_profiles: {
        Row: {
          created_at: string
          equipment: Json
          id: string
          limitations: Json
          materials: Json
          process: Json
          quality_checks: Json
          shop_id: string
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          equipment?: Json
          id?: string
          limitations?: Json
          materials?: Json
          process?: Json
          quality_checks?: Json
          shop_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          equipment?: Json
          id?: string
          limitations?: Json
          materials?: Json
          process?: Json
          quality_checks?: Json
          shop_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "manufacturing_profiles_shop_id_fkey"
            columns: ["shop_id"]
            isOneToOne: true
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string
          category: string
          created_at: string
          data: Json
          id: string
          is_read: boolean
          read_at: string | null
          source_event_key: string | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          body?: string
          category?: string
          created_at?: string
          data?: Json
          id?: string
          is_read?: boolean
          read_at?: string | null
          source_event_key?: string | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          body?: string
          category?: string
          created_at?: string
          data?: Json
          id?: string
          is_read?: boolean
          read_at?: string | null
          source_event_key?: string | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      discovery_search_events: {
        Row: {
          created_at: string
          id: string
          latency_bucket: string
          outcome: string
          query_fingerprint: string
          query_length: number
          resource_type: string
          result_count: number
        }
        Insert: {
          created_at?: string
          id?: string
          latency_bucket: string
          outcome: string
          query_fingerprint: string
          query_length: number
          resource_type: string
          result_count: number
        }
        Update: {
          created_at?: string
          id?: string
          latency_bucket?: string
          outcome?: string
          query_fingerprint?: string
          query_length?: number
          resource_type?: string
          result_count?: number
        }
        Relationships: []
      }
      notification_preferences: {
        Row: {
          created_at: string
          follow_enabled: boolean
          include_message_preview: boolean
          interaction_enabled: boolean
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          follow_enabled?: boolean
          include_message_preview?: boolean
          interaction_enabled?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          follow_enabled?: boolean
          include_message_preview?: boolean
          interaction_enabled?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fulfillment_notes: {
        Row: {
          actor_id: string | null
          actor_role: string
          audience: string
          body: string
          created_at: string
          fulfillment_id: string
          id: string
          order_id: string
          source_event_key: string
          store_id: string
        }
        Insert: {
          actor_id?: string | null
          actor_role: string
          audience: string
          body: string
          created_at?: string
          fulfillment_id: string
          id?: string
          order_id: string
          source_event_key: string
          store_id: string
        }
        Update: {
          actor_id?: string | null
          actor_role?: string
          audience?: string
          body?: string
          created_at?: string
          fulfillment_id?: string
          id?: string
          order_id?: string
          source_event_key?: string
          store_id?: string
        }
        Relationships: [
          { foreignKeyName: "fulfillment_notes_fulfillment_id_fkey"; columns: ["fulfillment_id"]; isOneToOne: false; referencedRelation: "order_fulfillments"; referencedColumns: ["id"] },
          { foreignKeyName: "fulfillment_notes_order_id_fkey"; columns: ["order_id"]; isOneToOne: false; referencedRelation: "orders"; referencedColumns: ["id"] },
          { foreignKeyName: "fulfillment_notes_store_id_fkey"; columns: ["store_id"]; isOneToOne: false; referencedRelation: "stores"; referencedColumns: ["id"] },
        ]
      }
      fulfillment_production_events: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          from_stage: string
          from_status: string
          fulfillment_id: string
          id: string
          metadata: Json
          order_id: string
          source_event_key: string
          store_id: string
          to_stage: string
          to_status: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          from_stage: string
          from_status: string
          fulfillment_id: string
          id?: string
          metadata?: Json
          order_id: string
          source_event_key: string
          store_id: string
          to_stage: string
          to_status: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          from_stage?: string
          from_status?: string
          fulfillment_id?: string
          id?: string
          metadata?: Json
          order_id?: string
          source_event_key?: string
          store_id?: string
          to_stage?: string
          to_status?: string
        }
        Relationships: [
          { foreignKeyName: "fulfillment_production_events_fulfillment_id_fkey"; columns: ["fulfillment_id"]; isOneToOne: false; referencedRelation: "order_fulfillments"; referencedColumns: ["id"] },
          { foreignKeyName: "fulfillment_production_events_order_id_fkey"; columns: ["order_id"]; isOneToOne: false; referencedRelation: "orders"; referencedColumns: ["id"] },
          { foreignKeyName: "fulfillment_production_events_store_id_fkey"; columns: ["store_id"]; isOneToOne: false; referencedRelation: "stores"; referencedColumns: ["id"] },
        ]
      }
      merchant_fulfillment_task_items: {
        Row: {
          completed_at: string | null
          created_at: string
          error_code: string | null
          error_message: string | null
          from_stage: string | null
          fulfillment_id: string
          id: string
          order_no: string
          result: Json
          status: string
          task_id: string
          to_stage: string | null
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          error_code?: string | null
          error_message?: string | null
          from_stage?: string | null
          fulfillment_id: string
          id?: string
          order_no: string
          result?: Json
          status?: string
          task_id: string
          to_stage?: string | null
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          error_code?: string | null
          error_message?: string | null
          from_stage?: string | null
          fulfillment_id?: string
          id?: string
          order_no?: string
          result?: Json
          status?: string
          task_id?: string
          to_stage?: string | null
        }
        Relationships: [
          { foreignKeyName: "merchant_fulfillment_task_items_task_id_fkey"; columns: ["task_id"]; isOneToOne: false; referencedRelation: "merchant_fulfillment_tasks"; referencedColumns: ["id"] },
          { foreignKeyName: "merchant_fulfillment_task_items_fulfillment_id_fkey"; columns: ["fulfillment_id"]; isOneToOne: false; referencedRelation: "order_fulfillments"; referencedColumns: ["id"] },
        ]
      }
      merchant_fulfillment_tasks: {
        Row: {
          action: string
          completed_at: string | null
          created_at: string
          created_by: string | null
          failed_items: number
          id: string
          idempotency_key: string
          input: Json
          request_fingerprint: string
          status: string
          store_id: string
          succeeded_items: number
          task_no: string
          total_items: number
        }
        Insert: {
          action: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          failed_items?: number
          id?: string
          idempotency_key: string
          input?: Json
          request_fingerprint: string
          status?: string
          store_id: string
          succeeded_items?: number
          task_no: string
          total_items?: number
        }
        Update: {
          action?: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          failed_items?: number
          id?: string
          idempotency_key?: string
          input?: Json
          request_fingerprint?: string
          status?: string
          store_id?: string
          succeeded_items?: number
          task_no?: string
          total_items?: number
        }
        Relationships: [
          { foreignKeyName: "merchant_fulfillment_tasks_store_id_fkey"; columns: ["store_id"]; isOneToOne: false; referencedRelation: "stores"; referencedColumns: ["id"] },
        ]
      }
      order_fulfillments: {
        Row: {
          cancelled_at: string | null
          completed_at: string | null
          consumer_note: string
          created_at: string
          id: string
          materials_ready_at: string | null
          merchant_note: string
          order_id: string
          processing_at: string | null
          production_stage: string
          production_started_at: string | null
          quality_check_started_at: string | null
          ready_to_ship_at: string | null
          refunded_at: string | null
          shipped_at: string | null
          status: string
          status_updated_by: string | null
          store_id: string
          store_name: string
          subtotal: number
          tracking_carrier: string | null
          tracking_no: string | null
          updated_at: string
        }
        Insert: {
          cancelled_at?: string | null
          completed_at?: string | null
          consumer_note?: string
          created_at?: string
          id?: string
          materials_ready_at?: string | null
          merchant_note?: string
          order_id: string
          processing_at?: string | null
          production_stage?: string
          production_started_at?: string | null
          quality_check_started_at?: string | null
          ready_to_ship_at?: string | null
          refunded_at?: string | null
          shipped_at?: string | null
          status?: string
          status_updated_by?: string | null
          store_id: string
          store_name: string
          subtotal?: number
          tracking_carrier?: string | null
          tracking_no?: string | null
          updated_at?: string
        }
        Update: {
          cancelled_at?: string | null
          completed_at?: string | null
          consumer_note?: string
          created_at?: string
          id?: string
          materials_ready_at?: string | null
          merchant_note?: string
          order_id?: string
          processing_at?: string | null
          production_stage?: string
          production_started_at?: string | null
          quality_check_started_at?: string | null
          ready_to_ship_at?: string | null
          refunded_at?: string | null
          shipped_at?: string | null
          status?: string
          status_updated_by?: string | null
          store_id?: string
          store_name?: string
          subtotal?: number
          tracking_carrier?: string | null
          tracking_no?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_fulfillments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_fulfillments_status_updated_by_fkey"
            columns: ["status_updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_fulfillments_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          created_at: string
          customization: Json
          fulfillment_id: string | null
          id: string
          inventory_restore_reason: string | null
          inventory_restored_at: string | null
          line_total: number
          order_id: string
          product_id: string | null
          product_image: string | null
          product_name: string
          quantity: number
          sku: string | null
          store_id: string | null
          unit_price: number
          variant_id: string | null
        }
        Insert: {
          created_at?: string
          customization?: Json
          fulfillment_id?: string | null
          id?: string
          inventory_restore_reason?: string | null
          inventory_restored_at?: string | null
          line_total: number
          order_id: string
          product_id?: string | null
          product_image?: string | null
          product_name: string
          quantity: number
          sku?: string | null
          store_id?: string | null
          unit_price: number
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          customization?: Json
          fulfillment_id?: string | null
          id?: string
          inventory_restore_reason?: string | null
          inventory_restored_at?: string | null
          line_total?: number
          order_id?: string
          product_id?: string | null
          product_image?: string | null
          product_name?: string
          quantity?: number
          sku?: string | null
          store_id?: string | null
          unit_price?: number
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_items_fulfillment_id_fkey"
            columns: ["fulfillment_id"]
            isOneToOne: false
            referencedRelation: "order_fulfillments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          address_id: string | null
          admin_note: string
          cancelled_at: string | null
          completed_at: string | null
          created_at: string
          currency: string
          discount: number
          id: string
          metadata: Json
          note: string
          order_no: string
          paid_at: string | null
          payment_status: string
          processing_at: string | null
          refunded_at: string | null
          shipped_at: string | null
          shipping_fee: number
          status: string
          status_updated_by: string | null
          subtotal: number
          total: number
          tracking_carrier: string | null
          tracking_no: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          address_id?: string | null
          admin_note?: string
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          currency?: string
          discount?: number
          id?: string
          metadata?: Json
          note?: string
          order_no: string
          paid_at?: string | null
          payment_status?: string
          processing_at?: string | null
          refunded_at?: string | null
          shipped_at?: string | null
          shipping_fee?: number
          status?: string
          status_updated_by?: string | null
          subtotal?: number
          total?: number
          tracking_carrier?: string | null
          tracking_no?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          address_id?: string | null
          admin_note?: string
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          currency?: string
          discount?: number
          id?: string
          metadata?: Json
          note?: string
          order_no?: string
          paid_at?: string | null
          payment_status?: string
          processing_at?: string | null
          refunded_at?: string | null
          shipped_at?: string | null
          shipping_fee?: number
          status?: string
          status_updated_by?: string | null
          subtotal?: number
          total?: number
          tracking_carrier?: string | null
          tracking_no?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_address_id_fkey"
            columns: ["address_id"]
            isOneToOne: false
            referencedRelation: "addresses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_status_updated_by_fkey"
            columns: ["status_updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_refund_events: {
        Row: {
          after_sale_id: string
          event_type: string
          id: string
          metadata: Json
          occurred_at: string
          payload_hash: string | null
          provider: string
          provider_event_id: string | null
          received_at: string
          refund_id: string
          signature_verified: boolean
          source_event_key: string
        }
        Insert: {
          after_sale_id: string
          event_type: string
          id?: string
          metadata?: Json
          occurred_at?: string
          payload_hash?: string | null
          provider?: string
          provider_event_id?: string | null
          received_at?: string
          refund_id: string
          signature_verified?: boolean
          source_event_key: string
        }
        Update: {
          after_sale_id?: string
          event_type?: string
          id?: string
          metadata?: Json
          occurred_at?: string
          payload_hash?: string | null
          provider?: string
          provider_event_id?: string | null
          received_at?: string
          refund_id?: string
          signature_verified?: boolean
          source_event_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_refund_events_after_sale_id_fkey"
            columns: ["after_sale_id"]
            isOneToOne: false
            referencedRelation: "after_sale_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_refund_events_refund_id_fkey"
            columns: ["refund_id"]
            isOneToOne: false
            referencedRelation: "payment_refunds"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_refunds: {
        Row: {
          after_sale_id: string
          amount: number
          attempt_count: number
          completed_at: string | null
          created_at: string
          currency: string
          deployment_scope: string
          failure_code: string | null
          failure_message: string | null
          id: string
          last_attempt_at: string | null
          lease_expires_at: string | null
          lease_owner: string | null
          max_attempts: number
          next_retry_at: string | null
          order_id: string
          payment_id: string | null
          provider: string
          provider_refund_id: string | null
          refund_no: string
          requested_at: string
          requested_by: string | null
          status: string
          updated_at: string
        }
        Insert: {
          after_sale_id: string
          amount: number
          attempt_count?: number
          completed_at?: string | null
          created_at?: string
          currency?: string
          deployment_scope?: string
          failure_code?: string | null
          failure_message?: string | null
          id?: string
          last_attempt_at?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          next_retry_at?: string | null
          order_id: string
          payment_id?: string | null
          provider?: string
          provider_refund_id?: string | null
          refund_no: string
          requested_at?: string
          requested_by?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          after_sale_id?: string
          amount?: number
          attempt_count?: number
          completed_at?: string | null
          created_at?: string
          currency?: string
          deployment_scope?: string
          failure_code?: string | null
          failure_message?: string | null
          id?: string
          last_attempt_at?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          next_retry_at?: string | null
          order_id?: string
          payment_id?: string | null
          provider?: string
          provider_refund_id?: string | null
          refund_no?: string
          requested_at?: string
          requested_by?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_refunds_after_sale_id_fkey"
            columns: ["after_sale_id"]
            isOneToOne: true
            referencedRelation: "after_sale_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_refunds_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_refunds_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_refunds_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          created_at: string
          currency: string
          id: string
          metadata: Json
          order_id: string
          provider: string
          provider_payment_id: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          amount: number
          created_at?: string
          currency?: string
          id?: string
          metadata?: Json
          order_id: string
          provider: string
          provider_payment_id?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          currency?: string
          id?: string
          metadata?: Json
          order_id?: string
          provider?: string
          provider_payment_id?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      product_categories: {
        Row: {
          allows_products: boolean
          created_at: string
          id: string
          manufacturing_requirements: Json
          name: string
          parent_id: string | null
          slug: string
          sort_order: number
          status: string
          updated_at: string
        }
        Insert: {
          allows_products?: boolean
          created_at?: string
          id?: string
          manufacturing_requirements?: Json
          name: string
          parent_id?: string | null
          slug: string
          sort_order?: number
          status?: string
          updated_at?: string
        }
        Update: {
          allows_products?: boolean
          created_at?: string
          id?: string
          manufacturing_requirements?: Json
          name?: string
          parent_id?: string | null
          slug?: string
          sort_order?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "product_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_movements: {
        Row: {
          created_at: string
          created_by: string | null
          delta: number
          event_type: string
          id: string
          metadata: Json
          new_stock: number | null
          previous_stock: number | null
          product_id: string | null
          reason: string | null
          reference_id: string | null
          reference_type: string | null
          source: string
          store_id: string
          variant_id: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          delta: number
          event_type: string
          id?: string
          metadata?: Json
          new_stock?: number | null
          previous_stock?: number | null
          product_id?: string | null
          reason?: string | null
          reference_id?: string | null
          reference_type?: string | null
          source?: string
          store_id: string
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          delta?: number
          event_type?: string
          id?: string
          metadata?: Json
          new_stock?: number | null
          previous_stock?: number | null
          product_id?: string | null
          reason?: string | null
          reference_id?: string | null
          reference_type?: string | null
          source?: string
          store_id?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_movements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_movements_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_movements_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      market_experience_items: {
        Row: {
          asset_url: string | null
          created_at: string
          id: string
          is_enabled: boolean
          item_key: string
          item_type: string
          payload: Json
          sort_order: number
          store_id: string | null
          subtitle: string
          title: string
          updated_at: string
          version_id: string
        }
        Insert: {
          asset_url?: string | null
          created_at?: string
          id?: string
          is_enabled?: boolean
          item_key: string
          item_type: string
          payload?: Json
          sort_order?: number
          store_id?: string | null
          subtitle?: string
          title: string
          updated_at?: string
          version_id: string
        }
        Update: {
          asset_url?: string | null
          created_at?: string
          id?: string
          is_enabled?: boolean
          item_key?: string
          item_type?: string
          payload?: Json
          sort_order?: number
          store_id?: string | null
          subtitle?: string
          title?: string
          updated_at?: string
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "market_experience_items_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_experience_items_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "market_experience_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      market_experience_versions: {
        Row: {
          cache_version: string
          created_at: string
          created_by: string | null
          effective_from: string
          effective_until: string | null
          id: string
          label: string
          layout: Json
          published_at: string | null
          published_by: string | null
          source_version_id: string | null
          status: string
          updated_at: string
          version_no: number
          withdrawn_at: string | null
        }
        Insert: {
          cache_version?: string
          created_at?: string
          created_by?: string | null
          effective_from?: string
          effective_until?: string | null
          id?: string
          label: string
          layout?: Json
          published_at?: string | null
          published_by?: string | null
          source_version_id?: string | null
          status?: string
          updated_at?: string
          version_no?: never
          withdrawn_at?: string | null
        }
        Update: {
          cache_version?: string
          created_at?: string
          created_by?: string | null
          effective_from?: string
          effective_until?: string | null
          id?: string
          label?: string
          layout?: Json
          published_at?: string | null
          published_by?: string | null
          source_version_id?: string | null
          status?: string
          updated_at?: string
          version_no?: never
          withdrawn_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "market_experience_versions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_experience_versions_published_by_fkey"
            columns: ["published_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_experience_versions_source_version_id_fkey"
            columns: ["source_version_id"]
            isOneToOne: false
            referencedRelation: "market_experience_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      merchant_catalog_task_items: {
        Row: {
          after_value: Json
          attempt_count: number
          before_value: Json
          created_at: string
          error_message: string | null
          id: string
          label: string
          product_id: string | null
          processing_started_at: string | null
          source_data: Json
          source_row: number | null
          status: string
          target_type: string
          task_id: string
          updated_at: string
          variant_id: string | null
        }
        Insert: {
          after_value?: Json
          attempt_count?: number
          before_value?: Json
          created_at?: string
          error_message?: string | null
          id?: string
          label: string
          product_id?: string | null
          processing_started_at?: string | null
          source_data?: Json
          source_row?: number | null
          status?: string
          target_type: string
          task_id: string
          updated_at?: string
          variant_id?: string | null
        }
        Update: {
          after_value?: Json
          attempt_count?: number
          before_value?: Json
          created_at?: string
          error_message?: string | null
          id?: string
          label?: string
          product_id?: string | null
          processing_started_at?: string | null
          source_data?: Json
          source_row?: number | null
          status?: string
          target_type?: string
          task_id?: string
          updated_at?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "merchant_catalog_task_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_catalog_task_items_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "merchant_catalog_tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_catalog_task_items_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      merchant_catalog_tasks: {
        Row: {
          attempt_count: number
          chunk_size: number
          completed_at: string | null
          created_at: string
          created_by: string | null
          deployment_scope: string
          failed_items: number
          id: string
          idempotency_key: string | null
          input: Json
          last_error: string | null
          lease_expires_at: string | null
          lease_owner: string | null
          max_attempts: number
          next_attempt_at: string | null
          processed_items: number
          request_fingerprint: string | null
          rollback_deadline: string | null
          rollback_supported: boolean
          rolled_back_at: string | null
          started_at: string | null
          status: string
          store_id: string
          succeeded_items: number
          task_type: string
          total_items: number
          updated_at: string
        }
        Insert: {
          attempt_count?: number
          chunk_size?: number
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          deployment_scope?: string
          failed_items?: number
          id?: string
          idempotency_key?: string | null
          input?: Json
          last_error?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          next_attempt_at?: string | null
          processed_items?: number
          request_fingerprint?: string | null
          rollback_deadline?: string | null
          rollback_supported?: boolean
          rolled_back_at?: string | null
          started_at?: string | null
          status?: string
          store_id: string
          succeeded_items?: number
          task_type: string
          total_items?: number
          updated_at?: string
        }
        Update: {
          attempt_count?: number
          chunk_size?: number
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          deployment_scope?: string
          failed_items?: number
          id?: string
          idempotency_key?: string | null
          input?: Json
          last_error?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          next_attempt_at?: string | null
          processed_items?: number
          request_fingerprint?: string | null
          rollback_deadline?: string | null
          rollback_supported?: boolean
          rolled_back_at?: string | null
          started_at?: string | null
          status?: string
          store_id?: string
          succeeded_items?: number
          task_type?: string
          total_items?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "merchant_catalog_tasks_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_catalog_tasks_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      product_review_versions: {
        Row: {
          base_version_id: string | null
          id: string
          product_id: string
          review_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          snapshot: Json
          status: string
          store_id: string
          submitted_at: string
          submitted_by: string | null
          version: number
        }
        Insert: {
          base_version_id?: string | null
          id?: string
          product_id: string
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          snapshot: Json
          status?: string
          store_id: string
          submitted_at?: string
          submitted_by?: string | null
          version: number
        }
        Update: {
          base_version_id?: string | null
          id?: string
          product_id?: string
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          snapshot?: Json
          status?: string
          store_id?: string
          submitted_at?: string
          submitted_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_review_versions_base_version_id_fkey"
            columns: ["base_version_id"]
            isOneToOne: false
            referencedRelation: "product_review_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_review_versions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_review_versions_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_review_versions_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_review_versions_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      product_reviews: {
        Row: {
          body: string
          created_at: string
          id: string
          order_item_id: string | null
          product_id: string
          published_at: string
          rating: number
          reviewer_name: string
          status: string
          updated_at: string
          user_id: string | null
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          order_item_id?: string | null
          product_id: string
          published_at?: string
          rating: number
          reviewer_name?: string
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          order_item_id?: string | null
          product_id?: string
          published_at?: string
          rating?: number
          reviewer_name?: string
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_reviews_order_item_id_fkey"
            columns: ["order_item_id"]
            isOneToOne: true
            referencedRelation: "order_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_reviews_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_reviews_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      product_templates: {
        Row: {
          base_model: string
          category: string
          created_at: string
          editable_attributes: Json
          fixed_attributes: Json
          id: string
          manufacturing_rules: Json
          product_id: string | null
          status: string
          store_id: string | null
          template_key: string
          title: string
          updated_at: string
          version: number
        }
        Insert: {
          base_model: string
          category: string
          created_at?: string
          editable_attributes?: Json
          fixed_attributes?: Json
          id?: string
          manufacturing_rules?: Json
          product_id?: string | null
          status?: string
          store_id?: string | null
          template_key: string
          title: string
          updated_at?: string
          version?: number
        }
        Update: {
          base_model?: string
          category?: string
          created_at?: string
          editable_attributes?: Json
          fixed_attributes?: Json
          id?: string
          manufacturing_rules?: Json
          product_id?: string | null
          status?: string
          store_id?: string | null
          template_key?: string
          title?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_templates_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_templates_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      product_variants: {
        Row: {
          attributes: Json
          barcode: string | null
          created_at: string
          id: string
          image_url: string | null
          low_stock_threshold: number
          manufacturing_spec: Json
          name: string
          price: number
          price_updated_at: string
          price_version: string
          product_id: string
          sku: string | null
          stock: number
          updated_at: string
          weight_grams: number
        }
        Insert: {
          attributes?: Json
          barcode?: string | null
          created_at?: string
          id?: string
          image_url?: string | null
          low_stock_threshold?: number
          manufacturing_spec?: Json
          name: string
          price?: number
          price_updated_at?: string
          price_version?: string
          product_id: string
          sku?: string | null
          stock?: number
          updated_at?: string
          weight_grams?: number
        }
        Update: {
          attributes?: Json
          barcode?: string | null
          created_at?: string
          id?: string
          image_url?: string | null
          low_stock_threshold?: number
          manufacturing_spec?: Json
          name?: string
          price?: number
          price_updated_at?: string
          price_version?: string
          product_id?: string
          sku?: string | null
          stock?: number
          updated_at?: string
          weight_grams?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          approved_review_version_id: string | null
          after_sales_summary: string
          base_price: number
          brand_id: string | null
          category: string
          category_id: string | null
          catalog_attributes: Json
          cover_url: string | null
          current_review_version_id: string | null
          created_at: string
          currency: string
          customizable: boolean
          customization_schema: Json
          description: string | null
          delivery_max_days: number
          delivery_min_days: number
          gallery: Json
          governance_reason: string | null
          governed_at: string | null
          governed_by: string | null
          id: string
          metadata: Json
          name: string
          ip_license_id: string | null
          policy_decision: string
          policy_matched_count: number
          policy_rule_ids: string[]
          policy_rule_ids_truncated: boolean
          policy_version: string | null
          price_updated_at: string
          price_version: string
          resource_type: string
          review_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          sku: string | null
          shipping_fee: number
          shipping_method: string
          status: string
          store_id: string | null
          submitted_at: string | null
          updated_at: string
        }
        Insert: {
          approved_review_version_id?: string | null
          after_sales_summary?: string
          base_price?: number
          brand_id?: string | null
          category: string
          category_id?: string | null
          catalog_attributes?: Json
          cover_url?: string | null
          current_review_version_id?: string | null
          created_at?: string
          currency?: string
          customizable?: boolean
          customization_schema?: Json
          description?: string | null
          delivery_max_days?: number
          delivery_min_days?: number
          gallery?: Json
          governance_reason?: string | null
          governed_at?: string | null
          governed_by?: string | null
          id?: string
          metadata?: Json
          name: string
          ip_license_id?: string | null
          policy_decision?: string
          policy_matched_count?: number
          policy_rule_ids?: string[]
          policy_rule_ids_truncated?: boolean
          policy_version?: string | null
          price_updated_at?: string
          price_version?: string
          resource_type?: string
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          sku?: string | null
          shipping_fee?: number
          shipping_method?: string
          status?: string
          store_id?: string | null
          submitted_at?: string | null
          updated_at?: string
        }
        Update: {
          approved_review_version_id?: string | null
          after_sales_summary?: string
          base_price?: number
          brand_id?: string | null
          category?: string
          category_id?: string | null
          catalog_attributes?: Json
          cover_url?: string | null
          current_review_version_id?: string | null
          created_at?: string
          currency?: string
          customizable?: boolean
          customization_schema?: Json
          description?: string | null
          delivery_max_days?: number
          delivery_min_days?: number
          gallery?: Json
          governance_reason?: string | null
          governed_at?: string | null
          governed_by?: string | null
          id?: string
          metadata?: Json
          name?: string
          ip_license_id?: string | null
          policy_decision?: string
          policy_matched_count?: number
          policy_rule_ids?: string[]
          policy_rule_ids_truncated?: boolean
          policy_version?: string | null
          price_updated_at?: string
          price_version?: string
          resource_type?: string
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          sku?: string | null
          shipping_fee?: number
          shipping_method?: string
          status?: string
          store_id?: string | null
          submitted_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_brand_id_fkey"
            columns: ["brand_id"]
            isOneToOne: false
            referencedRelation: "brand_registry"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_approved_review_version_id_fkey"
            columns: ["approved_review_version_id"]
            isOneToOne: false
            referencedRelation: "product_review_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "product_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_current_review_version_id_fkey"
            columns: ["current_review_version_id"]
            isOneToOne: false
            referencedRelation: "product_review_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_governed_by_fkey"
            columns: ["governed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_ip_license_id_fkey"
            columns: ["ip_license_id"]
            isOneToOne: false
            referencedRelation: "ip_license_grants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      account_data_export_jobs: {
        Row: {
          attempt_count: number
          checksum_sha256: string | null
          completed_at: string | null
          error_code: string | null
          expires_at: string | null
          format: string
          id: string
          lease_expires_at: string | null
          object_path: string | null
          requested_at: string
          size_bytes: number | null
          started_at: string | null
          status: string
          updated_at: string
          user_id: string
          worker_id: string | null
        }
        Insert: {
          attempt_count?: number
          checksum_sha256?: string | null
          completed_at?: string | null
          error_code?: string | null
          expires_at?: string | null
          format?: string
          id?: string
          lease_expires_at?: string | null
          object_path?: string | null
          requested_at?: string
          size_bytes?: number | null
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
          worker_id?: string | null
        }
        Update: {
          attempt_count?: number
          checksum_sha256?: string | null
          completed_at?: string | null
          error_code?: string | null
          expires_at?: string | null
          format?: string
          id?: string
          lease_expires_at?: string | null
          object_path?: string | null
          requested_at?: string
          size_bytes?: number | null
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
          worker_id?: string | null
        }
        Relationships: [{ foreignKeyName: "account_data_export_jobs_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] }]
      }
      account_deletion_requests: {
        Row: {
          attempt_count: number
          cancelled_at: string | null
          completed_at: string | null
          id: string
          last_error_code: string | null
          lease_expires_at: string | null
          requested_at: string
          scheduled_for: string
          started_at: string | null
          status: string
          subject_hash: string
          updated_at: string
          user_id: string | null
          version: number
          worker_id: string | null
        }
        Insert: {
          attempt_count?: number
          cancelled_at?: string | null
          completed_at?: string | null
          id?: string
          last_error_code?: string | null
          lease_expires_at?: string | null
          requested_at?: string
          scheduled_for: string
          started_at?: string | null
          status?: string
          subject_hash: string
          updated_at?: string
          user_id?: string | null
          version?: number
          worker_id?: string | null
        }
        Update: {
          attempt_count?: number
          cancelled_at?: string | null
          completed_at?: string | null
          id?: string
          last_error_code?: string | null
          lease_expires_at?: string | null
          requested_at?: string
          scheduled_for?: string
          started_at?: string | null
          status?: string
          subject_hash?: string
          updated_at?: string
          user_id?: string | null
          version?: number
          worker_id?: string | null
        }
        Relationships: [{ foreignKeyName: "account_deletion_requests_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] }]
      }
      account_preferences: {
        Row: {
          analytics_consent: boolean
          auto_save_creations: boolean
          created_at: string
          discoverable_profile: boolean
          personalized_recommendations: boolean
          publish_public_by_default: boolean
          updated_at: string
          user_id: string
          version: number
        }
        Insert: {
          analytics_consent?: boolean
          auto_save_creations?: boolean
          created_at?: string
          discoverable_profile?: boolean
          personalized_recommendations?: boolean
          publish_public_by_default?: boolean
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          analytics_consent?: boolean
          auto_save_creations?: boolean
          created_at?: string
          discoverable_profile?: boolean
          personalized_recommendations?: boolean
          publish_public_by_default?: boolean
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: [{ foreignKeyName: "account_preferences_user_id_fkey"; columns: ["user_id"]; isOneToOne: true; referencedRelation: "profiles"; referencedColumns: ["id"] }]
      }
      account_security_events: {
        Row: { created_at: string;event_type: string;id: string;subject_hash: string;summary: Json;user_id: string | null }
        Insert: { created_at?: string;event_type: string;id?: string;subject_hash: string;summary?: Json;user_id?: string | null }
        Update: { created_at?: string;event_type?: string;id?: string;subject_hash?: string;summary?: Json;user_id?: string | null }
        Relationships: [{ foreignKeyName: "account_security_events_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] }]
      }
      profiles: {
        Row: {
          account_status: string
          avatar_object_path: string | null
          avatar_url: string | null
          bio: string | null
          created_at: string
          display_name: string
          id: string
          profile_version: number
          updated_at: string
        }
        Insert: {
          account_status?: string
          avatar_object_path?: string | null
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name?: string
          id: string
          profile_version?: number
          updated_at?: string
        }
        Update: {
          account_status?: string
          avatar_object_path?: string | null
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name?: string
          id?: string
          profile_version?: number
          updated_at?: string
        }
        Relationships: []
      }
      settlement_adjustment_events: {
        Row: {
          action: string
          actor_id: string | null
          adjustment_id: string
          created_at: string
          evidence: Json
          from_status: string | null
          id: string
          note: string
          request_fingerprint: string
          source_event_key: string
          to_status: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          adjustment_id: string
          created_at?: string
          evidence?: Json
          from_status?: string | null
          id?: string
          note?: string
          request_fingerprint: string
          source_event_key: string
          to_status: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          adjustment_id?: string
          created_at?: string
          evidence?: Json
          from_status?: string | null
          id?: string
          note?: string
          request_fingerprint?: string
          source_event_key?: string
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "settlement_adjustment_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlement_adjustment_events_adjustment_id_fkey"
            columns: ["adjustment_id"]
            isOneToOne: false
            referencedRelation: "settlement_adjustments"
            referencedColumns: ["id"]
          },
        ]
      }
      settlement_adjustments: {
        Row: {
          adjustment_no: string
          amount: number
          applied_at: string | null
          created_at: string
          currency: string
          id: string
          idempotency_key: string
          reason: string
          reconciliation_item_id: string
          request_fingerprint: string
          requested_by: string
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          store_id: string
        }
        Insert: {
          adjustment_no: string
          amount: number
          applied_at?: string | null
          created_at?: string
          currency: string
          id?: string
          idempotency_key: string
          reason: string
          reconciliation_item_id: string
          request_fingerprint: string
          requested_by: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          store_id: string
        }
        Update: {
          adjustment_no?: string
          amount?: number
          applied_at?: string | null
          created_at?: string
          currency?: string
          id?: string
          idempotency_key?: string
          reason?: string
          reconciliation_item_id?: string
          request_fingerprint?: string
          requested_by?: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          store_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "settlement_adjustments_reconciliation_item_id_fkey"
            columns: ["reconciliation_item_id"]
            isOneToOne: false
            referencedRelation: "settlement_reconciliation_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlement_adjustments_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlement_adjustments_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlement_adjustments_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      settlement_reconciliation_imports: {
        Row: {
          completed_at: string | null
          created_at: string
          currency: string
          difference_count: number
          file_sha256: string
          id: string
          idempotency_key: string
          import_no: string
          imported_by: string | null
          matched_count: number
          period_end: string | null
          period_start: string | null
          provider: string
          request_fingerprint: string
          row_count: number
          source_filename: string
          status: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          currency?: string
          difference_count?: number
          file_sha256: string
          id?: string
          idempotency_key: string
          import_no: string
          imported_by?: string | null
          matched_count?: number
          period_end?: string | null
          period_start?: string | null
          provider: string
          request_fingerprint: string
          row_count?: number
          source_filename: string
          status?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          currency?: string
          difference_count?: number
          file_sha256?: string
          id?: string
          idempotency_key?: string
          import_no?: string
          imported_by?: string | null
          matched_count?: number
          period_end?: string | null
          period_start?: string | null
          provider?: string
          request_fingerprint?: string
          row_count?: number
          source_filename?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "settlement_reconciliation_imports_imported_by_fkey"
            columns: ["imported_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      settlement_reconciliation_items: {
        Row: {
          created_at: string
          currency: string
          difference_amount: number
          difference_type: string
          id: string
          import_id: string
          internal_amount: number | null
          internal_status: string | null
          provider_amount: number | null
          provider_paid_at: string | null
          provider_reference: string
          provider_status: string | null
          raw_payload: Json
          settlement_batch_id: string | null
          source_row: number | null
        }
        Insert: {
          created_at?: string
          currency: string
          difference_amount?: number
          difference_type: string
          id?: string
          import_id: string
          internal_amount?: number | null
          internal_status?: string | null
          provider_amount?: number | null
          provider_paid_at?: string | null
          provider_reference: string
          provider_status?: string | null
          raw_payload?: Json
          settlement_batch_id?: string | null
          source_row?: number | null
        }
        Update: {
          created_at?: string
          currency?: string
          difference_amount?: number
          difference_type?: string
          id?: string
          import_id?: string
          internal_amount?: number | null
          internal_status?: string | null
          provider_amount?: number | null
          provider_paid_at?: string | null
          provider_reference?: string
          provider_status?: string | null
          raw_payload?: Json
          settlement_batch_id?: string | null
          source_row?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "settlement_reconciliation_items_import_id_fkey"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "settlement_reconciliation_imports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlement_reconciliation_items_settlement_batch_id_fkey"
            columns: ["settlement_batch_id"]
            isOneToOne: false
            referencedRelation: "store_settlement_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      store_settlement_batches: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          batch_no: string
          created_at: string
          created_by: string | null
          currency: string
          cutoff_at: string
          entry_count: number
          failure_message: string | null
          id: string
          idempotency_key: string
          paid_at: string | null
          payable_amount: number
          payout_provider: string | null
          payout_reference: string | null
          period_end: string
          period_start: string
          request_fingerprint: string
          status: string
          store_id: string
          updated_at: string
          version: number
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          batch_no: string
          created_at?: string
          created_by?: string | null
          currency?: string
          cutoff_at: string
          entry_count: number
          failure_message?: string | null
          id?: string
          idempotency_key: string
          paid_at?: string | null
          payable_amount: number
          payout_provider?: string | null
          payout_reference?: string | null
          period_end: string
          period_start: string
          request_fingerprint: string
          status?: string
          store_id: string
          updated_at?: string
          version?: number
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          batch_no?: string
          created_at?: string
          created_by?: string | null
          currency?: string
          cutoff_at?: string
          entry_count?: number
          failure_message?: string | null
          id?: string
          idempotency_key?: string
          paid_at?: string | null
          payable_amount?: number
          payout_provider?: string | null
          payout_reference?: string | null
          period_end?: string
          period_start?: string
          request_fingerprint?: string
          status?: string
          store_id?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "store_settlement_batches_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      store_settlement_batch_entries: {
        Row: {
          amount: number
          batch_id: string
          created_at: string
          settlement_entry_id: string
        }
        Insert: {
          amount: number
          batch_id: string
          created_at?: string
          settlement_entry_id: string
        }
        Update: {
          amount?: number
          batch_id?: string
          created_at?: string
          settlement_entry_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_settlement_batch_entries_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "store_settlement_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_settlement_batch_entries_settlement_entry_id_fkey"
            columns: ["settlement_entry_id"]
            isOneToOne: true
            referencedRelation: "store_settlement_entries"
            referencedColumns: ["id"]
          },
        ]
      }
      store_settlement_batch_events: {
        Row: {
          action: string
          actor_id: string | null
          actor_role: string
          batch_id: string
          created_at: string
          evidence: Json
          from_status: string | null
          id: string
          note: string
          request_fingerprint: string
          source_event_key: string
          to_status: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          actor_role?: string
          batch_id: string
          created_at?: string
          evidence?: Json
          from_status?: string | null
          id?: string
          note?: string
          request_fingerprint: string
          source_event_key: string
          to_status: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_role?: string
          batch_id?: string
          created_at?: string
          evidence?: Json
          from_status?: string | null
          id?: string
          note?: string
          request_fingerprint?: string
          source_event_key?: string
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_settlement_batch_events_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "store_settlement_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      store_settlement_entries: {
        Row: {
          adjustment_id: string | null
          after_sale_id: string | null
          amount: number
          available_at: string
          created_at: string
          currency: string
          description: string
          entry_type: string
          fulfillment_id: string | null
          id: string
          metadata: Json
          order_id: string | null
          payment_refund_id: string | null
          source_event_key: string
          store_id: string
        }
        Insert: {
          adjustment_id?: string | null
          after_sale_id?: string | null
          amount: number
          available_at: string
          created_at?: string
          currency?: string
          description?: string
          entry_type: string
          fulfillment_id?: string | null
          id?: string
          metadata?: Json
          order_id?: string | null
          payment_refund_id?: string | null
          source_event_key: string
          store_id: string
        }
        Update: {
          adjustment_id?: string | null
          after_sale_id?: string | null
          amount?: number
          available_at?: string
          created_at?: string
          currency?: string
          description?: string
          entry_type?: string
          fulfillment_id?: string | null
          id?: string
          metadata?: Json
          order_id?: string | null
          payment_refund_id?: string | null
          source_event_key?: string
          store_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_settlement_entries_adjustment_id_fkey"
            columns: ["adjustment_id"]
            isOneToOne: false
            referencedRelation: "settlement_adjustments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_settlement_entries_after_sale_id_fkey"
            columns: ["after_sale_id"]
            isOneToOne: false
            referencedRelation: "after_sale_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_settlement_entries_fulfillment_id_fkey"
            columns: ["fulfillment_id"]
            isOneToOne: false
            referencedRelation: "order_fulfillments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_settlement_entries_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_settlement_entries_payment_refund_id_fkey"
            columns: ["payment_refund_id"]
            isOneToOne: false
            referencedRelation: "payment_refunds"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_settlement_entries_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      product_governance_appeals: {
        Row: {
          created_at: string
          id: string
          product_id: string
          reason: string
          resolution_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          store_id: string
          submitted_by: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          product_id: string
          reason: string
          resolution_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          store_id: string
          submitted_by?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          product_id?: string
          reason?: string
          resolution_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          store_id?: string
          submitted_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_governance_appeals_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_governance_appeals_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_governance_appeals_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_governance_appeals_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      product_governance_events: {
        Row: {
          action: string
          actor_id: string | null
          actor_role: string
          created_at: string
          from_status: string
          id: string
          metadata: Json
          product_id: string
          reason: string
          source_event_key: string
          store_id: string
          to_status: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          actor_role: string
          created_at?: string
          from_status: string
          id?: string
          metadata?: Json
          product_id: string
          reason: string
          source_event_key: string
          store_id: string
          to_status: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_role?: string
          created_at?: string
          from_status?: string
          id?: string
          metadata?: Json
          product_id?: string
          reason?: string
          source_event_key?: string
          store_id?: string
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_governance_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_governance_events_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_governance_events_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_admin_batch_actions: {
        Row: {
          action: string
          actor_id: string | null
          completed_at: string | null
          created_at: string
          failed_count: number
          id: string
          idempotency_key: string
          input: Json
          request_fingerprint: string
          status: string
          succeeded_count: number
          total_count: number
        }
        Insert: {
          action: string
          actor_id?: string | null
          completed_at?: string | null
          created_at?: string
          failed_count?: number
          id?: string
          idempotency_key: string
          input?: Json
          request_fingerprint: string
          status?: string
          succeeded_count?: number
          total_count?: number
        }
        Update: {
          action?: string
          actor_id?: string | null
          completed_at?: string | null
          created_at?: string
          failed_count?: number
          id?: string
          idempotency_key?: string
          input?: Json
          request_fingerprint?: string
          status?: string
          succeeded_count?: number
          total_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "platform_admin_batch_actions_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_admin_batch_action_items: {
        Row: {
          batch_id: string
          created_at: string
          error_message: string | null
          id: string
          resource_id: string
          resource_type: string
          status: string
        }
        Insert: {
          batch_id: string
          created_at?: string
          error_message?: string | null
          id?: string
          resource_id: string
          resource_type?: string
          status: string
        }
        Update: {
          batch_id?: string
          created_at?: string
          error_message?: string | null
          id?: string
          resource_id?: string
          resource_type?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_admin_batch_action_items_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "platform_admin_batch_actions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_admin_batch_action_items_resource_id_fkey"
            columns: ["resource_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_admin_audit_events: {
        Row: {
          action: string
          actor_id: string | null
          after_state: Json
          before_state: Json
          created_at: string
          id: string
          metadata: Json
          permission: string
          reason: string
          resource_id: string | null
          resource_type: string
          source_event_key: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          after_state?: Json
          before_state?: Json
          created_at?: string
          id?: string
          metadata?: Json
          permission: string
          reason?: string
          resource_id?: string | null
          resource_type: string
          source_event_key: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          after_state?: Json
          before_state?: Json
          created_at?: string
          id?: string
          metadata?: Json
          permission?: string
          reason?: string
          resource_id?: string | null
          resource_type?: string
          source_event_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_admin_audit_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_alert_delivery_attempts: {
        Row: {
          attempt_number: number
          attempted_at: string
          delivery_reference_sha256: string | null
          error_code: string | null
          id: number
          job_id: string
          outcome: string
          provider_code: string
        }
        Insert: {
          attempt_number: number
          attempted_at?: string
          delivery_reference_sha256?: string | null
          error_code?: string | null
          id?: never
          job_id: string
          outcome: string
          provider_code: string
        }
        Update: {
          attempt_number?: number
          attempted_at?: string
          delivery_reference_sha256?: string | null
          error_code?: string | null
          id?: never
          job_id?: string
          outcome?: string
          provider_code?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_alert_delivery_attempts_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "platform_alert_delivery_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_alert_delivery_jobs: {
        Row: {
          alert_event_id: string
          attempt_count: number
          available_at: string
          created_at: string
          dead_lettered_at: string | null
          delivered_at: string | null
          delivery_key: string
          id: string
          last_attempt_at: string | null
          last_error_code: string | null
          lease_expires_at: string | null
          lease_owner: string | null
          max_attempts: number
          provider_code: string | null
          status: string
          deployment_scope: string
          updated_at: string
        }
        Insert: {
          alert_event_id: string
          attempt_count?: number
          available_at?: string
          created_at?: string
          dead_lettered_at?: string | null
          delivered_at?: string | null
          delivery_key: string
          id?: string
          last_attempt_at?: string | null
          last_error_code?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          provider_code?: string | null
          status?: string
          deployment_scope: string
          updated_at?: string
        }
        Update: {
          alert_event_id?: string
          attempt_count?: number
          available_at?: string
          created_at?: string
          dead_lettered_at?: string | null
          delivered_at?: string | null
          delivery_key?: string
          id?: string
          last_attempt_at?: string | null
          last_error_code?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          provider_code?: string | null
          status?: string
          deployment_scope?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_alert_delivery_jobs_alert_event_id_fkey"
            columns: ["alert_event_id"]
            isOneToOne: true
            referencedRelation: "platform_observability_alert_events"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_alert_delivery_rate_windows: {
        Row: {
          claimed_count: number
          deployment_scope: string
          provider_code: string
          updated_at: string
          window_started_at: string
        }
        Insert: {
          claimed_count?: number
          deployment_scope: string
          provider_code: string
          updated_at?: string
          window_started_at: string
        }
        Update: {
          claimed_count?: number
          deployment_scope?: string
          provider_code?: string
          updated_at?: string
          window_started_at?: string
        }
        Relationships: []
      }
      platform_observability_alert_events: {
        Row: {
          actual_value: number
          alert_code: string
          deployment_scope: string
          id: string
          observed_at: string
          release_sha: string | null
          severity: string
          source_event_key: string
          state: string
          target_value: number
          unit: string
        }
        Insert: {
          actual_value: number
          alert_code: string
          deployment_scope: string
          id?: string
          observed_at?: string
          release_sha?: string | null
          severity: string
          source_event_key: string
          state: string
          target_value: number
          unit: string
        }
        Update: {
          actual_value?: number
          alert_code?: string
          deployment_scope?: string
          id?: string
          observed_at?: string
          release_sha?: string | null
          severity?: string
          source_event_key?: string
          state?: string
          target_value?: number
          unit?: string
        }
        Relationships: []
      }
      platform_admin_role_assignments: {
        Row: {
          assigned_by: string | null
          created_at: string
          expires_at: string | null
          id: string
          reason: string
          revoked_at: string | null
          role: string
          status: string
          user_id: string
        }
        Insert: {
          assigned_by?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          reason?: string
          revoked_at?: string | null
          role: string
          status?: string
          user_id: string
        }
        Update: {
          assigned_by?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          reason?: string
          revoked_at?: string | null
          role?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_admin_role_assignments_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_admin_role_assignments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_admin_takeover_plans: {
        Row: {
          activated_at: string | null
          activated_by: string | null
          activation_event_key: string | null
          candidate_user_id: string
          created_at: string
          created_by: string
          expires_at: string
          id: string
          reason: string
          revoked_at: string | null
          revoked_by: string | null
          source_event_key: string
          status: string
          token_hash: string
          token_last4: string
        }
        Insert: {
          activated_at?: string | null
          activated_by?: string | null
          activation_event_key?: string | null
          candidate_user_id: string
          created_at?: string
          created_by: string
          expires_at: string
          id?: string
          reason: string
          revoked_at?: string | null
          revoked_by?: string | null
          source_event_key: string
          status?: string
          token_hash: string
          token_last4: string
        }
        Update: {
          activated_at?: string | null
          activated_by?: string | null
          activation_event_key?: string | null
          candidate_user_id?: string
          created_at?: string
          created_by?: string
          expires_at?: string
          id?: string
          reason?: string
          revoked_at?: string | null
          revoked_by?: string | null
          source_event_key?: string
          status?: string
          token_hash?: string
          token_last4?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_admin_takeover_plans_candidate_user_id_fkey"
            columns: ["candidate_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_admin_takeover_plans_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      store_governance_events: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          from_status: string
          id: string
          metadata: Json
          reason: string
          source_event_key: string
          store_id: string
          to_status: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          from_status: string
          id?: string
          metadata?: Json
          reason?: string
          source_event_key: string
          store_id: string
          to_status: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          from_status?: string
          id?: string
          metadata?: Json
          reason?: string
          source_event_key?: string
          store_id?: string
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_governance_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_governance_events_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      stores: {
        Row: {
          application: Json
          commission_rate: number
          created_at: string
          description: string | null
          id: string
          logo_url: string | null
          name: string
          owner_id: string | null
          qualification_number: string | null
          qualification_expires_at: string | null
          qualification_type: string | null
          qualification_updated_by: string | null
          qualification_verified_at: string | null
          rejection_reason: string | null
          restored_at: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          slug: string
          status: string
          store_type: string
          suspended_at: string | null
          suspension_reason: string | null
          settlement_delay_days: number
          submitted_at: string | null
          updated_at: string
        }
        Insert: {
          application?: Json
          commission_rate?: number
          created_at?: string
          description?: string | null
          id?: string
          logo_url?: string | null
          name: string
          owner_id?: string | null
          qualification_number?: string | null
          qualification_expires_at?: string | null
          qualification_type?: string | null
          qualification_updated_by?: string | null
          qualification_verified_at?: string | null
          rejection_reason?: string | null
          restored_at?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          slug: string
          status?: string
          store_type: string
          suspended_at?: string | null
          suspension_reason?: string | null
          settlement_delay_days?: number
          submitted_at?: string | null
          updated_at?: string
        }
        Update: {
          application?: Json
          commission_rate?: number
          created_at?: string
          description?: string | null
          id?: string
          logo_url?: string | null
          name?: string
          owner_id?: string | null
          qualification_number?: string | null
          qualification_expires_at?: string | null
          qualification_type?: string | null
          qualification_updated_by?: string | null
          qualification_verified_at?: string | null
          rejection_reason?: string | null
          restored_at?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          slug?: string
          status?: string
          store_type?: string
          suspended_at?: string | null
          suspension_reason?: string | null
          settlement_delay_days?: number
          submitted_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stores_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stores_qualification_updated_by_fkey"
            columns: ["qualification_updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stores_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      cancel_account_deletion: { Args: { p_expected_version: number;p_idempotency_key: string;p_request_id: string;p_user_id: string };Returns: Json }
      claim_account_data_export: { Args: { p_lease_seconds?: number;p_worker_id: string };Returns: Json }
      claim_due_account_deletion: { Args: { p_lease_seconds?: number;p_worker_id: string };Returns: Json }
      finish_account_data_export: { Args: { p_checksum_sha256: string | null;p_error_code?: string | null;p_job_id: string;p_object_path: string | null;p_size_bytes: number | null;p_worker_id: string };Returns: Json }
      finish_account_deletion: { Args: { p_error_code?: string | null;p_request_id: string;p_worker_id: string };Returns: Json }
      get_account_center: { Args: { p_user_id: string };Returns: Json }
      request_account_data_export: { Args: { p_idempotency_key: string;p_user_id: string };Returns: Json }
      request_account_deletion: { Args: { p_idempotency_key: string;p_user_id: string };Returns: Json }
      update_account_preferences: { Args: { p_analytics_consent: boolean;p_auto_save_creations: boolean;p_discoverable_profile: boolean;p_expected_version: number;p_idempotency_key: string;p_personalized_recommendations: boolean;p_publish_public_by_default: boolean;p_user_id: string };Returns: Json }
      update_account_profile: { Args: { p_avatar_object_path: string | null;p_avatar_url: string | null;p_bio: string | null;p_display_name: string;p_expected_version: number;p_idempotency_key: string;p_user_id: string };Returns: Json }
      create_policy_resource_idempotent: {
        Args: {
          p_actor_id: string
          p_payload: Json
          p_reason: string
          p_resource_id: string
          p_resource_type: string
          p_source_event_key: string
        }
        Returns: string
      }
      evaluate_sensitive_policy_v1: {
        Args: { p_normalized_text: string;p_scope: string }
        Returns: {
          decision: string
          matched_count: number
          policy_version: string
          rule_ids: string[]
          rule_ids_truncated: boolean
        }[]
      }
      evaluate_sensitive_policy_batch_v1: {
        Args: { p_items: Json;p_scope: string }
        Returns: {
          decision: string
          item_key: string
          matched_count: number
          policy_version: string
          rule_ids: string[]
          rule_ids_truncated: boolean
        }[]
      }
      assert_sensitive_policy_snapshot_v2: {
        Args: {
          p_expected_decision: string
          p_expected_matched_count: number
          p_expected_policy_version: string
          p_expected_rule_ids: string[]
          p_expected_rule_ids_truncated: boolean
          p_normalized_text: string
          p_scope: string
        }
        Returns: {
          decision: string
          matched_count: number
          policy_version: string
          rule_ids: string[]
          rule_ids_truncated: boolean
        }[]
      }
      evaluate_product_rights_v1: {
        Args: {
          p_brand_id: string | null
          p_category_id: string | null
          p_checked_at: string
          p_license_id: string | null
          p_store_id: string
        }
        Returns: {
          checked_at: string
          eligible: boolean
          reason: string
        }[]
      }
      assert_product_rights_v2: {
        Args: {
          p_brand_id: string | null
          p_category_id: string | null
          p_checked_at: string
          p_license_id: string | null
          p_store_id: string
        }
        Returns: string
      }
      get_product_review_policy_inputs_v1: {
        Args: { p_items: Json }
        Returns: {
          product_id: string
          review_version_id: string
          snapshot: Json
        }[]
      }
      get_policy_governance_summary_v1: {
        Args: { p_checked_at: string }
        Returns: {
          active_brands: number
          active_licenses: number
          active_rules: number
          checked_at: string
          expiring_licenses: number
          pending_brands: number
        }[]
      }
      list_brand_registry_v1: {
        Args: { p_before_at: string | null;p_before_id: string | null;p_limit: number;p_scope: string }
        Returns: {
          aliases: string[]
          created_at: string
          id: string
          logo_url: string | null
          name: string
          owner_entity_name: string
          owner_store_id: string
          status: string
          updated_at: string
          verification_note: string | null
        }[]
      }
      get_brand_registry_v1: {
        Args: { p_resource_id: string }
        Returns: {
          aliases: string[]
          created_at: string
          id: string
          logo_url: string | null
          name: string
          owner_entity_name: string
          owner_store_id: string
          status: string
          updated_at: string
          verification_note: string | null
        }[]
      }
      list_ip_license_grants_v1: {
        Args: { p_after_at: string | null;p_after_id: string | null;p_checked_at: string;p_limit: number;p_scope: string }
        Returns: {
          brand_id: string | null
          category_ids: string[]
          channels: string[]
          created_at: string
          evidence_attached: boolean
          expires_at: string
          id: string
          ip_name: string
          license_reference: string
          licensee_store_id: string
          licensor_name: string
          review_note: string | null
          starts_at: string
          status: string
          territories: string[]
          updated_at: string
        }[]
      }
      get_ip_license_grant_v1: {
        Args: { p_resource_id: string }
        Returns: {
          brand_id: string | null
          category_ids: string[]
          channels: string[]
          created_at: string
          evidence_attached: boolean
          expires_at: string
          id: string
          ip_name: string
          license_reference: string
          licensee_store_id: string
          licensor_name: string
          review_note: string | null
          starts_at: string
          status: string
          territories: string[]
          updated_at: string
        }[]
      }
      list_sensitive_term_rules_v1: {
        Args: { p_before_at: string | null;p_before_id: string | null;p_limit: number;p_scope: string }
        Returns: {
          created_at: string
          decision: string
          id: string
          match_mode: string
          note: string | null
          scopes: string[]
          status: string
          term: string
          updated_at: string
          version: number
        }[]
      }
      get_sensitive_term_rule_v1: {
        Args: { p_resource_id: string }
        Returns: {
          created_at: string
          decision: string
          id: string
          match_mode: string
          note: string | null
          scopes: string[]
          status: string
          term: string
          updated_at: string
          version: number
        }[]
      }
      get_merchant_policy_options_v1: {
        Args: { p_checked_at: string;p_store_id: string }
        Returns: Json
      }
      transition_policy_resource_idempotent: {
        Args: {
          p_actor_id: string
          p_reason: string
          p_resource_id: string
          p_resource_type: string
          p_source_event_key: string
          p_to_status: string
        }
        Returns: string
      }
      get_ai_operations_metrics_for_scope: {
        Args: { p_deployment_scope: string }
        Returns: Json
      }
      get_experience_observability_rollup_for_scope: {
        Args: {
          p_deployment_scope: string
          p_window_minutes?: number
          p_worker_stale_seconds?: number
        }
        Returns: Json
      }
      get_conversion_funnel_rollup_for_scope: {
        Args: {
          p_deployment_scope: string
          p_window_days?: number
        }
        Returns: Json
      }
      record_client_conversion_funnel_batch_v1: {
        Args: {
          p_deployment_scope: string
          p_events: Json
          p_received_at?: string
          p_release_sha: string | null
          p_user_id: string
        }
        Returns: number
      }
      record_trusted_conversion_funnel_event_v1: {
        Args: {
          p_deployment_scope: string
          p_event_name: string
          p_received_at?: string
          p_release_sha: string | null
          p_source_event_hash: string
          p_user_id: string
        }
        Returns: boolean
      }
      get_platform_alert_delivery_overview_v1: {
        Args: { p_deployment_scope: string }
        Returns: Json
      }
      list_platform_alert_delivery_jobs_v1: {
        Args: {
          p_before_at?: string | null
          p_before_id?: string | null
          p_deployment_scope: string
          p_limit?: number
          p_status_scope?: string
        }
        Returns: {
          actual_value: number
          alert_code: string
          alert_state: string
          attempt_count: number
          available_at: string
          created_at: string
          dead_lettered_at: string | null
          delivered_at: string | null
          job_id: string
          last_error_code: string | null
          lease_expires_at: string | null
          max_attempts: number
          observed_at: string
          provider_code: string | null
          severity: string
          status: string
          target_value: number
          unit: string
          updated_at: string
        }[]
      }
      get_platform_alert_delivery_job_v1: {
        Args: { p_deployment_scope: string;p_job_id: string }
        Returns: {
          actual_value: number
          alert_code: string
          alert_state: string
          attempt_count: number
          available_at: string
          created_at: string
          dead_lettered_at: string | null
          delivered_at: string | null
          job_id: string
          last_error_code: string | null
          lease_expires_at: string | null
          max_attempts: number
          observed_at: string
          provider_code: string | null
          severity: string
          status: string
          target_value: number
          unit: string
          updated_at: string
        }[]
      }
      list_platform_alert_delivery_attempts_v1: {
        Args: {
          p_before_at?: string | null
          p_before_id?: number | null
          p_deployment_scope: string
          p_job_id: string
          p_limit?: number
        }
        Returns: {
          attempt_id: number
          attempt_number: number
          attempted_at: string
          error_code: string | null
          has_delivery_reference: boolean
          outcome: string
          provider_code: string
        }[]
      }
      requeue_platform_alert_delivery_job_v1: {
        Args: {
          p_actor_id: string
          p_deployment_scope: string
          p_expected_provider_code: string
          p_expected_updated_at: string
          p_job_id: string
          p_reason: string
          p_source_event_key: string
        }
        Returns: Json
      }
      claim_platform_alert_delivery_jobs_v1: {
        Args: {
          p_batch_size?: number
          p_deployment_scope: string
          p_lease_seconds?: number
          p_provider_code: string
          p_rate_limit_per_minute?: number
          p_worker_id: string
        }
        Returns: {
          actual_value: number
          alert_code: string
          alert_event_id: string
          attempt_count: number
          delivery_key: string
          deployment_scope: string
          job_id: string
          max_attempts: number
          observed_at: string
          provider_code: string
          release_sha: string | null
          severity: string
          state: string
          target_value: number
          unit: string
        }[]
      }
      complete_platform_alert_delivery_job_v1: {
        Args: { p_delivery_reference_sha256: string;p_job_id: string;p_provider_code: string;p_worker_id: string }
        Returns: Json
      }
      fail_platform_alert_delivery_job_v1: {
        Args: { p_error_code: string;p_job_id: string;p_provider_code: string;p_retryable: boolean;p_worker_id: string }
        Returns: Json
      }
      cleanup_platform_alert_delivery_v1: {
        Args: { p_batch_size?: number;p_rate_window_retention_days?: number;p_terminal_retention_days?: number }
        Returns: Json
      }
      cleanup_conversion_funnel_events_v1: {
        Args: { p_batch_size?: number;p_retention_days?: number }
        Returns: Json
      }
      cleanup_observability_events: {
        Args: {
          p_alert_retention_days?: number
          p_batch_size?: number
          p_metric_retention_days?: number
        }
        Returns: Json
      }
      submit_content_appeal_idempotent: {
        Args: { p_reason: string; p_resource_id: string; p_resource_type: string; p_source_event_key: string; p_submitter_id: string }
        Returns: string
      }
      submit_content_report_idempotent: {
        Args: { p_category: string; p_details: string; p_reporter_id: string; p_resource_id: string; p_resource_type: string; p_source_event_key: string }
        Returns: string
      }
      transition_content_moderation_idempotent: {
        Args: { p_action: string; p_actor_id: string; p_appeal_id: string | null; p_reason: string; p_report_id: string | null; p_resource_id: string; p_resource_type: string; p_source_event_key: string }
        Returns: string
      }
      upsert_content_publication_idempotent: {
        Args: {
          p_creation_id: string
          p_expected_version: number
          p_owner_id: string
          p_payload: Json
          p_policy_decision: string
          p_policy_rule_ids: string[]
          p_request_fingerprint: string
          p_source_event_key: string
        }
        Returns: string
      }
      upsert_content_publication_idempotent_v2: {
        Args: {
          p_creation_id: string
          p_expected_version: number
          p_normalized_policy_text: string
          p_owner_id: string
          p_payload: Json
          p_policy_decision: string
          p_policy_matched_count: number
          p_policy_rule_ids: string[]
          p_policy_rule_ids_truncated: boolean
          p_policy_version: string
          p_request_fingerprint: string
          p_source_event_key: string
        }
        Returns: string
      }
      delete_content_publication_idempotent: {
        Args: {
          p_creation_id: string
          p_expected_version: number
          p_owner_id: string
          p_reason: string
          p_request_fingerprint: string
          p_source_event_key: string
        }
        Returns: string
      }
      review_content_publication_idempotent: {
        Args: {
          p_action: string
          p_actor_id: string
          p_creation_id: string
          p_reason: string
          p_request_fingerprint: string
          p_source_event_key: string
        }
        Returns: string
      }
      submit_content_publication_appeal_idempotent: {
        Args: {
          p_creation_id: string
          p_expected_version: number
          p_reason: string
          p_request_fingerprint: string
          p_source_event_key: string
          p_submitter_id: string
        }
        Returns: string
      }
      review_content_publication_appeal_idempotent: {
        Args: {
          p_action: string
          p_actor_id: string
          p_appeal_id: string
          p_reason: string
          p_request_fingerprint: string
          p_source_event_key: string
        }
        Returns: string
      }
      list_public_content_feed: {
        Args: {
          p_before_at: string | null
          p_before_id: string | null
          p_limit: number
        }
        Returns: {
          author_avatar_url: string | null
          author_id: string | null
          author_name: string | null
          body: string
          content_kind: string
          cover_asset_ref: string
          id: string
          product: Json | null
          publication_version: number
          published_at: string
          related_product_ids: string[]
          title: string
          video_asset_ref: string | null
        }[]
      }
      set_content_follow_idempotent: {
        Args: { p_active: boolean; p_creator_id: string; p_follower_id: string; p_request_fingerprint: string; p_source_event_key: string }
        Returns: boolean
      }
      set_content_reaction_idempotent: {
        Args: { p_active: boolean; p_creation_id: string; p_reaction_kind: string; p_request_fingerprint: string; p_source_event_key: string; p_user_id: string }
        Returns: boolean
      }
      create_content_comment_idempotent: {
        Args: { p_body: string; p_creation_id: string; p_moderation_status: string; p_parent_id: string | null; p_request_fingerprint: string; p_source_event_key: string; p_user_id: string }
        Returns: string
      }
      create_content_comment_idempotent_v2: {
        Args: {
          p_body: string
          p_creation_id: string
          p_normalized_policy_text: string
          p_parent_id: string | null
          p_policy_decision: string
          p_policy_matched_count: number
          p_policy_rule_ids: string[]
          p_policy_rule_ids_truncated: boolean
          p_policy_version: string
          p_request_fingerprint: string
          p_source_event_key: string
          p_user_id: string
        }
        Returns: string
      }
      delete_content_comment_idempotent: {
        Args: { p_comment_id: string; p_request_fingerprint: string; p_source_event_key: string; p_user_id: string }
        Returns: string
      }
      submit_content_report_v2_idempotent: {
        Args: { p_category: string; p_details: string; p_reporter_id: string; p_request_fingerprint: string; p_resource_id: string; p_resource_type: string; p_source_event_key: string }
        Returns: string
      }
      record_content_share_idempotent: {
        Args: { p_channel: string; p_creation_id: string; p_request_fingerprint: string; p_source_event_key: string; p_user_id: string }
        Returns: string
      }
      list_public_content_feed_v2: {
        Args: { p_before_at: string | null; p_before_id: string | null; p_following_only: boolean; p_limit: number; p_viewer_id: string | null }
        Returns: {
          author_avatar_url: string | null
          author_id: string | null
          author_name: string | null
          body: string
          comment_count: number
          content_kind: string
          cover_asset_ref: string
          id: string
          like_count: number
          product: Json | null
          publication_version: number
          published_at: string
          related_product_ids: string[]
          share_count: number
          title: string
          video_asset_ref: string | null
          viewer_following: boolean
          viewer_liked: boolean
          viewer_saved: boolean
        }[]
      }
      get_public_content_v2: {
        Args: { p_creation_id: string; p_viewer_id: string | null }
        Returns: {
          author_avatar_url: string | null
          author_id: string | null
          author_name: string | null
          body: string
          comment_count: number
          content_kind: string
          cover_asset_ref: string
          id: string
          like_count: number
          product: Json | null
          publication_version: number
          published_at: string
          related_product_ids: string[]
          share_count: number
          title: string
          video_asset_ref: string | null
          viewer_following: boolean
          viewer_liked: boolean
          viewer_saved: boolean
        }[]
      }
      enqueue_interaction_notification: {
        Args: { p_actor_id: string; p_comment_id: string | null; p_creation_id: string | null; p_kind: string; p_recipient_id: string; p_source_event_key: string }
        Returns: string | null
      }
      save_market_experience_draft: {
        Args: {
          p_actor_id: string
          p_effective_from: string
          p_effective_until: string | null
          p_items: Json
          p_label: string
          p_layout: Json
          p_reason: string
          p_source_event_key: string
          p_version_id: string | null
        }
        Returns: string
      }
      publish_market_experience_version: {
        Args: {
          p_actor_id: string
          p_reason: string
          p_source_event_key: string
          p_version_id: string
        }
        Returns: string
      }
      withdraw_market_experience_version: {
        Args: {
          p_actor_id: string
          p_reason: string
          p_source_event_key: string
          p_version_id: string
        }
        Returns: string
      }
      restore_market_experience_version: {
        Args: {
          p_actor_id: string
          p_reason: string
          p_source_event_key: string
          p_source_version_id: string
        }
        Returns: string
      }
      list_platform_store_governance_v1: {
        Args: {
          p_before_at: string | null
          p_before_id: string | null
          p_limit: number
          p_qualification: string | null
          p_status: string
        }
        Returns: {
          description: string | null
          id: string
          logo_url: string | null
          name: string
          qualification_expires_at: string | null
          qualification_state: string
          slug: string
          status: string
          store_type: string
          submitted_at: string | null
          updated_at: string
        }[]
      }
      get_platform_store_governance_detail_v1: {
        Args: { p_store_id: string }
        Returns: {
          application_summary: Json
          created_at: string
          description: string | null
          id: string
          logo_url: string | null
          name: string
          qualification_expires_at: string | null
          qualification_number: string | null
          qualification_type: string | null
          qualification_verified_at: string | null
          rejection_reason: string | null
          restored_at: string | null
          reviewed_at: string | null
          slug: string
          status: string
          store_type: string
          submitted_at: string | null
          suspended_at: string | null
          suspension_reason: string | null
          updated_at: string
        }[]
      }
      get_platform_overview_metrics_v1: {
        Args: Record<PropertyKey, never>
        Returns: {
          after_sales_open: number
          ai_failed_jobs: number
          catalog_pending_review: number
          content_pending_reports: number
          finance_exceptions: number
          generated_at: string
          merchants_active: number
          merchants_disabled: number
          merchants_pending: number
          merchants_qualification_expiring: number
          orders_operating: number
        }[]
      }
      get_platform_admin_role_assignment_v1: {
        Args: { p_assignment_id: string }
        Returns: {
          created_at: string
          expires_at: string | null
          id: string
          profile_summary: Json | null
          reason: string
          revoked_at: string | null
          role: string
          status: string
          user_id: string
        }[]
      }
      list_platform_admin_role_assignments_v1: {
        Args: {
          p_before_at: string | null
          p_before_id: string | null
          p_checked_at: string
          p_limit: number
          p_scope: string
        }
        Returns: {
          created_at: string
          expires_at: string | null
          id: string
          profile_summary: Json | null
          reason: string
          revoked_at: string | null
          role: string
          status: string
          user_id: string
        }[]
      }
      get_platform_admin_takeover_plan_v1: {
        Args: { p_plan_id: string }
        Returns: {
          activated_at: string | null
          candidate_user_id: string
          created_at: string
          expires_at: string
          id: string
          profile_summary: Json | null
          reason: string
          revoked_at: string | null
          status: string
          token_last4: string
        }[]
      }
      list_platform_admin_takeover_eligibility_v1: {
        Args: { p_candidate_user_id: string; p_checked_at: string; p_limit: number }
        Returns: {
          created_at: string
          expires_at: string
          id: string
          reason: string
          status: string
          token_last4: string
        }[]
      }
      list_platform_admin_takeover_plans_v1: {
        Args: {
          p_before_at: string | null
          p_before_id: string | null
          p_checked_at: string
          p_limit: number
          p_scope: string
        }
        Returns: {
          activated_at: string | null
          candidate_user_id: string
          created_at: string
          expires_at: string
          id: string
          profile_summary: Json | null
          reason: string
          revoked_at: string | null
          status: string
          token_last4: string
        }[]
      }
      list_platform_store_governance_events_v1: {
        Args: {
          p_before_at: string | null
          p_before_id: string | null
          p_limit: number
          p_store_id: string
        }
        Returns: {
          action: string
          created_at: string
          from_status: string
          id: string
          reason: string
          store_id: string
          to_status: string
        }[]
      }
      list_platform_product_reviews_v1: {
        Args: {
          p_before_at: string | null
          p_before_id: string | null
          p_limit: number
          p_product_id: string | null
          p_status: string
        }
        Returns: {
          active_appeal: Json | null
          approved_review_version_id: string | null
          base_price: number
          base_review_version: Json | null
          brand_id: string | null
          category: string
          category_id: string | null
          cover_url: string | null
          created_at: string
          currency: string
          current_review_version_id: string | null
          customizable: boolean
          description: string | null
          governance_reason: string | null
          governed_at: string | null
          id: string
          ip_license_id: string | null
          name: string
          policy_decision: string
          resource_type: string
          review_reason: string | null
          review_version: Json | null
          reviewed_at: string | null
          sku: string | null
          status: string
          store_id: string
          store_summary: Json
          submitted_at: string | null
          updated_at: string
        }[]
      }
      list_content_safety_cases_v1: {
        Args: {
          p_before_at: string | null
          p_before_id: string | null
          p_limit: number
          p_queue: string
          p_resource_id: string | null
          p_resource_type: string
        }
        Returns: {
          active_appeal: Json | null
          active_publication_appeal: Json | null
          active_report: Json | null
          body: string
          case_id: string
          created_at: string
          image_url: string | null
          moderation_reason: string | null
          moderation_status: string
          owner_id: string | null
          publication_status: string | null
          resource_id: string
          resource_type: string
          title: string
        }[]
      }
      search_discovery: {
        Args: {
          p_before_at: string | null
          p_before_id: string | null
          p_before_score: number | null
          p_before_type: string | null
          p_limit: number
          p_query: string
          p_resource_type: string
        }
        Returns: {
          badge: string
          image_ref: string | null
          metadata: Json
          resource_id: string
          resource_type: string
          score: number
          sort_at: string
          subtitle: string
          title: string
        }[]
      }
      list_account_search_history: {
        Args: { p_limit: number; p_user_id: string }
        Returns: { filters: Json; id: string; query_text: string; resource_type: string; searched_at: string }[]
      }
      record_account_search: {
        Args: { p_filters: Json; p_latency_bucket: string; p_outcome: string; p_query: string; p_query_fingerprint: string; p_resource_type: string; p_result_count: number; p_user_id: string }
        Returns: undefined
      }
      clear_account_search_history: {
        Args: { p_user_id: string }
        Returns: number
      }
      list_account_notifications: {
        Args: { p_before_at: string | null; p_before_id: string | null; p_category: string | null; p_limit: number; p_user_id: string }
        Returns: { body: string; category: string; created_at: string; id: string; is_read: boolean; target_comment_id: string | null; target_resource_id: string | null; target_type: string | null; title: string; type: string }[]
      }
      count_unread_notifications: {
        Args: { p_user_id: string }
        Returns: number
      }
      mark_account_notifications_read: {
        Args: { p_ids: string[]; p_user_id: string }
        Returns: number
      }
      get_notification_preferences: {
        Args: { p_user_id: string }
        Returns: { follow_enabled: boolean; include_message_preview: boolean; interaction_enabled: boolean }[]
      }
      set_notification_preferences: {
        Args: { p_follow_enabled: boolean; p_include_message_preview: boolean; p_interaction_enabled: boolean; p_user_id: string }
        Returns: boolean
      }
      list_public_content_comments: {
        Args: { p_before_at: string | null; p_before_id: string | null; p_creation_id: string; p_limit: number }
        Returns: { author_avatar_url: string | null; author_id: string | null; author_name: string | null; body: string; created_at: string; creation_id: string; id: string; parent_id: string | null }[]
      }
      list_public_content_comments_v2: {
        Args: { p_before_at: string | null; p_before_id: string | null; p_creation_id: string; p_limit: number; p_viewer_id: string | null }
        Returns: { author_avatar_url: string | null; author_id: string | null; author_name: string | null; body: string; created_at: string; creation_id: string; id: string; moderation_status: string; parent_author_id: string | null; parent_author_name: string | null; parent_id: string | null; presentation_state: string; viewer_can_delete: boolean }[]
      }
      transition_ai_manual_task_idempotent: {
        Args: { p_action: string; p_actor_id: string; p_reason: string; p_source_event_key: string; p_task_id: string }
        Returns: string
      }
      retry_ai_generation_from_task_idempotent: {
        Args: { p_active_limit: number; p_actor_id: string; p_daily_limit: number; p_min_interval_ms: number; p_reason: string; p_source_event_key: string; p_task_id: string }
        Returns: string
      }
      retry_ai_generation_from_task_idempotent_v2: {
        Args: {
          p_active_limit: number
          p_actor_id: string
          p_daily_limit: number
          p_expected_price_version: string
          p_min_interval_ms: number
          p_normalized_policy_text: string
          p_policy_decision: string
          p_policy_matched_count: number
          p_policy_rule_ids: string[]
          p_policy_rule_ids_truncated: boolean
          p_policy_version: string
          p_reason: string
          p_safety_event: Json
          p_source_event_key: string
          p_task_id: string
        }
        Returns: string
      }
      change_platform_admin_role_idempotent: {
        Args: {
          p_action: string
          p_actor_id: string
          p_expires_at: string | null
          p_reason: string
          p_role: string
          p_source_event_key: string
          p_target_user_id: string
        }
        Returns: string
      }
      create_platform_admin_takeover_plan_idempotent: {
        Args: { p_actor_id: string; p_candidate_user_id: string; p_expires_at: string; p_reason: string; p_source_event_key: string; p_token_hash: string; p_token_last4: string }
        Returns: string
      }
      revoke_platform_admin_takeover_plan_idempotent: {
        Args: { p_actor_id: string; p_plan_id: string; p_reason: string; p_source_event_key: string }
        Returns: string
      }
      activate_platform_admin_takeover_idempotent: {
        Args: { p_candidate_user_id: string; p_source_event_key: string; p_token_hash: string }
        Returns: string
      }
      activate_platform_admin_takeover_idempotent_v2: {
        Args: { p_candidate_user_id: string; p_source_event_key: string; p_token_hash: string }
        Returns: string
      }
      assert_sensitive_policy_snapshot_match_v3: {
        Args: {
          p_expected_decision: string
          p_expected_matched_count: number
          p_expected_policy_version: string
          p_expected_rule_ids: string[]
          p_expected_rule_ids_truncated: boolean
          p_normalized_text: string
          p_scope: string
        }
        Returns: {
          decision: string
          matched_count: number
          policy_version: string
          rule_ids: string[]
          rule_ids_truncated: boolean
        }[]
      }
      validate_atomic_ai_safety_event_v3: {
        Args: {
          p_deployment_scope: string;p_expected_matched_count: number
          p_expected_policy_version: string;p_expected_rule_ids_truncated: boolean
          p_request_id: string;p_safety_event: Json;p_stage: string;p_user_id: string
        }
        Returns: string
      }
      insert_atomic_ai_safety_event_v3: {
        Args: { p_event_id: string;p_safety_event: Json }
        Returns: undefined
      }
      get_ai_generation_admission_replay_v3: {
        Args: { p_generation_id: string;p_input_fingerprint: string;p_stage: string;p_user_id: string }
        Returns: {
          attempt_count: number;cancel_requested_at: string | null;completed_at: string | null
          created_at: string;deployment_scope: string;error_message: string | null;id: string
          image_url: string | null;input: Json;mode: string;model: string;project_id: string | null
          prompt: string;started_at: string | null;status: string;updated_at: string;user_id: string | null
        }[]
        SetofOptions: { from: "*";to: "generation_jobs";isOneToOne: false;isSetofReturn: true }
      }
      admit_new_ai_generation_job_v3: {
        Args: {
          p_active_limit: number;p_daily_limit: number;p_expected_price_version: string
          p_job: Json;p_min_interval_ms: number;p_normalized_policy_text: string
          p_policy_decision: string;p_policy_matched_count: number;p_policy_rule_ids: string[]
          p_policy_rule_ids_truncated: boolean;p_policy_version: string;p_safety_event: Json
        }
        Returns: {
          attempt_count: number;cancel_requested_at: string | null;completed_at: string | null
          created_at: string;deployment_scope: string;error_message: string | null;id: string
          image_url: string | null;input: Json;mode: string;model: string;project_id: string | null
          prompt: string;started_at: string | null;status: string;updated_at: string;user_id: string | null
        }[]
        SetofOptions: { from: "*";to: "generation_jobs";isOneToOne: false;isSetofReturn: true }
      }
      admit_retry_ai_generation_job_v3: {
        Args: {
          p_active_limit: number;p_daily_limit: number;p_expected_price_version: string
          p_generation_id: string;p_min_interval_ms: number;p_normalized_policy_text: string
          p_policy_decision: string;p_policy_matched_count: number;p_policy_rule_ids: string[]
          p_policy_rule_ids_truncated: boolean;p_policy_version: string;p_safety_event: Json;p_user_id: string
        }
        Returns: {
          attempt_count: number;cancel_requested_at: string | null;completed_at: string | null
          created_at: string;deployment_scope: string;error_message: string | null;id: string
          image_url: string | null;input: Json;mode: string;model: string;project_id: string | null
          prompt: string;started_at: string | null;status: string;updated_at: string;user_id: string | null
        }[]
        SetofOptions: { from: "*";to: "generation_jobs";isOneToOne: false;isSetofReturn: true }
      }
      admit_new_ai_generation_job: {
        Args: {
          p_active_limit: number
          p_daily_limit: number
          p_job: Json
          p_min_interval_ms: number
        }
        Returns: {
          attempt_count: number
          cancel_requested_at: string | null
          completed_at: string | null
          created_at: string
          deployment_scope: string
          error_message: string | null
          id: string
          image_url: string | null
          input: Json
          mode: string
          model: string
          project_id: string | null
          prompt: string
          started_at: string | null
          status: string
          updated_at: string
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "generation_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      admit_retry_ai_generation_job: {
        Args: {
          p_active_limit: number
          p_daily_limit: number
          p_generation_id: string
          p_min_interval_ms: number
          p_user_id: string
        }
        Returns: {
          attempt_count: number
          cancel_requested_at: string | null
          completed_at: string | null
          created_at: string
          deployment_scope: string
          error_message: string | null
          id: string
          image_url: string | null
          input: Json
          mode: string
          model: string
          project_id: string | null
          prompt: string
          started_at: string | null
          status: string
          updated_at: string
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "generation_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_merchant_catalog_task: {
        Args: {
          p_deployment_scope?: string
          p_lease_seconds?: number
          p_worker_id: string
        }
        Returns: {
          attempt_count: number
          chunk_size: number
          completed_at: string | null
          created_at: string
          created_by: string | null
          deployment_scope: string
          failed_items: number
          id: string
          idempotency_key: string | null
          input: Json
          last_error: string | null
          lease_expires_at: string | null
          lease_owner: string | null
          max_attempts: number
          next_attempt_at: string | null
          processed_items: number
          request_fingerprint: string | null
          rollback_deadline: string | null
          rollback_supported: boolean
          rolled_back_at: string | null
          started_at: string | null
          status: string
          store_id: string
          succeeded_items: number
          task_type: string
          total_items: number
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "merchant_catalog_tasks"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_payment_refund_retry: {
        Args: {
          p_deployment_scope: string
          p_lease_seconds?: number
          p_provider: string
          p_worker_id: string
        }
        Returns: {
          after_sale_id: string
          amount: number
          attempt_count: number
          completed_at: string | null
          created_at: string
          currency: string
          deployment_scope: string
          failure_code: string | null
          failure_message: string | null
          id: string
          last_attempt_at: string | null
          lease_expires_at: string | null
          lease_owner: string | null
          max_attempts: number
          next_retry_at: string | null
          order_id: string
          payment_id: string | null
          provider: string
          provider_refund_id: string | null
          refund_no: string
          requested_at: string
          requested_by: string | null
          status: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "payment_refunds"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      cleanup_expired_ai_operational_data: {
        Args: { p_batch_size?: number }
        Returns: Json
      }
      preflight_checkout: {
        Args: { p_items: Json; p_user_id?: string }
        Returns: Json
      }
      get_product_review_summary: {
        Args: { p_product_id: string }
        Returns: Json
      }
      get_merchant_product_mutation_replay: {
        Args: {
          p_action: string
          p_actor_id: string
          p_idempotency_key: string
          p_request_fingerprint: string
          p_store_id: string
        }
        Returns: Json
      }
      get_merchant_product_mutation_replay_v2: {
        Args: {
          p_action: string
          p_actor_id: string
          p_idempotency_key: string
          p_request_fingerprint: string
          p_store_id: string
        }
        Returns: Json
      }
      create_merchant_product_idempotent: {
        Args: {
          p_actor_id: string
          p_idempotency_key: string
          p_product: Json
          p_request_fingerprint: string
          p_store_id: string
        }
        Returns: Json
      }
      create_merchant_product_idempotent_v2: {
        Args: {
          p_actor_id: string
          p_idempotency_key: string
          p_normalized_policy_text: string
          p_product: Json
          p_request_fingerprint: string
          p_store_id: string
        }
        Returns: Json
      }
      update_merchant_product_idempotent: {
        Args: {
          p_actor_id: string
          p_expected_updated_at: string
          p_idempotency_key: string
          p_patch: Json
          p_product_id: string
          p_request_fingerprint: string
          p_store_id: string
        }
        Returns: Json
      }
      update_merchant_product_idempotent_v2: {
        Args: {
          p_actor_id: string
          p_expected_updated_at: string
          p_idempotency_key: string
          p_normalized_policy_text: string
          p_patch: Json
          p_product_id: string
          p_request_fingerprint: string
          p_store_id: string
        }
        Returns: Json
      }
      create_order: {
        Args: {
          p_address_id?: string
          p_idempotency_key: string
          p_items: Json
          p_note?: string
          p_request_fingerprint: string
          p_user_id?: string
        }
        Returns: string
      }
      create_after_sale_request_idempotent: {
        Args: {
          p_evidence: Json
          p_fulfillment_id: string
          p_idempotency_key: string
          p_reason: string
          p_reason_code: string
          p_request_fingerprint: string
          p_request_type: string
          p_user_id: string
        }
        Returns: string
      }
      create_store_settlement_batch: {
        Args: {
          p_actor_id: string
          p_currency: string
          p_cutoff_at: string
          p_idempotency_key: string
          p_request_fingerprint: string
          p_store_id: string
        }
        Returns: string
      }
      apply_payment_refund_provider_result: {
        Args: {
          p_failure_code: string | null
          p_failure_message: string | null
          p_metadata: Json
          p_occurred_at: string
          p_payload_hash: string | null
          p_provider: string
          p_provider_event_id: string
          p_provider_refund_id: string | null
          p_refund_id: string | null
          p_signature_verified: boolean
          p_status: string
        }
        Returns: string
      }
      get_ai_operations_snapshot: {
        Args: { p_worker_stale_seconds?: number }
        Returns: Json
      }
      get_ai_operations_snapshot_for_scope: {
        Args: {
          p_deployment_scope?: string
          p_worker_stale_seconds?: number
        }
        Returns: Json
      }
      get_app_schema_version: { Args: never; Returns: string }
      import_settlement_reconciliation: {
        Args: {
          p_actor_id: string
          p_file_sha256: string
          p_filename: string
          p_idempotency_key: string
          p_provider: string
          p_request_fingerprint: string
          p_rows: Json
        }
        Returns: string
      }
      release_display_generation_angle: {
        Args: {
          p_angle: string
          p_generation_id: string
          p_session_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      reserve_display_generation_angle: {
        Args: {
          p_angle: string
          p_generation_id: string
          p_session_id: string
          p_user_id: string
        }
        Returns: string
      }
      request_settlement_adjustment: {
        Args: {
          p_actor_id: string
          p_amount: number
          p_idempotency_key: string
          p_item_id: string
          p_reason: string
          p_request_fingerprint: string
        }
        Returns: string
      }
      review_product_version: {
        Args: {
          p_admin_id: string
          p_decision: string
          p_product_id: string
          p_reason: string
          p_review_version_id: string
        }
        Returns: undefined
      }
      review_product_version_v2: {
        Args: {
          p_admin_id: string
          p_decision: string
          p_normalized_policy_text: string
          p_policy_decision: string
          p_policy_matched_count: number
          p_policy_rule_ids: string[]
          p_policy_rule_ids_truncated: boolean
          p_policy_version: string | null
          p_product_id: string
          p_reason: string | null
          p_review_version_id: string
        }
        Returns: undefined
      }
      review_product_versions_batch_idempotent: {
        Args: {
          p_actor_id: string
          p_decision: string
          p_idempotency_key: string
          p_items: Json
          p_reason: string
          p_request_fingerprint: string
        }
        Returns: string
      }
      review_product_versions_batch_idempotent_v2: {
        Args: {
          p_actor_id: string
          p_decision: string
          p_idempotency_key: string
          p_items: Json
          p_reason: string | null
          p_request_fingerprint: string
        }
        Returns: string
      }
      submit_product_governance_appeal_idempotent: {
        Args: {
          p_actor_id: string
          p_product_id: string
          p_reason: string
          p_source_event_key: string
          p_store_id: string
        }
        Returns: string
      }
      restore_order_inventory: {
        Args: { p_order_id: string; p_reason: string }
        Returns: number
      }
      transition_order: {
        Args: {
          p_action: string
          p_actor_id: string
          p_note?: string
          p_order_id: string
          p_tracking_carrier?: string
          p_tracking_no?: string
        }
        Returns: string
      }
      transition_order_idempotent: {
        Args: {
          p_action: string
          p_actor_id: string
          p_idempotency_key: string
          p_note?: string
          p_order_id: string
          p_request_fingerprint: string
          p_tracking_carrier?: string
          p_tracking_no?: string
        }
        Returns: string
      }
      transition_after_sale_request_idempotent: {
        Args: {
          p_action: string
          p_actor_id: string
          p_actor_role: string
          p_approved_amount: number
          p_evidence: Json
          p_idempotency_key: string
          p_note: string
          p_request_fingerprint: string
          p_request_id: string
          p_store_id: string
        }
        Returns: string
      }
      transition_after_sale_operation_idempotent: {
        Args: {
          p_action: string
          p_actor_id: string
          p_actor_role: string
          p_idempotency_key: string
          p_note: string
          p_payload: Json
          p_request_fingerprint: string
          p_request_id: string
          p_store_id: string | null
        }
        Returns: string
      }
      transition_store_settlement_batch: {
        Args: {
          p_action: string
          p_actor_id: string
          p_batch_id: string
          p_idempotency_key: string
          p_note: string
          p_payout_provider: string
          p_payout_reference: string
          p_request_fingerprint: string
        }
        Returns: string
      }
      transition_settlement_adjustment: {
        Args: {
          p_action: string
          p_actor_id: string
          p_adjustment_id: string
          p_idempotency_key: string
          p_note: string
          p_request_fingerprint: string
        }
        Returns: string
      }
      transition_order_with_notification: {
        Args: {
          p_action: string
          p_actor_id: string
          p_note?: string
          p_order_id: string
          p_tracking_carrier?: string
          p_tracking_no?: string
        }
        Returns: string
      }
      transition_store_governance_idempotent: {
        Args: {
          p_action: string
          p_actor_id: string
          p_reason: string
          p_source_event_key: string
          p_store_id: string
        }
        Returns: string
      }
      update_store_qualification_idempotent: {
        Args: {
          p_actor_id: string
          p_expires_at: string
          p_qualification_number: string
          p_qualification_type: string
          p_reason: string
          p_source_event_key: string
          p_store_id: string
        }
        Returns: string
      }
      transition_product_governance_idempotent: {
        Args: {
          p_action: string
          p_actor_id: string
          p_appeal_id?: string | null
          p_product_id: string
          p_reason: string
          p_source_event_key: string
        }
        Returns: string
      }
      transition_store_fulfillment: {
        Args: {
          p_action: string
          p_actor_id: string
          p_fulfillment_id: string
          p_note?: string
          p_store_id: string
          p_tracking_carrier?: string
          p_tracking_no?: string
        }
        Returns: string
      }
      transition_store_fulfillment_idempotent: {
        Args: {
          p_action: string
          p_actor_id: string
          p_fulfillment_id: string
          p_idempotency_key: string
          p_note?: string
          p_request_fingerprint: string
          p_store_id: string
          p_tracking_carrier?: string
          p_tracking_no?: string
        }
        Returns: string
      }
      transition_store_fulfillment_stage_idempotent: {
        Args: {
          p_action: string
          p_actor_id: string
          p_consumer_note?: string
          p_fulfillment_id: string
          p_idempotency_key: string
          p_internal_note?: string
          p_request_fingerprint: string
          p_store_id: string
          p_tracking_carrier?: string
          p_tracking_no?: string
        }
        Returns: string
      }
      transition_store_fulfillment_with_notification: {
        Args: {
          p_action: string
          p_actor_id: string
          p_fulfillment_id: string
          p_note?: string
          p_store_id: string
          p_tracking_carrier?: string
          p_tracking_no?: string
        }
        Returns: string
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
