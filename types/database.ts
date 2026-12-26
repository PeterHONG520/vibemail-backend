export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      message_reconciliations: {
        Row: {
          created_at: string;
          id: string;
          is_read: boolean;
          message_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          is_read: boolean;
          message_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_read?: boolean;
          message_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'message_reconciliations_user_id_message_id_fkey';
            columns: ['user_id', 'message_id'];
            isOneToOne: false;
            referencedRelation: 'messages';
            referencedColumns: ['user_id', 'gmail_message_id'];
          },
        ];
      };
      messages: {
        Row: {
          body_html: string | null;
          body_plain: string | null;
          created_at: string;
          from_header: string | null;
          gmail_history_id: string | null;
          gmail_message_id: string;
          internal_date: string;
          is_read: boolean;
          is_starred: boolean;
          label_ids: string[];
          remote_deleted: boolean;
          sent_by_app: boolean;
          snippet: string;
          subject: string;
          thread_id: string;
          to_addresses: string[];
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          body_html?: string | null;
          body_plain?: string | null;
          created_at?: string;
          from_header?: string | null;
          gmail_history_id?: string | null;
          gmail_message_id: string;
          internal_date: string;
          is_read: boolean;
          is_starred: boolean;
          label_ids?: string[];
          remote_deleted?: boolean;
          sent_by_app?: boolean;
          snippet?: string;
          subject?: string;
          thread_id: string;
          to_addresses?: string[];
          updated_at?: string;
          user_id: string;
        };
        Update: {
          body_html?: string | null;
          body_plain?: string | null;
          created_at?: string;
          from_header?: string | null;
          gmail_history_id?: string | null;
          gmail_message_id?: string;
          internal_date?: string;
          is_read?: boolean;
          is_starred?: boolean;
          label_ids?: string[];
          remote_deleted?: boolean;
          sent_by_app?: boolean;
          snippet?: string;
          subject?: string;
          thread_id?: string;
          to_addresses?: string[];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'messages_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      oauth_exchange_codes: {
        Row: {
          consumed_at: string | null;
          digest: string;
          expires_at: string;
          state_hash: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          consumed_at?: string | null;
          digest: string;
          expires_at: string;
          state_hash: string;
          user_id: string;
        };
        Update: {
          consumed_at?: string | null;
          digest?: string;
          expires_at?: string;
          state_hash?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'oauth_exchange_codes_state_hash_fkey';
            columns: ['state_hash'];
            isOneToOne: true;
            referencedRelation: 'oauth_flows';
            referencedColumns: ['state_hash'];
          },
          {
            foreignKeyName: 'oauth_exchange_codes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      oauth_flows: {
        Row: {
          browser_hash: string;
          consumed_at: string | null;
          expires_at: string;
          nonce: string;
          state_hash: string;
          verifier: string;
        };
        ComputedFields: never;
        Insert: {
          browser_hash: string;
          consumed_at?: string | null;
          expires_at: string;
          nonce: string;
          state_hash: string;
          verifier: string;
        };
        Update: {
          browser_hash?: string;
          consumed_at?: string | null;
          expires_at?: string;
          nonce?: string;
          state_hash?: string;
          verifier?: string;
        };
        Relationships: [];
      };
      send_requests: {
        Row: {
          created_at: string;
          digest: string;
          idempotency_key: string;
          result: Json | null;
          rfc_message_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          digest: string;
          idempotency_key: string;
          result?: Json | null;
          rfc_message_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          digest?: string;
          idempotency_key?: string;
          result?: Json | null;
          rfc_message_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'send_requests_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      sync_jobs: {
        Row: {
          attempts: number;
          coverage_gap: boolean;
          id: string;
          kind: string;
          run_at: string;
          status: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          coverage_gap?: boolean;
          id?: string;
          kind: string;
          run_at?: string;
          status?: string;
          user_id: string;
        };
        Update: {
          attempts?: number;
          coverage_gap?: boolean;
          id?: string;
          kind?: string;
          run_at?: string;
          status?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'sync_jobs_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      users: {
        Row: {
          access_token: string;
          created_at: string;
          email: string;
          google_id: string;
          history_id: string | null;
          id: string;
          oauth_status: string;
          refresh_token: string;
          sync_lease_expires_at: string | null;
          sync_lease_owner: string | null;
          sync_status: string;
          token_expiry: string;
          updated_at: string;
          watch_expiry: string | null;
          watch_history_id: string | null;
          watch_resource_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          access_token: string;
          created_at?: string;
          email: string;
          google_id: string;
          history_id?: string | null;
          id?: string;
          oauth_status?: string;
          refresh_token: string;
          sync_lease_expires_at?: string | null;
          sync_lease_owner?: string | null;
          sync_status?: string;
          token_expiry: string;
          updated_at?: string;
          watch_expiry?: string | null;
          watch_history_id?: string | null;
          watch_resource_id?: string | null;
        };
        Update: {
          access_token?: string;
          created_at?: string;
          email?: string;
          google_id?: string;
          history_id?: string | null;
          id?: string;
          oauth_status?: string;
          refresh_token?: string;
          sync_lease_expires_at?: string | null;
          sync_lease_owner?: string | null;
          sync_status?: string;
          token_expiry?: string;
          updated_at?: string;
          watch_expiry?: string | null;
          watch_history_id?: string | null;
          watch_resource_id?: string | null;
        };
        Relationships: [];
      };
      webhook_events: {
        Row: {
          created_at: string;
          history_id: string;
          message_id: string;
          subscription: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          history_id: string;
          message_id: string;
          subscription: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          history_id?: string;
          message_id?: string;
          subscription?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'webhook_events_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      alert_history_gap: { Args: { job: Json }; Returns: undefined };
      begin_read_change: {
        Args: { is_read: boolean; message_id: string; user_id: string };
        Returns: string;
      };
      claim_gmail_job: { Args: Record<PropertyKey, never>; Returns: Json };
      consume_login_flow: {
        Args: { browser: string; state: string };
        Returns: Json;
      };
      consume_login_ticket: {
        Args: { browser: string; digest: string };
        Returns: string;
      };
      enqueue_gmail_notice: { Args: { notice: Json }; Returns: undefined };
      finish_gmail_job: {
        Args: { cursor: string; job: Json };
        Returns: undefined;
      };
      finish_read_change: {
        Args: {
          is_read: boolean;
          labels: string[];
          message_id: string;
          task: string;
          user_id: string;
        };
        Returns: boolean;
      };
      finish_send: {
        Args: { request: Json; result: Json };
        Returns: undefined;
      };
      is_active_user: { Args: { user_id: string }; Returns: boolean };
      is_app_sent: { Args: { id: string; job: Json }; Returns: boolean };
      issue_ticket_and_queue_initial_sync: {
        Args: {
          browser: string;
          digest: string;
          state: string;
          ttl_seconds: number;
          user_id: string;
        };
        Returns: undefined;
      };
      list_stored_ids: { Args: { job: Json }; Returns: string[] };
      remove_or_mark_deleted: {
        Args: { id: string; job: Json };
        Returns: undefined;
      };
      require_gmail_job: { Args: { job: Json }; Returns: string };
      reserve_send: { Args: { request: Json }; Returns: Json };
      retry_gmail_job: { Args: { job: Json }; Returns: undefined };
      save_login_flow: { Args: { flow: Json }; Returns: undefined };
      update_history_id: {
        Args: { history_id: string; user_id: string };
        Returns: undefined;
      };
      upsert_message: {
        Args: { message: Json; user_id: string };
        Returns: undefined;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  'public'
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] &
        DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] &
        DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema['Enums']
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema['CompositeTypes']
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
