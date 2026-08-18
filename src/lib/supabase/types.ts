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
      admin_invites: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string | null
          revoked_at: string | null
          revoked_by: string | null
          role: string
          token_hash: string
        }
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          role?: string
          token_hash: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          role?: string
          token_hash?: string
        }
        Relationships: []
      }
      ambassadors: {
        Row: {
          active: boolean
          email: string
          events_hosted: number
          full_name: string
          id: string
          joined_at: string
          referrals_count: number
          university: string
          user_id: string | null
        }
        Insert: {
          active?: boolean
          email: string
          events_hosted?: number
          full_name: string
          id?: string
          joined_at?: string
          referrals_count?: number
          university: string
          user_id?: string | null
        }
        Update: {
          active?: boolean
          email?: string
          events_hosted?: number
          full_name?: string
          id?: string
          joined_at?: string
          referrals_count?: number
          university?: string
          user_id?: string | null
        }
        Relationships: []
      }
      applicants: {
        Row: {
          availability: string | null
          city: string | null
          consent_beta: boolean
          consent_community: boolean
          consent_research: boolean
          country: string | null
          created_at: string
          data_deletion_requested_at: string | null
          data_export_requested_at: string | null
          data_retention_until: string | null
          draft: boolean
          email: string
          email_verified_at: string | null
          full_name: string
          gdpr_consent_at: string | null
          gdpr_consent_ip: unknown
          github_url: string | null
          id: string
          linkedin_url: string | null
          phone: string | null
          portfolio_url: string | null
          referrer: string | null
          role_interests: string[]
          role_other: string | null
          source: string | null
          state: string | null
          status: Database["public"]["Enums"]["application_status"]
          submitted_at: string | null
          twitter_url: string | null
          university: string | null
          updated_at: string
          user_id: string | null
        }
        Insert: {
          availability?: string | null
          city?: string | null
          consent_beta?: boolean
          consent_community?: boolean
          consent_research?: boolean
          country?: string | null
          created_at?: string
          data_deletion_requested_at?: string | null
          data_export_requested_at?: string | null
          data_retention_until?: string | null
          draft?: boolean
          email: string
          email_verified_at?: string | null
          full_name: string
          gdpr_consent_at?: string | null
          gdpr_consent_ip?: unknown
          github_url?: string | null
          id?: string
          linkedin_url?: string | null
          phone?: string | null
          portfolio_url?: string | null
          referrer?: string | null
          role_interests?: string[]
          role_other?: string | null
          source?: string | null
          state?: string | null
          status?: Database["public"]["Enums"]["application_status"]
          submitted_at?: string | null
          twitter_url?: string | null
          university?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          availability?: string | null
          city?: string | null
          consent_beta?: boolean
          consent_community?: boolean
          consent_research?: boolean
          country?: string | null
          created_at?: string
          data_deletion_requested_at?: string | null
          data_export_requested_at?: string | null
          data_retention_until?: string | null
          draft?: boolean
          email?: string
          email_verified_at?: string | null
          full_name?: string
          gdpr_consent_at?: string | null
          gdpr_consent_ip?: unknown
          github_url?: string | null
          id?: string
          linkedin_url?: string | null
          phone?: string | null
          portfolio_url?: string | null
          referrer?: string | null
          role_interests?: string[]
          role_other?: string | null
          source?: string | null
          state?: string | null
          status?: Database["public"]["Enums"]["application_status"]
          submitted_at?: string | null
          twitter_url?: string | null
          university?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          actor_email: string | null
          actor_id: string | null
          after: Json | null
          before: Json | null
          context: Json | null
          created_at: string
          entity_id: string | null
          entity_type: string
          id: string
        }
        Insert: {
          action: string
          actor_email?: string | null
          actor_id?: string | null
          after?: Json | null
          before?: Json | null
          context?: Json | null
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: string
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_id?: string | null
          after?: Json | null
          before?: Json | null
          context?: Json | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
        }
        Relationships: []
      }
      beta_invites: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string | null
          revoked_at: string | null
          token_hash: string
          waitlist_id: string | null
        }
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          revoked_at?: string | null
          token_hash: string
          waitlist_id?: string | null
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          revoked_at?: string | null
          token_hash?: string
          waitlist_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "beta_invites_waitlist_id_fkey"
            columns: ["waitlist_id"]
            isOneToOne: false
            referencedRelation: "waitlist"
            referencedColumns: ["id"]
          },
        ]
      }
      beta_testers: {
        Row: {
          bugs_found: number
          email: string
          feedback_count: number
          full_name: string | null
          id: string
          joined_at: string
          last_active: string | null
          level: Database["public"]["Enums"]["beta_tester_level"]
          suggestions: number
          user_id: string | null
        }
        Insert: {
          bugs_found?: number
          email: string
          feedback_count?: number
          full_name?: string | null
          id?: string
          joined_at?: string
          last_active?: string | null
          level?: Database["public"]["Enums"]["beta_tester_level"]
          suggestions?: number
          user_id?: string | null
        }
        Update: {
          bugs_found?: number
          email?: string
          feedback_count?: number
          full_name?: string | null
          id?: string
          joined_at?: string
          last_active?: string | null
          level?: Database["public"]["Enums"]["beta_tester_level"]
          suggestions?: number
          user_id?: string | null
        }
        Relationships: []
      }
      bug_reports: {
        Row: {
          created_at: string
          description: string | null
          email: string | null
          id: string
          reporter_id: string | null
          severity: Database["public"]["Enums"]["bug_severity"]
          status: Database["public"]["Enums"]["bug_status"]
          title: string
          updated_at: string
          url: string | null
        }
        Insert: {
          created_at?: string
          description?: string | null
          email?: string | null
          id?: string
          reporter_id?: string | null
          severity?: Database["public"]["Enums"]["bug_severity"]
          status?: Database["public"]["Enums"]["bug_status"]
          title: string
          updated_at?: string
          url?: string | null
        }
        Update: {
          created_at?: string
          description?: string | null
          email?: string | null
          id?: string
          reporter_id?: string | null
          severity?: Database["public"]["Enums"]["bug_severity"]
          status?: Database["public"]["Enums"]["bug_status"]
          title?: string
          updated_at?: string
          url?: string | null
        }
        Relationships: []
      }
      candidate_answers: {
        Row: {
          answer: string | null
          applicant_id: string
          audio_file_id: string | null
          audio_storage_consent_at: string | null
          audio_storage_consent_given: boolean
          created_at: string
          edited_after_transcription: boolean
          id: string
          input_method: string
          metadata: Json | null
          original_transcript: string | null
          question_key: string
          step: number
          transcript_confidence: number | null
          updated_at: string
          voice_consent_at: string | null
          voice_consent_given: boolean
          voice_provider: string | null
        }
        Insert: {
          answer?: string | null
          applicant_id: string
          audio_file_id?: string | null
          audio_storage_consent_at?: string | null
          audio_storage_consent_given?: boolean
          created_at?: string
          edited_after_transcription?: boolean
          id?: string
          input_method?: string
          metadata?: Json | null
          original_transcript?: string | null
          question_key: string
          step: number
          transcript_confidence?: number | null
          updated_at?: string
          voice_consent_at?: string | null
          voice_consent_given?: boolean
          voice_provider?: string | null
        }
        Update: {
          answer?: string | null
          applicant_id?: string
          audio_file_id?: string | null
          audio_storage_consent_at?: string | null
          audio_storage_consent_given?: boolean
          created_at?: string
          edited_after_transcription?: boolean
          id?: string
          input_method?: string
          metadata?: Json | null
          original_transcript?: string | null
          question_key?: string
          step?: number
          transcript_confidence?: number | null
          updated_at?: string
          voice_consent_at?: string | null
          voice_consent_given?: boolean
          voice_provider?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "candidate_answers_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
          },
        ]
      }
      candidate_audio_submissions: {
        Row: {
          applicant_id: string
          audio_storage_consent_given: boolean
          consent_given: boolean
          created_at: string
          deleted_at: string | null
          duration_seconds: number | null
          id: string
          provider: string | null
          question_id: string
          storage_path: string | null
          transcript: string | null
        }
        Insert: {
          applicant_id: string
          audio_storage_consent_given?: boolean
          consent_given?: boolean
          created_at?: string
          deleted_at?: string | null
          duration_seconds?: number | null
          id?: string
          provider?: string | null
          question_id: string
          storage_path?: string | null
          transcript?: string | null
        }
        Update: {
          applicant_id?: string
          audio_storage_consent_given?: boolean
          consent_given?: boolean
          created_at?: string
          deleted_at?: string | null
          duration_seconds?: number | null
          id?: string
          provider?: string | null
          question_id?: string
          storage_path?: string | null
          transcript?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "candidate_audio_submissions_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
          },
        ]
      }
      candidate_feedback_reports: {
        Row: {
          applicant_id: string
          approved_at: string | null
          approved_by: string | null
          communication_feedback: string | null
          created_at: string
          edited_at: string | null
          edited_by: string | null
          email_version: string | null
          encouragement: string | null
          feedback_status: string
          feedback_summary: string | null
          flagged_phrases: Json | null
          future_fit_note: string | null
          generated_at: string | null
          generated_by_ai: boolean
          id: string
          improvement_areas: Json | null
          interview_id: string
          recommended_learning_areas: Json | null
          recommended_resources: Json | null
          role_applied_for: string | null
          role_specific_feedback: string | null
          safety_issues: Json | null
          safety_status: string
          sent_at: string | null
          sent_by: string | null
          strengths: Json | null
          suggested_next_steps: Json | null
          thank_you_message: string | null
          updated_at: string
          what_went_well: Json | null
        }
        Insert: {
          applicant_id: string
          approved_at?: string | null
          approved_by?: string | null
          communication_feedback?: string | null
          created_at?: string
          edited_at?: string | null
          edited_by?: string | null
          email_version?: string | null
          encouragement?: string | null
          feedback_status?: string
          feedback_summary?: string | null
          flagged_phrases?: Json | null
          future_fit_note?: string | null
          generated_at?: string | null
          generated_by_ai?: boolean
          id?: string
          improvement_areas?: Json | null
          interview_id: string
          recommended_learning_areas?: Json | null
          recommended_resources?: Json | null
          role_applied_for?: string | null
          role_specific_feedback?: string | null
          safety_issues?: Json | null
          safety_status?: string
          sent_at?: string | null
          sent_by?: string | null
          strengths?: Json | null
          suggested_next_steps?: Json | null
          thank_you_message?: string | null
          updated_at?: string
          what_went_well?: Json | null
        }
        Update: {
          applicant_id?: string
          approved_at?: string | null
          approved_by?: string | null
          communication_feedback?: string | null
          created_at?: string
          edited_at?: string | null
          edited_by?: string | null
          email_version?: string | null
          encouragement?: string | null
          feedback_status?: string
          feedback_summary?: string | null
          flagged_phrases?: Json | null
          future_fit_note?: string | null
          generated_at?: string | null
          generated_by_ai?: boolean
          id?: string
          improvement_areas?: Json | null
          interview_id?: string
          recommended_learning_areas?: Json | null
          recommended_resources?: Json | null
          role_applied_for?: string | null
          role_specific_feedback?: string | null
          safety_issues?: Json | null
          safety_status?: string
          sent_at?: string | null
          sent_by?: string | null
          strengths?: Json | null
          suggested_next_steps?: Json | null
          thank_you_message?: string | null
          updated_at?: string
          what_went_well?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "candidate_feedback_reports_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "candidate_feedback_reports_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "candidate_feedback_reports_edited_by_fkey"
            columns: ["edited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "candidate_feedback_reports_interview_id_fkey"
            columns: ["interview_id"]
            isOneToOne: false
            referencedRelation: "interviews"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "candidate_feedback_reports_sent_by_fkey"
            columns: ["sent_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      candidate_scores: {
        Row: {
          applicant_id: string
          communication: number | null
          completion_tokens: number | null
          created_at: string
          creativity: number | null
          curiosity: number | null
          execution: number | null
          id: string
          mission_alignment: number | null
          model: string | null
          ownership: number | null
          prompt_tokens: number | null
          recommended_role: string | null
          reliability: number | null
          risks: string[] | null
          strengths: string[] | null
          suggested_questions: string[] | null
          summary: string | null
          total_score: number | null
          weaknesses: string[] | null
        }
        Insert: {
          applicant_id: string
          communication?: number | null
          completion_tokens?: number | null
          created_at?: string
          creativity?: number | null
          curiosity?: number | null
          execution?: number | null
          id?: string
          mission_alignment?: number | null
          model?: string | null
          ownership?: number | null
          prompt_tokens?: number | null
          recommended_role?: string | null
          reliability?: number | null
          risks?: string[] | null
          strengths?: string[] | null
          suggested_questions?: string[] | null
          summary?: string | null
          total_score?: number | null
          weaknesses?: string[] | null
        }
        Update: {
          applicant_id?: string
          communication?: number | null
          completion_tokens?: number | null
          created_at?: string
          creativity?: number | null
          curiosity?: number | null
          execution?: number | null
          id?: string
          mission_alignment?: number | null
          model?: string | null
          ownership?: number | null
          prompt_tokens?: number | null
          recommended_role?: string | null
          reliability?: number | null
          risks?: string[] | null
          strengths?: string[] | null
          suggested_questions?: string[] | null
          summary?: string | null
          total_score?: number | null
          weaknesses?: string[] | null
        }
        Relationships: [
          {
            foreignKeyName: "candidate_scores_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
          },
        ]
      }
      capture_gate_attempt_location: {
        Row: {
          anchor_quality_used: string
          calculated_distance_metres: number
          capture_gate_attempt_id: string
          created_at: string
          device_latitude: number
          device_longitude: number
          effective_radius_metres: number
          property_latitude_used: number
          property_longitude_used: number
          reported_accuracy_metres: number
        }
        Insert: {
          anchor_quality_used: string
          calculated_distance_metres: number
          capture_gate_attempt_id: string
          created_at?: string
          device_latitude: number
          device_longitude: number
          effective_radius_metres: number
          property_latitude_used: number
          property_longitude_used: number
          reported_accuracy_metres: number
        }
        Update: {
          anchor_quality_used?: string
          calculated_distance_metres?: number
          capture_gate_attempt_id?: string
          created_at?: string
          device_latitude?: number
          device_longitude?: number
          effective_radius_metres?: number
          property_latitude_used?: number
          property_longitude_used?: number
          reported_accuracy_metres?: number
        }
        Relationships: [
          {
            foreignKeyName: "capture_gate_attempt_location_capture_gate_attempt_id_fkey"
            columns: ["capture_gate_attempt_id"]
            isOneToOne: true
            referencedRelation: "capture_gate_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      capture_gate_attempts: {
        Row: {
          algorithm_version: number
          attempted_at: string
          calculated_distance_metres: number | null
          client_observed_at: string | null
          created_at: string
          effective_radius_metres: number | null
          id: string
          inspection_id: string
          inspection_participant_id: string
          property_id: string
          property_occupancy_id: string
          reported_accuracy_metres: number | null
          result: string
        }
        Insert: {
          algorithm_version: number
          attempted_at?: string
          calculated_distance_metres?: number | null
          client_observed_at?: string | null
          created_at?: string
          effective_radius_metres?: number | null
          id?: string
          inspection_id: string
          inspection_participant_id: string
          property_id: string
          property_occupancy_id: string
          reported_accuracy_metres?: number | null
          result: string
        }
        Update: {
          algorithm_version?: number
          attempted_at?: string
          calculated_distance_metres?: number | null
          client_observed_at?: string | null
          created_at?: string
          effective_radius_metres?: number | null
          id?: string
          inspection_id?: string
          inspection_participant_id?: string
          property_id?: string
          property_occupancy_id?: string
          reported_accuracy_metres?: number | null
          result?: string
        }
        Relationships: [
          {
            foreignKeyName: "gate_inspection_same_property"
            columns: ["inspection_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_inspections"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "gate_occupancy_same_property"
            columns: ["property_occupancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "gate_participant_same_inspection"
            columns: ["inspection_participant_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id", "inspection_id"]
          },
        ]
      }
      capture_sessions: {
        Row: {
          closed_at: string | null
          created_at: string
          expires_at: string
          gate_attempt_id: string
          gate_result: string
          id: string
          inspection_id: string
          inspection_participant_id: string
          last_rechecked_at: string | null
          property_id: string
          property_occupancy_id: string
          started_at: string
          status: string
          updated_at: string
        }
        Insert: {
          closed_at?: string | null
          created_at?: string
          expires_at: string
          gate_attempt_id: string
          gate_result?: string
          id?: string
          inspection_id: string
          inspection_participant_id: string
          last_rechecked_at?: string | null
          property_id: string
          property_occupancy_id: string
          started_at?: string
          status?: string
          updated_at?: string
        }
        Update: {
          closed_at?: string | null
          created_at?: string
          expires_at?: string
          gate_attempt_id?: string
          gate_result?: string
          id?: string
          inspection_id?: string
          inspection_participant_id?: string
          last_rechecked_at?: string | null
          property_id?: string
          property_occupancy_id?: string
          started_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_gate_passed"
            columns: ["gate_attempt_id", "gate_result"]
            isOneToOne: false
            referencedRelation: "capture_gate_attempts"
            referencedColumns: ["id", "result"]
          },
          {
            foreignKeyName: "session_gate_same_participant"
            columns: ["gate_attempt_id", "inspection_participant_id"]
            isOneToOne: false
            referencedRelation: "capture_gate_attempts"
            referencedColumns: ["id", "inspection_participant_id"]
          },
          {
            foreignKeyName: "session_inspection_same_property"
            columns: ["inspection_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_inspections"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "session_occupancy_same_property"
            columns: ["property_occupancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "session_participant_same_inspection"
            columns: ["inspection_participant_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id", "inspection_id"]
          },
        ]
      }
      community_comments: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          id: string
          post_id: string
        }
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          id?: string
          post_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          id?: string
          post_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "community_comments_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "community_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      community_events: {
        Row: {
          created_at: string
          description: string | null
          id: string
          location: string | null
          starts_at: string | null
          title: string
          url: string | null
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          location?: string | null
          starts_at?: string | null
          title: string
          url?: string | null
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          location?: string | null
          starts_at?: string | null
          title?: string
          url?: string | null
        }
        Relationships: []
      }
      community_posts: {
        Row: {
          author_id: string | null
          body: string | null
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["community_post_kind"]
          pinned: boolean
          title: string
          updated_at: string
        }
        Insert: {
          author_id?: string | null
          body?: string | null
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["community_post_kind"]
          pinned?: boolean
          title: string
          updated_at?: string
        }
        Update: {
          author_id?: string | null
          body?: string | null
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["community_post_kind"]
          pinned?: boolean
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      contributors: {
        Row: {
          active: boolean
          applicant_id: string | null
          availability: string | null
          deadlines_met: number
          email: string
          full_name: string
          id: string
          joined_at: string
          projects_count: number
          skills: string[] | null
          user_id: string | null
        }
        Insert: {
          active?: boolean
          applicant_id?: string | null
          availability?: string | null
          deadlines_met?: number
          email: string
          full_name: string
          id?: string
          joined_at?: string
          projects_count?: number
          skills?: string[] | null
          user_id?: string | null
        }
        Update: {
          active?: boolean
          applicant_id?: string | null
          availability?: string | null
          deadlines_met?: number
          email?: string
          full_name?: string
          id?: string
          joined_at?: string
          projects_count?: number
          skills?: string[] | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contributors_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
          },
        ]
      }
      email_otp_codes: {
        Row: {
          attempts: number
          code_hash: string
          created_at: string
          email: string
          expires_at: string
          last_sent_at: string
        }
        Insert: {
          attempts?: number
          code_hash: string
          created_at?: string
          email: string
          expires_at: string
          last_sent_at?: string
        }
        Update: {
          attempts?: number
          code_hash?: string
          created_at?: string
          email?: string
          expires_at?: string
          last_sent_at?: string
        }
        Relationships: []
      }
      email_outbox: {
        Row: {
          attempts: number
          batch_id: string
          created_at: string
          created_by: string | null
          entity_id: string | null
          entity_type: string | null
          error: string | null
          id: string
          next_attempt_at: string | null
          scheduled_for: string
          sent_at: string | null
          status: string
          template_key: string
          to_email: string
          vars: Json
        }
        Insert: {
          attempts?: number
          batch_id: string
          created_at?: string
          created_by?: string | null
          entity_id?: string | null
          entity_type?: string | null
          error?: string | null
          id?: string
          next_attempt_at?: string | null
          scheduled_for?: string
          sent_at?: string | null
          status?: string
          template_key: string
          to_email: string
          vars?: Json
        }
        Update: {
          attempts?: number
          batch_id?: string
          created_at?: string
          created_by?: string | null
          entity_id?: string | null
          entity_type?: string | null
          error?: string | null
          id?: string
          next_attempt_at?: string | null
          scheduled_for?: string
          sent_at?: string | null
          status?: string
          template_key?: string
          to_email?: string
          vars?: Json
        }
        Relationships: []
      }
      email_sends: {
        Row: {
          created_at: string
          entity_id: string | null
          entity_type: string | null
          error: string | null
          id: string
          resend_id: string | null
          status: string
          template_key: string
          to_email: string
        }
        Insert: {
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          error?: string | null
          id?: string
          resend_id?: string | null
          status: string
          template_key: string
          to_email: string
        }
        Update: {
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          error?: string | null
          id?: string
          resend_id?: string | null
          status?: string
          template_key?: string
          to_email?: string
        }
        Relationships: []
      }
      email_suppressions: {
        Row: {
          created_at: string
          email: string
          reason: string
          source: string | null
        }
        Insert: {
          created_at?: string
          email: string
          reason: string
          source?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          reason?: string
          source?: string | null
        }
        Relationships: []
      }
      email_template_overrides: {
        Row: {
          disabled: boolean
          html_body: string | null
          subject: string | null
          template_key: string
          text_body: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          disabled?: boolean
          html_body?: string | null
          subject?: string | null
          template_key: string
          text_body?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          disabled?: boolean
          html_body?: string | null
          subject?: string | null
          template_key?: string
          text_body?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      feature_requests: {
        Row: {
          applicant_id: string | null
          created_at: string
          description: string | null
          id: string
          status: string
          title: string
          user_id: string | null
          votes: number
        }
        Insert: {
          applicant_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          status?: string
          title: string
          user_id?: string | null
          votes?: number
        }
        Update: {
          applicant_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          status?: string
          title?: string
          user_id?: string | null
          votes?: number
        }
        Relationships: [
          {
            foreignKeyName: "feature_requests_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
          },
        ]
      }
      heard_editions: {
        Row: {
          created_at: string
          id: string
          number: number
          published_at: string | null
          recurring_themes: string | null
          status: string
          story_count: number | null
          title: string
          updated_at: string
          what_changed_thinking: string | null
          what_next: string | null
          what_renters_told_us: string | null
          what_surprised_us: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          number: number
          published_at?: string | null
          recurring_themes?: string | null
          status?: string
          story_count?: number | null
          title: string
          updated_at?: string
          what_changed_thinking?: string | null
          what_next?: string | null
          what_renters_told_us?: string | null
          what_surprised_us?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          number?: number
          published_at?: string | null
          recurring_themes?: string | null
          status?: string
          story_count?: number | null
          title?: string
          updated_at?: string
          what_changed_thinking?: string | null
          what_next?: string | null
          what_renters_told_us?: string | null
          what_surprised_us?: string | null
        }
        Relationships: []
      }
      inspection_participants: {
        Row: {
          created_at: string
          id: string
          inspection_id: string
          joined_at: string
          left_at: string | null
          property_id: string
          property_occupancy_id: string
          role: string
          status: string
          submitted_at: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          inspection_id: string
          joined_at?: string
          left_at?: string | null
          property_id: string
          property_occupancy_id: string
          role?: string
          status?: string
          submitted_at?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          inspection_id?: string
          joined_at?: string
          left_at?: string | null
          property_id?: string
          property_occupancy_id?: string
          role?: string
          status?: string
          submitted_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "participant_inspection_same_property"
            columns: ["inspection_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_inspections"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "participant_occupancy_same_property"
            columns: ["property_occupancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id", "property_id"]
          },
        ]
      }
      inspection_rooms: {
        Row: {
          assigned_participant_id: string | null
          claim_expires_at: string | null
          claimed_at: string | null
          completed_at: string | null
          created_at: string
          display_name_snapshot: string
          id: string
          inspection_id: string
          property_id: string
          property_room_id: string
          room_scope: string
          room_type_snapshot: string
          skip_accepted_at: string | null
          skip_accepted_by_participant_id: string | null
          skip_reason: string | null
          skipped_at: string | null
          skipped_by_participant_id: string | null
          started_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          assigned_participant_id?: string | null
          claim_expires_at?: string | null
          claimed_at?: string | null
          completed_at?: string | null
          created_at?: string
          display_name_snapshot: string
          id?: string
          inspection_id: string
          property_id: string
          property_room_id: string
          room_scope: string
          room_type_snapshot: string
          skip_accepted_at?: string | null
          skip_accepted_by_participant_id?: string | null
          skip_reason?: string | null
          skipped_at?: string | null
          skipped_by_participant_id?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          assigned_participant_id?: string | null
          claim_expires_at?: string | null
          claimed_at?: string | null
          completed_at?: string | null
          created_at?: string
          display_name_snapshot?: string
          id?: string
          inspection_id?: string
          property_id?: string
          property_room_id?: string
          room_scope?: string
          room_type_snapshot?: string
          skip_accepted_at?: string | null
          skip_accepted_by_participant_id?: string | null
          skip_reason?: string | null
          skipped_at?: string | null
          skipped_by_participant_id?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inspection_room_assignee_same_inspection"
            columns: ["assigned_participant_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id", "inspection_id"]
          },
          {
            foreignKeyName: "inspection_room_inspection_same_property"
            columns: ["inspection_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_inspections"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "inspection_room_room_same_property"
            columns: ["property_room_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_rooms"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "inspection_room_skip_accepter_same_inspection"
            columns: ["skip_accepted_by_participant_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id", "inspection_id"]
          },
          {
            foreignKeyName: "inspection_room_skipper_same_inspection"
            columns: ["skipped_by_participant_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id", "inspection_id"]
          },
        ]
      }
      interview_scorecards: {
        Row: {
          applicant_id: string
          communication_score: number | null
          created_at: string
          created_by: string | null
          id: string
          interview_id: string
          mission_fit_score: number | null
          notes: string | null
          overall_score: number | null
          ownership_score: number | null
          problem_solving_score: number | null
          recommendation: string | null
          reliability_score: number | null
          role_fit_score: number | null
          updated_at: string
        }
        Insert: {
          applicant_id: string
          communication_score?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          interview_id: string
          mission_fit_score?: number | null
          notes?: string | null
          overall_score?: number | null
          ownership_score?: number | null
          problem_solving_score?: number | null
          recommendation?: string | null
          reliability_score?: number | null
          role_fit_score?: number | null
          updated_at?: string
        }
        Update: {
          applicant_id?: string
          communication_score?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          interview_id?: string
          mission_fit_score?: number | null
          notes?: string | null
          overall_score?: number | null
          ownership_score?: number | null
          problem_solving_score?: number | null
          recommendation?: string | null
          reliability_score?: number | null
          role_fit_score?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "interview_scorecards_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "interview_scorecards_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "interview_scorecards_interview_id_fkey"
            columns: ["interview_id"]
            isOneToOne: false
            referencedRelation: "interviews"
            referencedColumns: ["id"]
          },
        ]
      }
      interviews: {
        Row: {
          ai_interview_score: number | null
          ai_recommended_next_step: string | null
          ai_risk_flags: Json | null
          ai_strengths: Json | null
          ai_suggested_follow_up_questions: Json | null
          ai_summary: string | null
          ai_weaknesses: Json | null
          applicant_id: string
          approved_at: string | null
          approved_by: string | null
          cal_booking_id: string | null
          consent_timestamp: string | null
          created_at: string
          duration_minutes: number | null
          feedback_generated: boolean
          feedback_processing_consent: boolean
          feedback_report_id: string | null
          feedback_sent: boolean
          id: string
          interview_recording_consent: boolean
          interview_transcript_consent: boolean
          interviewer_notes: string | null
          meeting_url: string | null
          notes: string | null
          notion_source_url: string | null
          offered_slots: Json | null
          outcome: Database["public"]["Enums"]["interview_outcome"]
          reviewed_at: string | null
          reviewed_by: string | null
          scheduled_at: string | null
          scorecard: Json | null
          transcript_file_id: string | null
          transcript_source: string | null
          transcript_text: string | null
          updated_at: string
        }
        Insert: {
          ai_interview_score?: number | null
          ai_recommended_next_step?: string | null
          ai_risk_flags?: Json | null
          ai_strengths?: Json | null
          ai_suggested_follow_up_questions?: Json | null
          ai_summary?: string | null
          ai_weaknesses?: Json | null
          applicant_id: string
          approved_at?: string | null
          approved_by?: string | null
          cal_booking_id?: string | null
          consent_timestamp?: string | null
          created_at?: string
          duration_minutes?: number | null
          feedback_generated?: boolean
          feedback_processing_consent?: boolean
          feedback_report_id?: string | null
          feedback_sent?: boolean
          id?: string
          interview_recording_consent?: boolean
          interview_transcript_consent?: boolean
          interviewer_notes?: string | null
          meeting_url?: string | null
          notes?: string | null
          notion_source_url?: string | null
          offered_slots?: Json | null
          outcome?: Database["public"]["Enums"]["interview_outcome"]
          reviewed_at?: string | null
          reviewed_by?: string | null
          scheduled_at?: string | null
          scorecard?: Json | null
          transcript_file_id?: string | null
          transcript_source?: string | null
          transcript_text?: string | null
          updated_at?: string
        }
        Update: {
          ai_interview_score?: number | null
          ai_recommended_next_step?: string | null
          ai_risk_flags?: Json | null
          ai_strengths?: Json | null
          ai_suggested_follow_up_questions?: Json | null
          ai_summary?: string | null
          ai_weaknesses?: Json | null
          applicant_id?: string
          approved_at?: string | null
          approved_by?: string | null
          cal_booking_id?: string | null
          consent_timestamp?: string | null
          created_at?: string
          duration_minutes?: number | null
          feedback_generated?: boolean
          feedback_processing_consent?: boolean
          feedback_report_id?: string | null
          feedback_sent?: boolean
          id?: string
          interview_recording_consent?: boolean
          interview_transcript_consent?: boolean
          interviewer_notes?: string | null
          meeting_url?: string | null
          notes?: string | null
          notion_source_url?: string | null
          offered_slots?: Json | null
          outcome?: Database["public"]["Enums"]["interview_outcome"]
          reviewed_at?: string | null
          reviewed_by?: string | null
          scheduled_at?: string | null
          scorecard?: Json | null
          transcript_file_id?: string | null
          transcript_source?: string | null
          transcript_text?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "interviews_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "interviews_feedback_report_id_fkey"
            columns: ["feedback_report_id"]
            isOneToOne: false
            referencedRelation: "candidate_feedback_reports"
            referencedColumns: ["id"]
          },
        ]
      }
      move_in_photos: {
        Row: {
          created_at: string
          exif_taken_at: string | null
          id: string
          mime: string | null
          note: string | null
          record_id: string
          room_id: string
          size_bytes: number | null
          storage_path: string
        }
        Insert: {
          created_at?: string
          exif_taken_at?: string | null
          id?: string
          mime?: string | null
          note?: string | null
          record_id: string
          room_id: string
          size_bytes?: number | null
          storage_path: string
        }
        Update: {
          created_at?: string
          exif_taken_at?: string | null
          id?: string
          mime?: string | null
          note?: string | null
          record_id?: string
          room_id?: string
          size_bytes?: number | null
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "move_in_photos_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "move_in_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "move_in_photos_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "move_in_rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      move_in_records: {
        Row: {
          address_line: string
          city: string | null
          created_at: string
          id: string
          last_exported_at: string | null
          move_in_date: string | null
          notes: string | null
          postcode: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          address_line: string
          city?: string | null
          created_at?: string
          id?: string
          last_exported_at?: string | null
          move_in_date?: string | null
          notes?: string | null
          postcode?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          address_line?: string
          city?: string | null
          created_at?: string
          id?: string
          last_exported_at?: string | null
          move_in_date?: string | null
          notes?: string | null
          postcode?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      move_in_rooms: {
        Row: {
          created_at: string
          id: string
          name: string
          notes: string | null
          position: number
          record_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          notes?: string | null
          position?: number
          record_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          notes?: string | null
          position?: number
          record_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "move_in_rooms_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "move_in_records"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          id: string
          kind: string
          read_at: string | null
          title: string
          url: string | null
          user_id: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          id?: string
          kind: string
          read_at?: string | null
          title: string
          url?: string | null
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          id?: string
          kind?: string
          read_at?: string | null
          title?: string
          url?: string | null
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          city: string | null
          created_at: string
          email: string
          full_name: string | null
          id: string
          role: Database["public"]["Enums"]["user_role"]
          university: string | null
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          city?: string | null
          created_at?: string
          email: string
          full_name?: string | null
          id: string
          role?: Database["public"]["Enums"]["user_role"]
          university?: string | null
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          city?: string | null
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
          role?: Database["public"]["Enums"]["user_role"]
          university?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      properties: {
        Row: {
          address_line1: string
          address_line2: string | null
          archived_at: string | null
          country_code: string
          created_at: string
          created_by: string | null
          id: string
          jurisdiction: string
          normalized_address: string
          post_town: string | null
          postcode: string
          status: string
          updated_at: string
          uprn: string | null
        }
        Insert: {
          address_line1: string
          address_line2?: string | null
          archived_at?: string | null
          country_code?: string
          created_at?: string
          created_by?: string | null
          id?: string
          jurisdiction: string
          normalized_address: string
          post_town?: string | null
          postcode: string
          status?: string
          updated_at?: string
          uprn?: string | null
        }
        Update: {
          address_line1?: string
          address_line2?: string | null
          archived_at?: string | null
          country_code?: string
          created_at?: string
          created_by?: string | null
          id?: string
          jurisdiction?: string
          normalized_address?: string
          post_town?: string | null
          postcode?: string
          status?: string
          updated_at?: string
          uprn?: string | null
        }
        Relationships: []
      }
      property_address_anchors: {
        Row: {
          coordinate_quality: string
          coordinate_source: string | null
          created_at: string
          latitude: number | null
          longitude: number | null
          property_id: string
          provider: string
          provider_address_id: string | null
          resolved_at: string | null
          resolver_version: string
          updated_at: string
          uprn: string | null
        }
        Insert: {
          coordinate_quality?: string
          coordinate_source?: string | null
          created_at?: string
          latitude?: number | null
          longitude?: number | null
          property_id: string
          provider: string
          provider_address_id?: string | null
          resolved_at?: string | null
          resolver_version?: string
          updated_at?: string
          uprn?: string | null
        }
        Update: {
          coordinate_quality?: string
          coordinate_source?: string | null
          created_at?: string
          latitude?: number | null
          longitude?: number | null
          property_id?: string
          provider?: string
          provider_address_id?: string | null
          resolved_at?: string | null
          resolver_version?: string
          updated_at?: string
          uprn?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "property_address_anchors_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: true
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      property_ai_observation_media: {
        Row: {
          created_at: string
          id: string
          media_id: string
          observation_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          media_id: string
          observation_id: string
        }
        Update: {
          created_at?: string
          id?: string
          media_id?: string
          observation_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "property_ai_observation_media_media_id_fkey"
            columns: ["media_id"]
            isOneToOne: false
            referencedRelation: "property_media"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_ai_observation_media_observation_id_fkey"
            columns: ["observation_id"]
            isOneToOne: false
            referencedRelation: "property_ai_observations"
            referencedColumns: ["id"]
          },
        ]
      }
      property_ai_observations: {
        Row: {
          ai_run_id: string
          category: string
          confidence_band: string
          created_at: string
          description_ai: string
          evidence_quality: string
          id: string
          inspection_room_id: string
          location_description: string | null
          requested_by_occupancy_id: string
          review_status: string
          reviewed_at: string | null
          reviewed_by_occupancy_id: string | null
          room_scope_snapshot: string
          subject_occupancy_id: string | null
        }
        Insert: {
          ai_run_id: string
          category: string
          confidence_band: string
          created_at?: string
          description_ai: string
          evidence_quality: string
          id?: string
          inspection_room_id: string
          location_description?: string | null
          requested_by_occupancy_id: string
          review_status?: string
          reviewed_at?: string | null
          reviewed_by_occupancy_id?: string | null
          room_scope_snapshot: string
          subject_occupancy_id?: string | null
        }
        Update: {
          ai_run_id?: string
          category?: string
          confidence_band?: string
          created_at?: string
          description_ai?: string
          evidence_quality?: string
          id?: string
          inspection_room_id?: string
          location_description?: string | null
          requested_by_occupancy_id?: string
          review_status?: string
          reviewed_at?: string | null
          reviewed_by_occupancy_id?: string | null
          room_scope_snapshot?: string
          subject_occupancy_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_observations_room_scope_fk"
            columns: ["inspection_room_id", "room_scope_snapshot"]
            isOneToOne: false
            referencedRelation: "inspection_rooms"
            referencedColumns: ["id", "room_scope"]
          },
          {
            foreignKeyName: "ai_observations_run_requester_fk"
            columns: ["ai_run_id", "requested_by_occupancy_id"]
            isOneToOne: false
            referencedRelation: "property_ai_runs"
            referencedColumns: ["id", "requested_by_occupancy_id"]
          },
          {
            foreignKeyName: "property_ai_observations_ai_run_id_fkey"
            columns: ["ai_run_id"]
            isOneToOne: false
            referencedRelation: "property_ai_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_ai_observations_inspection_room_id_fkey"
            columns: ["inspection_room_id"]
            isOneToOne: false
            referencedRelation: "inspection_rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      property_ai_run_media: {
        Row: {
          ai_run_id: string
          created_at: string
          derivative_kind: string
          expected_sha256: string
          expected_size_bytes: number
          media_id: string
          media_ref: string
        }
        Insert: {
          ai_run_id: string
          created_at?: string
          derivative_kind: string
          expected_sha256: string
          expected_size_bytes: number
          media_id: string
          media_ref: string
        }
        Update: {
          ai_run_id?: string
          created_at?: string
          derivative_kind?: string
          expected_sha256?: string
          expected_size_bytes?: number
          media_id?: string
          media_ref?: string
        }
        Relationships: [
          {
            foreignKeyName: "property_ai_run_media_ai_run_id_fkey"
            columns: ["ai_run_id"]
            isOneToOne: false
            referencedRelation: "property_ai_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_ai_run_media_media_id_fkey"
            columns: ["media_id"]
            isOneToOne: false
            referencedRelation: "property_media"
            referencedColumns: ["id"]
          },
        ]
      }
      property_ai_runs: {
        Row: {
          analyzer: string
          attempt_count: number
          callback_expires_at: string | null
          callback_token_hash: string | null
          context_contract_version: number
          created_at: string
          dispatched_at: string | null
          error_class: string | null
          error_code: string | null
          finished_at: string | null
          id: string
          input_fingerprint: string
          inspection_id: string
          inspection_room_id: string
          max_attempts: number
          model: string
          model_version: string
          processing_contract_version: number
          prompt_contract_version: number
          property_id: string
          provider: string
          provider_request_id: string | null
          requested_by_occupancy_id: string
          requested_by_participant_id: string
          room_scope_snapshot: string
          started_at: string | null
          status: string
          subject_occupancy_id: string | null
          taxonomy_version: number
          updated_at: string
        }
        Insert: {
          analyzer?: string
          attempt_count?: number
          callback_expires_at?: string | null
          callback_token_hash?: string | null
          context_contract_version: number
          created_at?: string
          dispatched_at?: string | null
          error_class?: string | null
          error_code?: string | null
          finished_at?: string | null
          id?: string
          input_fingerprint: string
          inspection_id: string
          inspection_room_id: string
          max_attempts?: number
          model: string
          model_version: string
          processing_contract_version: number
          prompt_contract_version: number
          property_id: string
          provider: string
          provider_request_id?: string | null
          requested_by_occupancy_id: string
          requested_by_participant_id: string
          room_scope_snapshot: string
          started_at?: string | null
          status?: string
          subject_occupancy_id?: string | null
          taxonomy_version: number
          updated_at?: string
        }
        Update: {
          analyzer?: string
          attempt_count?: number
          callback_expires_at?: string | null
          callback_token_hash?: string | null
          context_contract_version?: number
          created_at?: string
          dispatched_at?: string | null
          error_class?: string | null
          error_code?: string | null
          finished_at?: string | null
          id?: string
          input_fingerprint?: string
          inspection_id?: string
          inspection_room_id?: string
          max_attempts?: number
          model?: string
          model_version?: string
          processing_contract_version?: number
          prompt_contract_version?: number
          property_id?: string
          provider?: string
          provider_request_id?: string | null
          requested_by_occupancy_id?: string
          requested_by_participant_id?: string
          room_scope_snapshot?: string
          started_at?: string | null
          status?: string
          subject_occupancy_id?: string | null
          taxonomy_version?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_runs_inspection_fk"
            columns: ["inspection_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_inspections"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "ai_runs_participant_in_inspection_fk"
            columns: ["requested_by_participant_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id", "inspection_id"]
          },
          {
            foreignKeyName: "ai_runs_participant_occupancy_fk"
            columns: [
              "requested_by_participant_id",
              "requested_by_occupancy_id",
            ]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id", "property_occupancy_id"]
          },
          {
            foreignKeyName: "ai_runs_requester_at_property_fk"
            columns: ["requested_by_occupancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "ai_runs_room_in_inspection_fk"
            columns: ["inspection_room_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "inspection_rooms"
            referencedColumns: ["id", "inspection_id"]
          },
          {
            foreignKeyName: "ai_runs_room_scope_fk"
            columns: ["inspection_room_id", "room_scope_snapshot"]
            isOneToOne: false
            referencedRelation: "inspection_rooms"
            referencedColumns: ["id", "room_scope"]
          },
          {
            foreignKeyName: "ai_runs_subject_at_property_fk"
            columns: ["subject_occupancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id", "property_id"]
          },
        ]
      }
      // ── PENDING migrations 0042 + 0044 — HAND-WRITTEN SHIM, REPLACE ON REGEN ─
      // 0042 + 0044 (property_documents; 0044 adds visibility_tenancy_id) are NOT yet
      // applied. This block exists ONLY so code can `.from("property_documents")`
      // before the DB lands. Placed in its alphabetical slot; regenerating against a
      // DB with the WHOLE chain (0042 AND 0044) applied is a zero-diff. Regenerating
      // against 0042-only would DROP visibility_tenancy_id — regen only post-0044.
      property_documents: {
        Row: {
          access_window_end: string | null
          access_window_start: string
          authorised_at: string
          created_at: string
          document_type: string
          expires_at: string | null
          finalisation_deadline: string
          id: string
          idempotency_key: string
          mime_type: string | null
          object_path: string
          property_id: string
          purge_requested_at: string | null
          purged_at: string | null
          ready_at: string | null
          rejected_at: string | null
          scan_result: string
          scanned_at: string | null
          sha256: string | null
          size_bytes: number | null
          source: string
          status: string
          subject_occupancy_id: string | null
          superseded_at: string | null
          superseded_by_document_id: string | null
          supersedes_document_id: string | null
          tenancy_id: string | null
          title: string | null
          updated_at: string
          upload_expires_at: string
          uploaded_at: string | null
          uploaded_by_occupancy_id: string
          visibility_snapshot: string
          visibility_tenancy_id: string | null
        }
        Insert: {
          access_window_end?: string | null
          access_window_start: string
          authorised_at?: string
          created_at?: string
          document_type: string
          expires_at?: string | null
          finalisation_deadline: string
          id?: string
          idempotency_key: string
          mime_type?: string | null
          object_path: string
          property_id: string
          purge_requested_at?: string | null
          purged_at?: string | null
          ready_at?: string | null
          rejected_at?: string | null
          scan_result?: string
          scanned_at?: string | null
          sha256?: string | null
          size_bytes?: number | null
          source: string
          status?: string
          subject_occupancy_id?: string | null
          superseded_at?: string | null
          superseded_by_document_id?: string | null
          supersedes_document_id?: string | null
          tenancy_id?: string | null
          title?: string | null
          updated_at?: string
          upload_expires_at: string
          uploaded_at?: string | null
          uploaded_by_occupancy_id: string
          visibility_snapshot: string
          visibility_tenancy_id?: string | null
        }
        Update: {
          access_window_end?: string | null
          access_window_start?: string
          authorised_at?: string
          created_at?: string
          document_type?: string
          expires_at?: string | null
          finalisation_deadline?: string
          id?: string
          idempotency_key?: string
          mime_type?: string | null
          object_path?: string
          property_id?: string
          purge_requested_at?: string | null
          purged_at?: string | null
          ready_at?: string | null
          rejected_at?: string | null
          scan_result?: string
          scanned_at?: string | null
          sha256?: string | null
          size_bytes?: number | null
          source?: string
          status?: string
          subject_occupancy_id?: string | null
          superseded_at?: string | null
          superseded_by_document_id?: string | null
          supersedes_document_id?: string | null
          tenancy_id?: string | null
          title?: string | null
          updated_at?: string
          upload_expires_at?: string
          uploaded_at?: string | null
          uploaded_by_occupancy_id?: string
          visibility_snapshot?: string
          visibility_tenancy_id?: string | null
        }
        Relationships: []
      }
      property_finding_media: {
        Row: {
          created_at: string
          finding_id: string
          id: string
          media_id: string
        }
        Insert: {
          created_at?: string
          finding_id: string
          id?: string
          media_id: string
        }
        Update: {
          created_at?: string
          finding_id?: string
          id?: string
          media_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "property_finding_media_finding_id_fkey"
            columns: ["finding_id"]
            isOneToOne: false
            referencedRelation: "property_findings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_finding_media_media_id_fkey"
            columns: ["media_id"]
            isOneToOne: false
            referencedRelation: "property_media"
            referencedColumns: ["id"]
          },
        ]
      }
      property_findings: {
        Row: {
          category: string
          created_at: string
          description: string
          documented_at: string
          documented_by_occupancy_id: string
          documented_by_participant_id: string
          id: string
          idempotency_key: string
          inspection_id: string
          inspection_room_id: string
          location_description: string | null
          property_id: string
          room_scope_snapshot: string
          source: string
          source_ai_observation_id: string | null
          status: string
          subject_occupancy_id: string | null
          updated_at: string
          withdrawn_at: string | null
        }
        Insert: {
          category: string
          created_at?: string
          description: string
          documented_at?: string
          documented_by_occupancy_id: string
          documented_by_participant_id: string
          id?: string
          idempotency_key: string
          inspection_id: string
          inspection_room_id: string
          location_description?: string | null
          property_id: string
          room_scope_snapshot: string
          source?: string
          source_ai_observation_id?: string | null
          status?: string
          subject_occupancy_id?: string | null
          updated_at?: string
          withdrawn_at?: string | null
        }
        Update: {
          category?: string
          created_at?: string
          description?: string
          documented_at?: string
          documented_by_occupancy_id?: string
          documented_by_participant_id?: string
          id?: string
          idempotency_key?: string
          inspection_id?: string
          inspection_room_id?: string
          location_description?: string | null
          property_id?: string
          room_scope_snapshot?: string
          source?: string
          source_ai_observation_id?: string | null
          status?: string
          subject_occupancy_id?: string | null
          updated_at?: string
          withdrawn_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "findings_documenter_at_property_fk"
            columns: ["documented_by_occupancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "findings_inspection_fk"
            columns: ["inspection_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_inspections"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "findings_participant_in_inspection_fk"
            columns: ["documented_by_participant_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id", "inspection_id"]
          },
          {
            foreignKeyName: "findings_participant_occupancy_fk"
            columns: [
              "documented_by_participant_id",
              "documented_by_occupancy_id",
            ]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id", "property_occupancy_id"]
          },
          {
            foreignKeyName: "findings_room_in_inspection_fk"
            columns: ["inspection_room_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "inspection_rooms"
            referencedColumns: ["id", "inspection_id"]
          },
          {
            foreignKeyName: "findings_room_scope_fk"
            columns: ["inspection_room_id", "room_scope_snapshot"]
            isOneToOne: false
            referencedRelation: "inspection_rooms"
            referencedColumns: ["id", "room_scope"]
          },
          {
            foreignKeyName: "findings_subject_at_property_fk"
            columns: ["subject_occupancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "property_findings_source_ai_observation_id_fkey"
            columns: ["source_ai_observation_id"]
            isOneToOne: false
            referencedRelation: "property_ai_observations"
            referencedColumns: ["id"]
          },
        ]
      }
      property_inspections: {
        Row: {
          cancelled_at: string | null
          completed_at: string | null
          created_at: string
          created_by_occupancy_id: string
          id: string
          inspection_contract_version: number
          inspection_type: string
          property_id: string
          started_at: string | null
          status: string
          updated_at: string
          window_ends_at: string
          window_starts_at: string
        }
        Insert: {
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          created_by_occupancy_id: string
          id?: string
          inspection_contract_version?: number
          inspection_type?: string
          property_id: string
          started_at?: string | null
          status?: string
          updated_at?: string
          window_ends_at: string
          window_starts_at: string
        }
        Update: {
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          created_by_occupancy_id?: string
          id?: string
          inspection_contract_version?: number
          inspection_type?: string
          property_id?: string
          started_at?: string | null
          status?: string
          updated_at?: string
          window_ends_at?: string
          window_starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "property_inspections_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      property_invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          accepted_occupancy_id: string | null
          created_at: string
          expires_at: string
          id: string
          invited_by_occupancy_id: string
          invited_email: string
          occupancy_role: string
          property_id: string
          proposed_starts_on: string
          revoked_at: string | null
          status: string
          tenancy_id: string | null
          token_hash: string
          updated_at: string
        }
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          accepted_occupancy_id?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          invited_by_occupancy_id: string
          invited_email: string
          occupancy_role?: string
          property_id: string
          proposed_starts_on: string
          revoked_at?: string | null
          status?: string
          tenancy_id?: string | null
          token_hash: string
          updated_at?: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          accepted_occupancy_id?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          invited_by_occupancy_id?: string
          invited_email?: string
          occupancy_role?: string
          property_id?: string
          proposed_starts_on?: string
          revoked_at?: string | null
          status?: string
          tenancy_id?: string | null
          token_hash?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invitation_inviter_same_property"
            columns: ["invited_by_occupancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "invitation_tenancy_same_property"
            columns: ["tenancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "tenancies"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "property_invitations_accepted_occupancy_id_fkey"
            columns: ["accepted_occupancy_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_invitations_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      property_media: {
        Row: {
          analysis_object_path: string | null
          authorized_at: string
          capture_method: string
          capture_session_id: string
          client_captured_at: string | null
          container: string | null
          created_at: string
          derivative_status: string
          duration_ms: number | null
          finalisation_deadline: string
          finalised_at: string | null
          frame_rate: number | null
          height: number | null
          id: string
          idempotency_key: string
          inspection_id: string
          inspection_participant_id: string
          inspection_room_id: string
          media_type: string
          mime_type: string | null
          original_object_path: string
          property_id: string
          property_occupancy_id: string
          property_room_id: string
          purged_at: string | null
          quarantined_at: string | null
          room_scope_snapshot: string
          server_received_at: string | null
          sha256: string | null
          size_bytes: number | null
          status: string
          storage_provider: string
          subject_occupancy_id: string | null
          thumbnail_object_path: string | null
          updated_at: string
          upload_expires_at: string
          video_codec: string | null
          width: number | null
        }
        Insert: {
          analysis_object_path?: string | null
          authorized_at?: string
          capture_method?: string
          capture_session_id: string
          client_captured_at?: string | null
          container?: string | null
          created_at?: string
          derivative_status?: string
          duration_ms?: number | null
          finalisation_deadline: string
          finalised_at?: string | null
          frame_rate?: number | null
          height?: number | null
          id?: string
          idempotency_key: string
          inspection_id: string
          inspection_participant_id: string
          inspection_room_id: string
          media_type?: string
          mime_type?: string | null
          original_object_path: string
          property_id: string
          property_occupancy_id: string
          property_room_id: string
          purged_at?: string | null
          quarantined_at?: string | null
          room_scope_snapshot: string
          server_received_at?: string | null
          sha256?: string | null
          size_bytes?: number | null
          status?: string
          storage_provider?: string
          subject_occupancy_id?: string | null
          thumbnail_object_path?: string | null
          updated_at?: string
          upload_expires_at: string
          video_codec?: string | null
          width?: number | null
        }
        Update: {
          analysis_object_path?: string | null
          authorized_at?: string
          capture_method?: string
          capture_session_id?: string
          client_captured_at?: string | null
          container?: string | null
          created_at?: string
          derivative_status?: string
          duration_ms?: number | null
          finalisation_deadline?: string
          finalised_at?: string | null
          frame_rate?: number | null
          height?: number | null
          id?: string
          idempotency_key?: string
          inspection_id?: string
          inspection_participant_id?: string
          inspection_room_id?: string
          media_type?: string
          mime_type?: string | null
          original_object_path?: string
          property_id?: string
          property_occupancy_id?: string
          property_room_id?: string
          purged_at?: string | null
          quarantined_at?: string | null
          room_scope_snapshot?: string
          server_received_at?: string | null
          sha256?: string | null
          size_bytes?: number | null
          status?: string
          storage_provider?: string
          subject_occupancy_id?: string | null
          thumbnail_object_path?: string | null
          updated_at?: string
          upload_expires_at?: string
          video_codec?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "media_inspection_same_property"
            columns: ["inspection_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_inspections"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "media_occupancy_same_property"
            columns: ["property_occupancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "media_participant_same_inspection"
            columns: ["inspection_participant_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id", "inspection_id"]
          },
          {
            foreignKeyName: "media_participant_same_occupancy"
            columns: ["inspection_participant_id", "property_occupancy_id"]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id", "property_occupancy_id"]
          },
          {
            foreignKeyName: "media_property_room_same_property"
            columns: ["property_room_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_rooms"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "media_room_same_inspection"
            columns: ["inspection_room_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "inspection_rooms"
            referencedColumns: ["id", "inspection_id"]
          },
          {
            foreignKeyName: "media_room_same_property_room"
            columns: ["inspection_room_id", "property_room_id"]
            isOneToOne: false
            referencedRelation: "inspection_rooms"
            referencedColumns: ["id", "property_room_id"]
          },
          {
            foreignKeyName: "media_scope_matches_inspection_room"
            columns: ["inspection_room_id", "room_scope_snapshot"]
            isOneToOne: false
            referencedRelation: "inspection_rooms"
            referencedColumns: ["id", "room_scope"]
          },
          {
            foreignKeyName: "media_session_same_inspection"
            columns: ["capture_session_id", "inspection_id"]
            isOneToOne: false
            referencedRelation: "capture_sessions"
            referencedColumns: ["id", "inspection_id"]
          },
          {
            foreignKeyName: "media_session_same_participant"
            columns: ["capture_session_id", "inspection_participant_id"]
            isOneToOne: false
            referencedRelation: "capture_sessions"
            referencedColumns: ["id", "inspection_participant_id"]
          },
          {
            foreignKeyName: "media_subject_same_property"
            columns: ["subject_occupancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "property_media_capture_session_id_fkey"
            columns: ["capture_session_id"]
            isOneToOne: false
            referencedRelation: "capture_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_media_inspection_id_fkey"
            columns: ["inspection_id"]
            isOneToOne: false
            referencedRelation: "property_inspections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_media_inspection_participant_id_fkey"
            columns: ["inspection_participant_id"]
            isOneToOne: false
            referencedRelation: "inspection_participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_media_inspection_room_id_fkey"
            columns: ["inspection_room_id"]
            isOneToOne: false
            referencedRelation: "inspection_rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_media_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_media_property_occupancy_id_fkey"
            columns: ["property_occupancy_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_media_property_room_id_fkey"
            columns: ["property_room_id"]
            isOneToOne: false
            referencedRelation: "property_rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_media_subject_occupancy_id_fkey"
            columns: ["subject_occupancy_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id"]
          },
        ]
      }
      property_media_derivatives: {
        Row: {
          created_at: string
          derivative_type: string
          duration_ms: number | null
          height: number | null
          id: string
          media_id: string
          mime_type: string
          object_path: string
          processing_contract_version: number
          ready_at: string | null
          sha256: string
          size_bytes: number
          status: string
          storage_provider: string
          width: number | null
        }
        Insert: {
          created_at?: string
          derivative_type: string
          duration_ms?: number | null
          height?: number | null
          id?: string
          media_id: string
          mime_type: string
          object_path: string
          processing_contract_version: number
          ready_at?: string | null
          sha256: string
          size_bytes: number
          status?: string
          storage_provider?: string
          width?: number | null
        }
        Update: {
          created_at?: string
          derivative_type?: string
          duration_ms?: number | null
          height?: number | null
          id?: string
          media_id?: string
          mime_type?: string
          object_path?: string
          processing_contract_version?: number
          ready_at?: string | null
          sha256?: string
          size_bytes?: number
          status?: string
          storage_provider?: string
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "property_media_derivatives_media_id_fkey"
            columns: ["media_id"]
            isOneToOne: false
            referencedRelation: "property_media"
            referencedColumns: ["id"]
          },
        ]
      }
      property_media_processing_jobs: {
        Row: {
          attempt_count: number
          callback_expires_at: string | null
          callback_token_hash: string | null
          created_at: string
          dispatched_at: string | null
          error_code: string | null
          error_message_sanitized: string | null
          finished_at: string | null
          id: string
          job_type: string
          max_attempts: number
          media_id: string
          next_attempt_at: string | null
          processing_contract_version: number
          started_at: string | null
          status: string
          worker_request_id: string | null
        }
        Insert: {
          attempt_count?: number
          callback_expires_at?: string | null
          callback_token_hash?: string | null
          created_at?: string
          dispatched_at?: string | null
          error_code?: string | null
          error_message_sanitized?: string | null
          finished_at?: string | null
          id?: string
          job_type?: string
          max_attempts?: number
          media_id: string
          next_attempt_at?: string | null
          processing_contract_version: number
          started_at?: string | null
          status?: string
          worker_request_id?: string | null
        }
        Update: {
          attempt_count?: number
          callback_expires_at?: string | null
          callback_token_hash?: string | null
          created_at?: string
          dispatched_at?: string | null
          error_code?: string | null
          error_message_sanitized?: string | null
          finished_at?: string | null
          id?: string
          job_type?: string
          max_attempts?: number
          media_id?: string
          next_attempt_at?: string | null
          processing_contract_version?: number
          started_at?: string | null
          status?: string
          worker_request_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "property_media_processing_jobs_media_id_fkey"
            columns: ["media_id"]
            isOneToOne: false
            referencedRelation: "property_media"
            referencedColumns: ["id"]
          },
        ]
      }
      property_occupancies: {
        Row: {
          can_manage: boolean
          created_at: string
          created_by: string | null
          ends_on: string | null
          id: string
          occupancy_role: string
          occupancy_source: string
          property_id: string
          starts_on: string
          status: string
          tenancy_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          can_manage?: boolean
          created_at?: string
          created_by?: string | null
          ends_on?: string | null
          id?: string
          occupancy_role?: string
          occupancy_source: string
          property_id: string
          starts_on: string
          status?: string
          tenancy_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          can_manage?: boolean
          created_at?: string
          created_by?: string | null
          ends_on?: string | null
          id?: string
          occupancy_role?: string
          occupancy_source?: string
          property_id?: string
          starts_on?: string
          status?: string
          tenancy_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "occupancy_tenancy_same_property"
            columns: ["tenancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "tenancies"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "property_occupancies_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      property_rooms: {
        Row: {
          created_at: string
          display_name: string
          id: string
          property_id: string
          room_type: string
          scope: string
          sequence: number
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          display_name: string
          id?: string
          property_id: string
          room_type: string
          scope: string
          sequence?: number
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string
          id?: string
          property_id?: string
          room_type?: string
          scope?: string
          sequence?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "property_rooms_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limits: {
        Row: {
          bucket: string
          count: number
          window_start: string
        }
        Insert: {
          bucket: string
          count?: number
          window_start?: string
        }
        Update: {
          bucket?: string
          count?: number
          window_start?: string
        }
        Relationships: []
      }
      research_responses: {
        Row: {
          answer: string
          applicant_id: string | null
          category: Database["public"]["Enums"]["research_category"]
          consent: boolean
          created_at: string
          id: string
          metadata: Json | null
          question_key: string
        }
        Insert: {
          answer: string
          applicant_id?: string | null
          category: Database["public"]["Enums"]["research_category"]
          consent?: boolean
          created_at?: string
          id?: string
          metadata?: Json | null
          question_key: string
        }
        Update: {
          answer?: string
          applicant_id?: string | null
          category?: Database["public"]["Enums"]["research_category"]
          consent?: boolean
          created_at?: string
          id?: string
          metadata?: Json | null
          question_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "research_responses_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
          },
        ]
      }
      restart_london_recipients: {
        Row: {
          created_at: string
          email: string
          email_corrected: boolean
          email_valid: boolean
          first_name: string | null
          full_name: string | null
          id: string
          internship_role: string | null
          last_sent_at: string | null
          send_status: string
          source_status: string | null
          suppressed: boolean
          unsubscribe_token: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          email: string
          email_corrected?: boolean
          email_valid?: boolean
          first_name?: string | null
          full_name?: string | null
          id?: string
          internship_role?: string | null
          last_sent_at?: string | null
          send_status?: string
          source_status?: string | null
          suppressed?: boolean
          unsubscribe_token: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          email_corrected?: boolean
          email_valid?: boolean
          first_name?: string | null
          full_name?: string | null
          id?: string
          internship_role?: string | null
          last_sent_at?: string | null
          send_status?: string
          source_status?: string | null
          suppressed?: boolean
          unsubscribe_token?: string
          updated_at?: string
        }
        Relationships: []
      }
      resume_tokens: {
        Row: {
          applicant_id: string
          created_at: string
          expires_at: string
          id: string
          token_hash: string
          used_at: string | null
        }
        Insert: {
          applicant_id: string
          created_at?: string
          expires_at: string
          id?: string
          token_hash: string
          used_at?: string | null
        }
        Update: {
          applicant_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          token_hash?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "resume_tokens_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
          },
        ]
      }
      review_photos: {
        Row: {
          bytes: number | null
          created_at: string
          draft_id: string | null
          id: string
          ip_hash: string | null
          mime: string | null
          storage_path: string
          submission_id: string | null
        }
        Insert: {
          bytes?: number | null
          created_at?: string
          draft_id?: string | null
          id?: string
          ip_hash?: string | null
          mime?: string | null
          storage_path: string
          submission_id?: string | null
        }
        Update: {
          bytes?: number | null
          created_at?: string
          draft_id?: string | null
          id?: string
          ip_hash?: string | null
          mime?: string | null
          storage_path?: string
          submission_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "review_photos_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "review_submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      review_submissions: {
        Row: {
          consent_giveaway: boolean | null
          consent_public: boolean | null
          contact_email: string | null
          contact_name: string | null
          created_at: string
          deposit_returned: string | null
          draft_id: string | null
          frustration: string | null
          id: string
          ip_hash: string | null
          is_student: boolean | null
          overall_rating: number | null
          overall_title: string | null
          property_address: string | null
          property_area: string | null
          property_postcode: string | null
          referrer: string | null
          rent_again: string | null
          rent_amount: string | null
          reviewing_who: string | null
          source: string | null
          stay_length: string | null
          still_living: boolean | null
          university: string | null
          user_agent: string | null
        }
        Insert: {
          consent_giveaway?: boolean | null
          consent_public?: boolean | null
          contact_email?: string | null
          contact_name?: string | null
          created_at?: string
          deposit_returned?: string | null
          draft_id?: string | null
          frustration?: string | null
          id?: string
          ip_hash?: string | null
          is_student?: boolean | null
          overall_rating?: number | null
          overall_title?: string | null
          property_address?: string | null
          property_area?: string | null
          property_postcode?: string | null
          referrer?: string | null
          rent_again?: string | null
          rent_amount?: string | null
          reviewing_who?: string | null
          source?: string | null
          stay_length?: string | null
          still_living?: boolean | null
          university?: string | null
          user_agent?: string | null
        }
        Update: {
          consent_giveaway?: boolean | null
          consent_public?: boolean | null
          contact_email?: string | null
          contact_name?: string | null
          created_at?: string
          deposit_returned?: string | null
          draft_id?: string | null
          frustration?: string | null
          id?: string
          ip_hash?: string | null
          is_student?: boolean | null
          overall_rating?: number | null
          overall_title?: string | null
          property_address?: string | null
          property_area?: string | null
          property_postcode?: string | null
          referrer?: string | null
          rent_again?: string | null
          rent_amount?: string | null
          reviewing_who?: string | null
          source?: string | null
          stay_length?: string | null
          still_living?: boolean | null
          university?: string | null
          user_agent?: string | null
        }
        Relationships: []
      }
      reviews: {
        Row: {
          area: string | null
          body: string | null
          created_at: string
          flags: string[] | null
          id: string
          kind: string | null
          postcode: string | null
          rating: number | null
          subject_name: string | null
          submission_id: string | null
        }
        Insert: {
          area?: string | null
          body?: string | null
          created_at?: string
          flags?: string[] | null
          id?: string
          kind?: string | null
          postcode?: string | null
          rating?: number | null
          subject_name?: string | null
          submission_id?: string | null
        }
        Update: {
          area?: string | null
          body?: string | null
          created_at?: string
          flags?: string[] | null
          id?: string
          kind?: string | null
          postcode?: string | null
          rating?: number | null
          subject_name?: string | null
          submission_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reviews_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "review_submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      room_occupancy_assignments: {
        Row: {
          created_at: string
          ends_on: string | null
          id: string
          property_id: string
          property_occupancy_id: string
          room_id: string
          starts_on: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          ends_on?: string | null
          id?: string
          property_id: string
          property_occupancy_id: string
          room_id: string
          starts_on: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          ends_on?: string | null
          id?: string
          property_id?: string
          property_occupancy_id?: string
          room_id?: string
          starts_on?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignment_occupancy_same_property"
            columns: ["property_occupancy_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_occupancies"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "assignment_room_same_property"
            columns: ["room_id", "property_id"]
            isOneToOne: false
            referencedRelation: "property_rooms"
            referencedColumns: ["id", "property_id"]
          },
          {
            foreignKeyName: "room_occupancy_assignments_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      story_submissions: {
        Row: {
          archived_at: string | null
          challenged: string | null
          city: string | null
          consent_publish: boolean
          consent_research: boolean
          created_at: string
          discovered_after: string | null
          email: string | null
          ever_rented: string | null
          founder_note: string | null
          honeypot_tripped: boolean
          id: string
          included_in_edition_id: string | null
          insight_candidate: boolean
          issues: string[] | null
          read_at: string | null
          replied_at: string | null
          source: string | null
          story: string
          themes: string[] | null
          wants_updates: boolean
          wished_existed: string | null
        }
        Insert: {
          archived_at?: string | null
          challenged?: string | null
          city?: string | null
          consent_publish?: boolean
          consent_research?: boolean
          created_at?: string
          discovered_after?: string | null
          email?: string | null
          ever_rented?: string | null
          founder_note?: string | null
          honeypot_tripped?: boolean
          id?: string
          included_in_edition_id?: string | null
          insight_candidate?: boolean
          issues?: string[] | null
          read_at?: string | null
          replied_at?: string | null
          source?: string | null
          story: string
          themes?: string[] | null
          wants_updates?: boolean
          wished_existed?: string | null
        }
        Update: {
          archived_at?: string | null
          challenged?: string | null
          city?: string | null
          consent_publish?: boolean
          consent_research?: boolean
          created_at?: string
          discovered_after?: string | null
          email?: string | null
          ever_rented?: string | null
          founder_note?: string | null
          honeypot_tripped?: boolean
          id?: string
          included_in_edition_id?: string | null
          insight_candidate?: boolean
          issues?: string[] | null
          read_at?: string | null
          replied_at?: string | null
          source?: string | null
          story?: string
          themes?: string[] | null
          wants_updates?: boolean
          wished_existed?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "story_included_edition_fk"
            columns: ["included_in_edition_id"]
            isOneToOne: false
            referencedRelation: "heard_editions"
            referencedColumns: ["id"]
          },
        ]
      }
      tenancies: {
        Row: {
          created_at: string
          created_by: string | null
          ends_on: string | null
          id: string
          property_id: string
          reference: string | null
          starts_on: string | null
          status: string
          tenancy_type: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          ends_on?: string | null
          id?: string
          property_id: string
          reference?: string | null
          starts_on?: string | null
          status?: string
          tenancy_type?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          ends_on?: string | null
          id?: string
          property_id?: string
          reference?: string | null
          starts_on?: string | null
          status?: string
          tenancy_type?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenancies_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      uploads: {
        Row: {
          applicant_id: string | null
          bucket: string
          created_at: string
          filename: string
          id: string
          kind: Database["public"]["Enums"]["upload_kind"]
          mime_type: string | null
          path: string
          size_bytes: number | null
          user_id: string | null
        }
        Insert: {
          applicant_id?: string | null
          bucket: string
          created_at?: string
          filename: string
          id?: string
          kind: Database["public"]["Enums"]["upload_kind"]
          mime_type?: string | null
          path: string
          size_bytes?: number | null
          user_id?: string | null
        }
        Update: {
          applicant_id?: string | null
          bucket?: string
          created_at?: string
          filename?: string
          id?: string
          kind?: Database["public"]["Enums"]["upload_kind"]
          mime_type?: string | null
          path?: string
          size_bytes?: number | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "uploads_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
          },
        ]
      }
      user_consents: {
        Row: {
          consent_type: Database["public"]["Enums"]["consent_type"]
          created_at: string
          decided_at: string
          decision: Database["public"]["Enums"]["consent_decision"]
          document_version: string | null
          // ── PENDING migration 0040 — HAND-WRITTEN SHIM ─────────────────────
          // 0040 adds `event_sequence bigint generated always as identity` as the
          // deterministic ordering authority. Shimmed so the read path can
          // `.order("event_sequence")` before the migration lands; regenerating
          // after 0040 makes this a zero-diff.
          event_sequence: number
          id: string
          source: Database["public"]["Enums"]["consent_source"]
          user_id: string
        }
        Insert: {
          consent_type: Database["public"]["Enums"]["consent_type"]
          created_at?: string
          decided_at?: string
          decision: Database["public"]["Enums"]["consent_decision"]
          document_version?: string | null
          id?: string
          source: Database["public"]["Enums"]["consent_source"]
          user_id: string
        }
        Update: {
          consent_type?: Database["public"]["Enums"]["consent_type"]
          created_at?: string
          decided_at?: string
          decision?: Database["public"]["Enums"]["consent_decision"]
          document_version?: string | null
          id?: string
          source?: Database["public"]["Enums"]["consent_source"]
          user_id?: string
        }
        Relationships: []
      }
      waitlist: {
        Row: {
          city: string | null
          created_at: string
          email: string
          id: string
          referrer: string | null
          source: string
          user_agent: string | null
        }
        Insert: {
          city?: string | null
          created_at?: string
          email: string
          id?: string
          referrer?: string | null
          source?: string
          user_agent?: string | null
        }
        Update: {
          city?: string | null
          created_at?: string
          email?: string
          id?: string
          referrer?: string | null
          source?: string
          user_agent?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _db_audit: { Args: never; Returns: Json }
      // ── PENDING migration 0041 — HAND-WRITTEN SHIM, REPLACE ON REGEN ─────────
      // 0041 (supabase/migrations/0041_accepted_photo_counts_fn.sql) is NOT yet
      // applied. This entry exists ONLY so `db.rpc("accepted_photo_counts")`
      // typechecks before the DB lands. It is placed in its alphabetical slot (right
      // after `_db_audit`), where the generator emits it. After applying 0041,
      // REGENERATE this file (Supabase MCP generate_typescript_types): a SETOF/table
      // function emits exactly this Args + Returns shape (an array of the row), so the
      // CONTENT is a zero-diff (regen also reorders the OTHER pending shims into
      // alphabetical order — that reorder is theirs, not this entry's). Until applied
      // the RPC errors at runtime, which the reader turns into READ_FAILED (never a
      // fabricated 0) — see loadAcceptedPhotoCountsResult.
      accepted_photo_counts: {
        Args: {
          p_inspection_id: string
          p_viewer_occupancy_id: string
        }
        Returns: {
          inspection_room_id: string
          accepted_photo_count: number
        }[]
      }
      // ── PENDING migration 0039 — HAND-WRITTEN SHIM, REPLACE ON REGEN ─────────
      // 0039 (supabase/migrations/0039_property_rooms_idempotency.sql) is NOT yet
      // applied. This entry exists ONLY so `db.rpc("add_property_rooms_idempotent")`
      // typechecks before the DB lands. After applying 0039, REGENERATE this file
      // (Supabase MCP generate_typescript_types) — that will (a) emit this exact
      // signature (Args are alphabetical, Returns: Json) so this block becomes a
      // zero-diff, and (b) ADD `Tables.api_idempotency_records` (Row/Insert/Update),
      // which is deliberately NOT shimmed here because no TypeScript reads that
      // table. Do not hand-write a Row type for it (see the property_media_derivatives
      // shim lesson in AGENTS.md).
      add_property_rooms_idempotent: {
        Args: {
          p_assign_private_to_self: boolean
          p_endpoint: string
          p_idempotency_key: string
          p_property_id: string
          p_request_hash: string
          p_rooms: Json
          p_user_id: string
        }
        Returns: Json
      }
      // ── PENDING migration 0040 — HAND-WRITTEN SHIM, REPLACE ON REGEN ──────────
      // 0040 (supabase/migrations/0040_consent_idempotency_ledger.sql) is NOT yet
      // applied. This entry exists ONLY so `db.rpc("record_consents_idempotent")`
      // typechecks before the DB lands. After applying 0040, REGENERATE this file
      // (Supabase MCP generate_typescript_types) — that emits this exact signature
      // (Args alphabetical, Returns: Json) so this block becomes a zero-diff, and
      // ADDS `Tables.account_idempotency_records`, deliberately NOT shimmed here
      // because no TypeScript reads that table.
      record_consents_idempotent: {
        Args: {
          p_consents: Json
          p_idempotency_key: string
          p_operation: string
          p_request_hash: string
          p_user_id: string
        }
        Returns: Json
      }
      // ── PENDING migrations 0042 + 0043 + 0044 — HAND-WRITTEN SHIMS, REPLACE ON REGEN ─
      // 0042 viewer_visible_document_count (returns table → array-of-row) and 0043
      // authorize_/finalize_/promote_property_document (return jsonb → Json). 0044
      // changes authorize to the 22-arg form (adds p_visibility_tenancy_id, below).
      // NOT yet applied; exist so db.rpc(...) typechecks. Zero-diff ONLY when
      // regenerated against a DB with the WHOLE chain applied (0042+0043+0044) — a
      // regen against 0042+0043 would revert authorize to 21 args.
      authorize_property_document: {
        Args: {
          p_access_window_end: string | null
          p_access_window_start: string
          p_declared_size_bytes: number
          p_document_id: string
          p_document_type: string
          p_expires_at: string | null
          p_finalisation_deadline: string
          p_idempotency_key: string
          p_max_active: number
          p_max_total_bytes: number
          p_mime_type: string
          p_object_path: string
          p_property_id: string
          p_source: string
          p_subject_occupancy_id: string | null
          p_supersedes_document_id: string | null
          p_tenancy_id: string | null
          p_title: string | null
          p_upload_expires_at: string
          p_uploaded_by_occupancy_id: string
          p_visibility: string
          p_visibility_tenancy_id: string | null
        }
        Returns: Json
      }
      finalize_property_document: {
        Args: {
          p_actual_size_bytes: number
          p_document_id: string
          p_max_total_bytes: number
          p_mime_type: string
          p_sha256: string
        }
        Returns: Json
      }
      promote_property_document: {
        Args: {
          p_document_id: string
        }
        Returns: Json
      }
      viewer_visible_document_count: {
        Args: {
          p_property_id: string
          p_viewer_user_id: string
        }
        Returns: {
          property_id: string
          document_count: number
        }[]
      }
      // ── PENDING migration 0040 — HAND-WRITTEN SHIMS ────────────────────────
      account_setup_state: {
        Args: {
          p_privacy_version: string
          p_terms_version: string
          p_user_id: string
        }
        Returns: Json
      }
      current_consents: { Args: { p_user_id: string }; Returns: Json }
      can_manage_property: { Args: { p_property_id: string }; Returns: boolean }
      can_view_property_inspection: {
        Args: { p_inspection_id: string }
        Returns: boolean
      }
      create_property_inspection: {
        Args: {
          p_occupancy_id: string
          p_property_id: string
          p_window_ends_at: string
          p_window_starts_at: string
        }
        Returns: string
      }
      get_user_id_by_email: { Args: { p_email: string }; Returns: string }
      increment_feature_vote: { Args: { request_id: string }; Returns: number }
      is_admin: { Args: never; Returns: boolean }
      is_property_occupant: {
        Args: { p_property_id: string }
        Returns: boolean
      }
      occupancy_period: {
        Args: { p_ends_on: string; p_starts_on: string }
        Returns: unknown
      }
      owns_capture_session: {
        Args: { p_occupancy_id: string }
        Returns: boolean
      }
      rate_limit_hit: {
        Args: { p_bucket: string; p_max: number; p_window_seconds: number }
        Returns: boolean
      }
    }
    Enums: {
      application_status:
        | "new"
        | "ai_reviewed"
        | "manual_review"
        | "shortlisted"
        | "interview_invited"
        | "interview_booked"
        | "interview_complete"
        | "task_sent"
        | "offer"
        | "accepted"
        | "waitlisted"
        | "rejected"
        | "withdrawn"
      beta_tester_level: "bronze" | "silver" | "gold" | "founding_tester"
      bug_severity: "low" | "medium" | "high" | "critical"
      bug_status: "new" | "triaged" | "in_progress" | "fixed" | "wont_fix"
      community_post_kind: "announcement" | "discussion"
      consent_decision: "GRANTED" | "WITHDRAWN"
      consent_source: "ACCOUNT_CREATION" | "ACCOUNT_SETTINGS"
      consent_type: "TERMS_OF_USE" | "PRIVACY_NOTICE" | "PRODUCT_UPDATES"
      interview_outcome:
        | "pending"
        | "passed"
        | "failed"
        | "no_show"
        | "rescheduled"
        | "cancelled"
      research_category:
        | "deposit_disputes"
        | "maintenance_issues"
        | "scam_listings"
        | "guarantor_problems"
        | "property_condition"
        | "bills_utilities"
        | "move_in_problems"
        | "move_out_problems"
        | "agent_communication"
        | "landlord_communication"
        | "other"
      upload_kind: "cv" | "portfolio" | "audio" | "video" | "evidence" | "other"
      user_role:
        | "super_admin"
        | "admin"
        | "applicant"
        | "contributor"
        | "ambassador"
        | "beta_tester"
        | "community_member"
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
    Enums: {
      application_status: [
        "new",
        "ai_reviewed",
        "manual_review",
        "shortlisted",
        "interview_invited",
        "interview_booked",
        "interview_complete",
        "task_sent",
        "offer",
        "accepted",
        "waitlisted",
        "rejected",
        "withdrawn",
      ],
      beta_tester_level: ["bronze", "silver", "gold", "founding_tester"],
      bug_severity: ["low", "medium", "high", "critical"],
      bug_status: ["new", "triaged", "in_progress", "fixed", "wont_fix"],
      community_post_kind: ["announcement", "discussion"],
      consent_decision: ["GRANTED", "WITHDRAWN"],
      consent_source: ["ACCOUNT_CREATION", "ACCOUNT_SETTINGS"],
      consent_type: ["TERMS_OF_USE", "PRIVACY_NOTICE", "PRODUCT_UPDATES"],
      interview_outcome: [
        "pending",
        "passed",
        "failed",
        "no_show",
        "rescheduled",
        "cancelled",
      ],
      research_category: [
        "deposit_disputes",
        "maintenance_issues",
        "scam_listings",
        "guarantor_problems",
        "property_condition",
        "bills_utilities",
        "move_in_problems",
        "move_out_problems",
        "agent_communication",
        "landlord_communication",
        "other",
      ],
      upload_kind: ["cv", "portfolio", "audio", "video", "evidence", "other"],
      user_role: [
        "super_admin",
        "admin",
        "applicant",
        "contributor",
        "ambassador",
        "beta_tester",
        "community_member",
      ],
    },
  },
} as const
