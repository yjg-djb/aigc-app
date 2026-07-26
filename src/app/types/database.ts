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
      ai_content_safety_events: {
        Row: {
          categories: string[]
          created_at: string
          decision: string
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
          generation_id: string
          id: string
          request_kind: string
          user_id: string
        }
        Insert: {
          created_at?: string
          generation_id: string
          id?: string
          request_kind: string
          user_id: string
        }
        Update: {
          created_at?: string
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
      ai_worker_heartbeats: {
        Row: {
          current_job_id: string | null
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
          created_at: string
          id: string
          payload: Json
          product_id: string | null
          status: string
          title: string | null
          updated_at: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          payload?: Json
          product_id?: string | null
          status?: string
          title?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          payload?: Json
          product_id?: string | null
          status?: string
          title?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "creation_projects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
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
          error_message: string | null
          id: string
          image_url: string | null
          input: Json
          mode: string
          model: string
          project_id: string | null
          prompt: string
          status: string
          started_at: string | null
          updated_at: string
          user_id: string | null
        }
        Insert: {
          attempt_count?: number
          cancel_requested_at?: string | null
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          image_url?: string | null
          input?: Json
          mode?: string
          model: string
          project_id?: string | null
          prompt: string
          status?: string
          started_at?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          attempt_count?: number
          cancel_requested_at?: string | null
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          image_url?: string | null
          input?: Json
          mode?: string
          model?: string
          project_id?: string | null
          prompt?: string
          status?: string
          started_at?: string | null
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
          created_at: string
          data: Json
          id: string
          is_read: boolean
          title: string
          type: string
          user_id: string
        }
        Insert: {
          body?: string
          created_at?: string
          data?: Json
          id?: string
          is_read?: boolean
          title: string
          type: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          data?: Json
          id?: string
          is_read?: boolean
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
      order_fulfillments: {
        Row: {
          cancelled_at: string | null
          completed_at: string | null
          created_at: string
          id: string
          merchant_note: string
          order_id: string
          processing_at: string | null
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
          created_at?: string
          id?: string
          merchant_note?: string
          order_id: string
          processing_at?: string | null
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
          created_at?: string
          id?: string
          merchant_note?: string
          order_id?: string
          processing_at?: string | null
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
      product_variants: {
        Row: {
          attributes: Json
          created_at: string
          id: string
          name: string
          price: number
          product_id: string
          sku: string | null
          stock: number
        }
        Insert: {
          attributes?: Json
          created_at?: string
          id?: string
          name: string
          price?: number
          product_id: string
          sku?: string | null
          stock?: number
        }
        Update: {
          attributes?: Json
          created_at?: string
          id?: string
          name?: string
          price?: number
          product_id?: string
          sku?: string | null
          stock?: number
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
      products: {
        Row: {
          base_price: number
          category: string
          cover_url: string | null
          created_at: string
          currency: string
          customizable: boolean
          customization_schema: Json
          description: string | null
          gallery: Json
          id: string
          metadata: Json
          name: string
          review_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          resource_type: string
          sku: string | null
          status: string
          store_id: string | null
          submitted_at: string | null
          updated_at: string
        }
        Insert: {
          base_price?: number
          category: string
          cover_url?: string | null
          created_at?: string
          currency?: string
          customizable?: boolean
          customization_schema?: Json
          description?: string | null
          gallery?: Json
          id?: string
          metadata?: Json
          name: string
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          resource_type?: string
          sku?: string | null
          status?: string
          store_id?: string | null
          submitted_at?: string | null
          updated_at?: string
        }
        Update: {
          base_price?: number
          category?: string
          cover_url?: string | null
          created_at?: string
          currency?: string
          customizable?: boolean
          customization_schema?: Json
          description?: string | null
          gallery?: Json
          id?: string
          metadata?: Json
          name?: string
          review_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          resource_type?: string
          sku?: string | null
          status?: string
          store_id?: string | null
          submitted_at?: string | null
          updated_at?: string
        }
        Relationships: [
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
      profiles: {
        Row: {
          avatar_url: string | null
          bio: string | null
          created_at: string
          display_name: string
          id: string
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name?: string
          id: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name?: string
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      stores: {
        Row: {
          application: Json
          created_at: string
          description: string | null
          id: string
          logo_url: string | null
          name: string
          owner_id: string | null
          rejection_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          slug: string
          status: string
          store_type: string
          submitted_at: string | null
          updated_at: string
        }
        Insert: {
          application?: Json
          created_at?: string
          description?: string | null
          id?: string
          logo_url?: string | null
          name: string
          owner_id?: string | null
          rejection_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          slug: string
          status?: string
          store_type: string
          submitted_at?: string | null
          updated_at?: string
        }
        Update: {
          application?: Json
          created_at?: string
          description?: string | null
          id?: string
          logo_url?: string | null
          name?: string
          owner_id?: string | null
          rejection_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          slug?: string
          status?: string
          store_type?: string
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
      }
      cleanup_expired_ai_operational_data: {
        Args: { p_batch_size?: number }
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
      get_ai_operations_snapshot: {
        Args: { p_worker_stale_seconds?: number }
        Returns: Json
      }
      get_app_schema_version: {
        Args: never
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
      restore_order_inventory: {
        Args: {
          p_order_id: string
          p_reason: string
        }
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
