// AUTO-GENERATED from the Accqui_hiring Supabase project (post phase_1b).
// Regenerate via the Supabase MCP generate_typescript_types tool or
// `supabase gen types typescript --project-id kslhjgbvivxtgbeikpsr`.
// Do not hand-edit.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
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
        Update: Partial<Database["public"]["Tables"]["ambassadors"]["Insert"]>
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
          gdpr_consent_ip: unknown | null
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
          gdpr_consent_ip?: unknown | null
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
        Update: Partial<Database["public"]["Tables"]["applicants"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["audit_logs"]["Insert"]>
        Relationships: []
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
        Update: Partial<Database["public"]["Tables"]["beta_testers"]["Insert"]>
        Relationships: []
      }
      candidate_answers: {
        Row: {
          answer: string | null
          applicant_id: string
          audio_file_id: string | null
          audio_storage_consent_given: boolean
          audio_storage_consent_at: string | null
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
          voice_consent_given: boolean
          voice_consent_at: string | null
          voice_provider: string | null
        }
        Insert: {
          answer?: string | null
          applicant_id: string
          audio_file_id?: string | null
          audio_storage_consent_given?: boolean
          audio_storage_consent_at?: string | null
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
          voice_consent_given?: boolean
          voice_consent_at?: string | null
          voice_provider?: string | null
        }
        Update: Partial<Database["public"]["Tables"]["candidate_answers"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["candidate_audio_submissions"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["candidate_scores"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["contributors"]["Insert"]>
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
      admin_invites: {
        Row: {
          id: string
          email: string
          role: string
          invited_by: string | null
          token_hash: string
          expires_at: string
          accepted_at: string | null
          accepted_by: string | null
          revoked_at: string | null
          revoked_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          email: string
          role?: string
          invited_by?: string | null
          token_hash: string
          expires_at?: string
          accepted_at?: string | null
          accepted_by?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          created_at?: string
        }
        Update: Partial<Database["public"]["Tables"]["admin_invites"]["Insert"]>
        Relationships: []
      }
      email_otp_codes: {
        Row: {
          email: string
          code_hash: string
          expires_at: string
          attempts: number
          last_sent_at: string
          created_at: string
        }
        Insert: {
          email: string
          code_hash: string
          expires_at: string
          attempts?: number
          last_sent_at?: string
          created_at?: string
        }
        Update: Partial<Database["public"]["Tables"]["email_otp_codes"]["Insert"]>
        Relationships: []
      }
      email_template_overrides: {
        Row: {
          template_key: string
          subject: string | null
          text_body: string | null
          html_body: string | null
          disabled: boolean
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          template_key: string
          subject?: string | null
          text_body?: string | null
          html_body?: string | null
          disabled?: boolean
          updated_by?: string | null
          updated_at?: string
        }
        Update: Partial<Database["public"]["Tables"]["email_template_overrides"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["feature_requests"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["interviews"]["Insert"]>
        Relationships: [
          {
            foreignKeyName: "interviews_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
            referencedColumns: ["id"]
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
        Update: Partial<Database["public"]["Tables"]["interview_scorecards"]["Insert"]>
        Relationships: [
          {
            foreignKeyName: "interview_scorecards_interview_id_fkey"
            columns: ["interview_id"]
            isOneToOne: false
            referencedRelation: "interviews"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "interview_scorecards_applicant_id_fkey"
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
        Update: Partial<Database["public"]["Tables"]["candidate_feedback_reports"]["Insert"]>
        Relationships: [
          {
            foreignKeyName: "candidate_feedback_reports_interview_id_fkey"
            columns: ["interview_id"]
            isOneToOne: false
            referencedRelation: "interviews"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "candidate_feedback_reports_applicant_id_fkey"
            columns: ["applicant_id"]
            isOneToOne: false
            referencedRelation: "applicants"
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
        Update: Partial<Database["public"]["Tables"]["notifications"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["profiles"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["research_responses"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["uploads"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["waitlist"]["Insert"]>
        Relationships: []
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
        Update: Partial<
          Database["public"]["Tables"]["review_submissions"]["Insert"]
        >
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
        Update: Partial<Database["public"]["Tables"]["reviews"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["review_photos"]["Insert"]>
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
        Update: Partial<Database["public"]["Tables"]["rate_limits"]["Insert"]>
        Relationships: []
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
          consent_research: boolean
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
        Update: Partial<
          Database["public"]["Tables"]["story_submissions"]["Insert"]
        >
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
        Update: Partial<
          Database["public"]["Tables"]["email_sends"]["Insert"]
        >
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
        Update: Partial<
          Database["public"]["Tables"]["email_outbox"]["Insert"]
        >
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
        Update: Partial<
          Database["public"]["Tables"]["resume_tokens"]["Insert"]
        >
        Relationships: []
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
        Update: Partial<
          Database["public"]["Tables"]["heard_editions"]["Insert"]
        >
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
        Update: Partial<Database["public"]["Tables"]["beta_invites"]["Insert"]>
        Relationships: []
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
        Update: Partial<
          Database["public"]["Tables"]["move_in_records"]["Insert"]
        >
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
        Update: Partial<Database["public"]["Tables"]["move_in_rooms"]["Insert"]>
        Relationships: []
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
        Update: Partial<
          Database["public"]["Tables"]["move_in_photos"]["Insert"]
        >
        Relationships: []
      }
      community_posts: {
        Row: {
          id: string
          author_id: string | null
          kind: Database["public"]["Enums"]["community_post_kind"]
          title: string
          body: string | null
          pinned: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          author_id?: string | null
          kind?: Database["public"]["Enums"]["community_post_kind"]
          title: string
          body?: string | null
          pinned?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database["public"]["Tables"]["community_posts"]["Insert"]>
        Relationships: []
      }
      community_comments: {
        Row: {
          id: string
          post_id: string
          author_id: string | null
          body: string
          created_at: string
        }
        Insert: {
          id?: string
          post_id: string
          author_id?: string | null
          body: string
          created_at?: string
        }
        Update: Partial<Database["public"]["Tables"]["community_comments"]["Insert"]>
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
          id: string
          title: string
          description: string | null
          starts_at: string | null
          location: string | null
          url: string | null
          created_at: string
        }
        Insert: {
          id?: string
          title: string
          description?: string | null
          starts_at?: string | null
          location?: string | null
          url?: string | null
          created_at?: string
        }
        Update: Partial<Database["public"]["Tables"]["community_events"]["Insert"]>
        Relationships: []
      }
      bug_reports: {
        Row: {
          id: string
          reporter_id: string | null
          email: string | null
          title: string
          description: string | null
          severity: Database["public"]["Enums"]["bug_severity"]
          status: Database["public"]["Enums"]["bug_status"]
          url: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          reporter_id?: string | null
          email?: string | null
          title: string
          description?: string | null
          severity?: Database["public"]["Enums"]["bug_severity"]
          status?: Database["public"]["Enums"]["bug_status"]
          url?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database["public"]["Tables"]["bug_reports"]["Insert"]>
        Relationships: []
      }
      restart_london_recipients: {
        Row: {
          id: string
          email: string
          full_name: string | null
          first_name: string | null
          internship_role: string | null
          source_status: string | null
          email_valid: boolean
          email_corrected: boolean
          suppressed: boolean
          unsubscribe_token: string
          send_status: string
          last_sent_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          email: string
          full_name?: string | null
          first_name?: string | null
          internship_role?: string | null
          source_status?: string | null
          email_valid?: boolean
          email_corrected?: boolean
          suppressed?: boolean
          unsubscribe_token: string
          send_status?: string
          last_sent_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database["public"]["Tables"]["restart_london_recipients"]["Insert"]>
        Relationships: []
      }
      email_suppressions: {
        Row: {
          email: string
          reason: string
          source: string | null
          created_at: string
        }
        Insert: {
          email: string
          reason: string
          source?: string | null
          created_at?: string
        }
        Update: Partial<Database["public"]["Tables"]["email_suppressions"]["Insert"]>
        Relationships: []
      }
    }
    Views: Record<string, never>
    Functions: {
      rate_limit_hit: {
        Args: { p_bucket: string; p_window_seconds: number; p_max: number }
        Returns: boolean
      }
      is_admin: { Args: Record<string, never>; Returns: boolean }
      increment_feature_vote: {
        Args: { request_id: string }
        Returns: number
      }
      get_user_id_by_email: {
        Args: { p_email: string }
        Returns: string | null
      }
    }
    Enums: {
      application_status:
        | "new" | "ai_reviewed" | "manual_review" | "shortlisted"
        | "interview_invited" | "interview_booked" | "interview_complete"
        | "task_sent" | "offer" | "accepted" | "waitlisted" | "rejected" | "withdrawn"
      beta_tester_level: "bronze" | "silver" | "gold" | "founding_tester"
      community_post_kind: "announcement" | "discussion"
      bug_severity: "low" | "medium" | "high" | "critical"
      bug_status: "new" | "triaged" | "in_progress" | "fixed" | "wont_fix"
      interview_outcome:
        | "pending" | "passed" | "failed" | "no_show" | "rescheduled" | "cancelled"
      research_category:
        | "deposit_disputes" | "maintenance_issues" | "scam_listings"
        | "guarantor_problems" | "property_condition" | "bills_utilities"
        | "move_in_problems" | "move_out_problems" | "agent_communication"
        | "landlord_communication" | "other"
      upload_kind: "cv" | "portfolio" | "audio" | "video" | "evidence" | "other"
      user_role:
        | "super_admin" | "admin" | "applicant" | "contributor" | "ambassador"
        | "beta_tester" | "community_member"
    }
    CompositeTypes: Record<string, never>
  }
}
