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
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      extract_job_cleanup_queue: {
        Row: {
          created_at: string
          job_id: string
          purge_after: string
          reason: string
          storage_attempt_count: number
          storage_completed_at: string | null
          storage_job_updated_at: string | null
          storage_last_error_code: string | null
          storage_lease_expires_at: string | null
          storage_lease_owner: string | null
          storage_lease_token: string | null
          storage_next_attempt_at: string
          storage_state: string
          tombstone_purge_after: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          job_id: string
          purge_after: string
          reason: string
          storage_attempt_count?: number
          storage_completed_at?: string | null
          storage_job_updated_at?: string | null
          storage_last_error_code?: string | null
          storage_lease_expires_at?: string | null
          storage_lease_owner?: string | null
          storage_lease_token?: string | null
          storage_next_attempt_at?: string
          storage_state?: string
          tombstone_purge_after: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          job_id?: string
          purge_after?: string
          reason?: string
          storage_attempt_count?: number
          storage_completed_at?: string | null
          storage_job_updated_at?: string | null
          storage_last_error_code?: string | null
          storage_lease_expires_at?: string | null
          storage_lease_owner?: string | null
          storage_lease_token?: string | null
          storage_next_attempt_at?: string
          storage_state?: string
          tombstone_purge_after?: string
          updated_at?: string
        }
        Relationships: []
      }
      extract_job_maintenance_state: {
        Row: {
          action: string
          last_attempt_at: string
          last_status: string
          last_success_at: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          last_attempt_at: string
          last_status: string
          last_success_at?: string | null
        }
        Update: {
          action?: string
          last_attempt_at?: string
          last_status?: string
          last_success_at?: string | null
        }
        Relationships: []
      }
      extract_jobs: {
        Row: {
          backend_dispatched_at: string | null
          backend_job_id: string | null
          backend_last_checked_at: string | null
          backend_terminal_at: string | null
          client_request_id: string | null
          created_at: string
          error_code: string | null
          error_message: string | null
          failed_at: string | null
          file_count: number
          id: string
          intent_digest: string | null
          last_error: string | null
          next_reconcile_at: string | null
          payload_scrubbed_at: string | null
          result: Json | null
          retry_count: number
          start_dispatch_claimed_at: string | null
          status: string
          updated_at: string
          upload_completed_at: string | null
          upload_lease_expires_at: string | null
          upload_lease_token: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          backend_dispatched_at?: string | null
          backend_job_id?: string | null
          backend_last_checked_at?: string | null
          backend_terminal_at?: string | null
          client_request_id?: string | null
          created_at?: string
          error_code?: string | null
          error_message?: string | null
          failed_at?: string | null
          file_count?: number
          id?: string
          intent_digest?: string | null
          last_error?: string | null
          next_reconcile_at?: string | null
          payload_scrubbed_at?: string | null
          result?: Json | null
          retry_count?: number
          start_dispatch_claimed_at?: string | null
          status?: string
          updated_at?: string
          upload_completed_at?: string | null
          upload_lease_expires_at?: string | null
          upload_lease_token?: string | null
          user_id?: string | null
        }
        Update: {
          backend_dispatched_at?: string | null
          backend_job_id?: string | null
          backend_last_checked_at?: string | null
          backend_terminal_at?: string | null
          client_request_id?: string | null
          created_at?: string
          error_code?: string | null
          error_message?: string | null
          failed_at?: string | null
          file_count?: number
          id?: string
          intent_digest?: string | null
          last_error?: string | null
          next_reconcile_at?: string | null
          payload_scrubbed_at?: string | null
          result?: Json | null
          retry_count?: number
          start_dispatch_claimed_at?: string | null
          status?: string
          updated_at?: string
          upload_completed_at?: string | null
          upload_lease_expires_at?: string | null
          upload_lease_token?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          company: string | null
          created_at: string
          email: string
          full_name: string | null
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company?: string | null
          created_at?: string
          email: string
          full_name?: string | null
          id: string
          updated_at?: string
        }
        Update: {
          company?: string | null
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      user_consents: {
        Row: {
          accepted: boolean
          accepted_at: string
          consent_type: Database["public"]["Enums"]["consent_type"]
          context: Json | null
          id: string
          user_agent: string | null
          user_id: string
          version: string
        }
        ComputedFields: never
        Insert: {
          accepted?: boolean
          accepted_at?: string
          consent_type: Database["public"]["Enums"]["consent_type"]
          context?: Json | null
          id?: string
          user_agent?: string | null
          user_id: string
          version: string
        }
        Update: {
          accepted?: boolean
          accepted_at?: string
          consent_type?: Database["public"]["Enums"]["consent_type"]
          context?: Json | null
          id?: string
          user_agent?: string | null
          user_id?: string
          version?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_extract_job_cleanup: {
        Args: {
          p_limit?: number
          p_preferred_job_id?: string
          p_worker_id: string
        }
        Returns: {
          attempt_count: number
          job_id: string
          job_updated_at: string
          lease_token: string
          ownerless: boolean
        }[]
      }
      claim_extract_jobs_for_reconciliation: {
        Args: { p_limit?: number }
        Returns: {
          backend_dispatched_at: string
          backend_job_id: string
          backend_last_checked_at: string
          backend_terminal_at: string
          client_request_id: string
          created_at: string
          error_code: string
          error_message: string
          id: string
          intent_digest: string
          next_reconcile_at: string
          payload_scrubbed_at: string
          result: Json
          retry_count: number
          status: string
          updated_at: string
          upload_completed_at: string
          user_id: string
        }[]
      }
      complete_extract_job_storage_cleanup: {
        Args: {
          p_job_id: string
          p_job_updated_at: string
          p_lease_token: string
        }
        Returns: string
      }
      complete_extract_job_upload: {
        Args: {
          p_client_request_id: string
          p_intent_digest: string
          p_job_id: string
          p_upload_lease_token: string
          p_user_id: string
        }
        Returns: boolean
      }
      expire_stale_extract_job_starts: {
        Args: { p_limit?: number }
        Returns: number
      }
      fail_extract_job_storage_cleanup: {
        Args: { p_error_code: string; p_job_id: string; p_lease_token: string }
        Returns: boolean
      }
      get_extract_job_ops_readiness_v2: {
        Args: Record<PropertyKey, never>
        Returns: {
          cleanup_backlog_bucket: string
          cleanup_backlog_count: number
          cleanup_last_status: string
          cleanup_last_success_age_seconds: number
          cron_active: boolean
          cron_configured: boolean
          operational_ready: boolean
          predeploy_ready: boolean
          protocol_version: string
          reconcile_last_status: string
          reconcile_last_success_age_seconds: number
          vault_configured: boolean
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      invoke_extract_maintenance: {
        Args: { p_action: string }
        Returns: boolean
      }
      is_extract_job_payload_retained: {
        Args: { p_job_id: string }
        Returns: boolean
      }
      purge_retained_extract_jobs: {
        Args: { p_limit?: number }
        Returns: number
      }
      record_extract_job_maintenance_run_v2: {
        Args: { p_action: string; p_status: string }
        Returns: boolean
      }
      reserve_extract_job_start: {
        Args: {
          p_client_request_id: string
          p_file_count: number
          p_intent_digest: string
          p_job_id: string
          p_user_id: string
        }
        Returns: {
          admitted: boolean
          created: boolean
          intent_matches: boolean
          job_id: string
          retry_after_seconds: number
          upload_completed: boolean
          upload_lease_token: string
        }[]
      }
      sync_extract_maintenance_vault: {
        Args: { p_secret: string; p_url: string }
        Returns: boolean
      }
    }
    Enums: {
      app_role: "admin" | "user"
      consent_type:
        | "signup_terms_privacy"
        | "upload_data_responsibility"
        | "upload_ai_acknowledgement"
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "user"],
      consent_type: [
        "signup_terms_privacy",
        "upload_data_responsibility",
        "upload_ai_acknowledgement",
      ],
    },
  },
} as const
