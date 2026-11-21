CREATE TABLE "creator_identity_verifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"creator_type" text NOT NULL,
	"provider" text NOT NULL,
	"provider_session_ref" text NOT NULL,
	"provider_result_ref" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"failure_reason" text,
	"assurance" text,
	"identity_envelope" jsonb,
	"raw_result_envelope" jsonb,
	"person_fingerprint" text,
	"business_fingerprint" text,
	"started_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"minimized_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "creator_identity_creator_type_check" CHECK ("creator_identity_verifications"."creator_type" in ('vn_individual', 'household_business', 'foreign_individual')),
	CONSTRAINT "creator_identity_provider_check" CHECK ("creator_identity_verifications"."provider" ~ '^[a-z][a-z0-9_]{1,31}$'),
	CONSTRAINT "creator_identity_state_check" CHECK ("creator_identity_verifications"."state" in ('pending', 'passed', 'failed', 'expired', 'superseded')),
	CONSTRAINT "creator_identity_failure_reason_check" CHECK ("creator_identity_verifications"."failure_reason" in ('provider_rejected', 'identity_in_use', 'session_expired')),
	CONSTRAINT "creator_identity_assurance_check" CHECK (char_length("creator_identity_verifications"."assurance") <= 200),
	CONSTRAINT "creator_identity_identity_envelope_check" CHECK ("creator_identity_verifications"."identity_envelope" is null or coalesce(
  jsonb_typeof("creator_identity_verifications"."identity_envelope") = 'object' and octet_length("creator_identity_verifications"."identity_envelope"::text) <= 24000
  and "creator_identity_verifications"."identity_envelope"->'version' = '1'::jsonb and "creator_identity_verifications"."identity_envelope"->>'algorithm' = 'A256GCM'
  and jsonb_typeof("creator_identity_verifications"."identity_envelope"->'keyId') = 'string' and "creator_identity_verifications"."identity_envelope"->>'keyId' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
  and jsonb_typeof("creator_identity_verifications"."identity_envelope"->'nonce') = 'string' and "creator_identity_verifications"."identity_envelope"->>'nonce' ~ '^[A-Za-z0-9_-]{16}$'
  and jsonb_typeof("creator_identity_verifications"."identity_envelope"->'ciphertext') = 'string' and "creator_identity_verifications"."identity_envelope"->>'ciphertext' ~ '^[A-Za-z0-9_-]+$'
  and jsonb_typeof("creator_identity_verifications"."identity_envelope"->'authenticationTag') = 'string' and "creator_identity_verifications"."identity_envelope"->>'authenticationTag' ~ '^[A-Za-z0-9_-]{22}$'
  and "creator_identity_verifications"."identity_envelope" - ARRAY['version','algorithm','keyId','nonce','ciphertext','authenticationTag'] = '{}'::jsonb,
  false)),
	CONSTRAINT "creator_identity_raw_result_envelope_check" CHECK ("creator_identity_verifications"."raw_result_envelope" is null or coalesce(
  jsonb_typeof("creator_identity_verifications"."raw_result_envelope") = 'object' and octet_length("creator_identity_verifications"."raw_result_envelope"::text) <= 24000
  and "creator_identity_verifications"."raw_result_envelope"->'version' = '1'::jsonb and "creator_identity_verifications"."raw_result_envelope"->>'algorithm' = 'A256GCM'
  and jsonb_typeof("creator_identity_verifications"."raw_result_envelope"->'keyId') = 'string' and "creator_identity_verifications"."raw_result_envelope"->>'keyId' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
  and jsonb_typeof("creator_identity_verifications"."raw_result_envelope"->'nonce') = 'string' and "creator_identity_verifications"."raw_result_envelope"->>'nonce' ~ '^[A-Za-z0-9_-]{16}$'
  and jsonb_typeof("creator_identity_verifications"."raw_result_envelope"->'ciphertext') = 'string' and "creator_identity_verifications"."raw_result_envelope"->>'ciphertext' ~ '^[A-Za-z0-9_-]+$'
  and jsonb_typeof("creator_identity_verifications"."raw_result_envelope"->'authenticationTag') = 'string' and "creator_identity_verifications"."raw_result_envelope"->>'authenticationTag' ~ '^[A-Za-z0-9_-]{22}$'
  and "creator_identity_verifications"."raw_result_envelope" - ARRAY['version','algorithm','keyId','nonce','ciphertext','authenticationTag'] = '{}'::jsonb,
  false)),
	CONSTRAINT "creator_identity_person_fingerprint_check" CHECK ("creator_identity_verifications"."person_fingerprint" ~ '^hmac-sha256:v1:[A-Za-z0-9_-]{43}$'),
	CONSTRAINT "creator_identity_business_fingerprint_check" CHECK ("creator_identity_verifications"."business_fingerprint" ~ '^hmac-sha256:v1:[A-Za-z0-9_-]{43}$'),
	CONSTRAINT "creator_identity_pending_check" CHECK ("creator_identity_verifications"."state" <> 'pending' or (
    "creator_identity_verifications"."completed_at" is null and "creator_identity_verifications"."provider_result_ref" is null and "creator_identity_verifications"."failure_reason" is null
    and "creator_identity_verifications"."identity_envelope" is null and "creator_identity_verifications"."person_fingerprint" is null and "creator_identity_verifications"."business_fingerprint" is null
  )),
	CONSTRAINT "creator_identity_passed_check" CHECK ("creator_identity_verifications"."state" <> 'passed' or (
    "creator_identity_verifications"."completed_at" is not null and "creator_identity_verifications"."provider_result_ref" is not null and "creator_identity_verifications"."identity_envelope" is not null
    and "creator_identity_verifications"."person_fingerprint" is not null and "creator_identity_verifications"."failure_reason" is null and "creator_identity_verifications"."minimized_at" is null
    and ("creator_identity_verifications"."business_fingerprint" is not null) = ("creator_identity_verifications"."creator_type" = 'household_business')
  )),
	CONSTRAINT "creator_identity_failed_check" CHECK ("creator_identity_verifications"."state" <> 'failed' or (
    "creator_identity_verifications"."completed_at" is not null and "creator_identity_verifications"."failure_reason" is not null
    and "creator_identity_verifications"."failure_reason" in ('provider_rejected', 'identity_in_use') and "creator_identity_verifications"."identity_envelope" is null
  )),
	CONSTRAINT "creator_identity_expired_check" CHECK ("creator_identity_verifications"."state" <> 'expired' or (
    "creator_identity_verifications"."completed_at" is not null and "creator_identity_verifications"."failure_reason" is not null
    and "creator_identity_verifications"."failure_reason" = 'session_expired' and "creator_identity_verifications"."identity_envelope" is null
  )),
	CONSTRAINT "creator_identity_superseded_check" CHECK ("creator_identity_verifications"."state" <> 'superseded' or (
    "creator_identity_verifications"."completed_at" is not null and "creator_identity_verifications"."failure_reason" is null
    and ("creator_identity_verifications"."identity_envelope" is not null or "creator_identity_verifications"."minimized_at" is not null)
  )),
	CONSTRAINT "creator_identity_minimized_check" CHECK ("creator_identity_verifications"."minimized_at" is null or (
    "creator_identity_verifications"."identity_envelope" is null and "creator_identity_verifications"."raw_result_envelope" is null
  ))
);
--> statement-breakpoint
ALTER TABLE "payments_unmatched_deposits" DROP CONSTRAINT "payments_unmatched_reason_check";--> statement-breakpoint
ALTER TABLE "creator_application_revisions" ADD COLUMN "identity_verification_id" uuid;--> statement-breakpoint
ALTER TABLE "creator_identity_verifications" ADD CONSTRAINT "creator_identity_verifications_user_id_identity_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity_users"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE UNIQUE INDEX "creator_identity_session_ref_uidx" ON "creator_identity_verifications" USING btree ("provider_session_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "creator_identity_result_ref_uidx" ON "creator_identity_verifications" USING btree ("provider_result_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "creator_identity_passed_person_uidx" ON "creator_identity_verifications" USING btree ("person_fingerprint") WHERE "creator_identity_verifications"."state" = 'passed';--> statement-breakpoint
CREATE UNIQUE INDEX "creator_identity_passed_business_uidx" ON "creator_identity_verifications" USING btree ("business_fingerprint") WHERE "creator_identity_verifications"."state" = 'passed' and "creator_identity_verifications"."business_fingerprint" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "creator_identity_passed_user_uidx" ON "creator_identity_verifications" USING btree ("user_id") WHERE "creator_identity_verifications"."state" = 'passed';--> statement-breakpoint
CREATE UNIQUE INDEX "creator_identity_pending_user_uidx" ON "creator_identity_verifications" USING btree ("user_id") WHERE "creator_identity_verifications"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "creator_identity_user_started_idx" ON "creator_identity_verifications" USING btree ("user_id","started_at");--> statement-breakpoint
ALTER TABLE "creator_application_revisions" ADD CONSTRAINT "creator_application_revisions_identity_verification_fk" FOREIGN KEY ("identity_verification_id") REFERENCES "creator_identity_verifications"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "payments_unmatched_deposits" ADD CONSTRAINT "payments_unmatched_reason_check" CHECK ("payments_unmatched_deposits"."reason" in ('amount_mismatch', 'reference_mismatch', 'source_mismatch', 'unidentified_source', 'late', 'duplicate', 'sender_name_mismatch'));
