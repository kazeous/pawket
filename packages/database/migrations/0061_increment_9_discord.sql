CREATE TABLE "notification_discord_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"notification_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"state" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"lease_expires_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"failure_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_discord_deliveries_state_check" CHECK ("notification_discord_deliveries"."state" in ('pending', 'sending', 'sent', 'skipped', 'failed')),
	CONSTRAINT "notification_discord_deliveries_attempts_check" CHECK ("notification_discord_deliveries"."attempts" between 0 and 10),
	CONSTRAINT "notification_discord_deliveries_failure_check" CHECK ("notification_discord_deliveries"."failure_code" in ('unreachable', 'rejected', 'retry_limit', 'not_linked', 'category_off', 'account_closed', 'read_before_send', 'stale')),
	CONSTRAINT "notification_discord_deliveries_lease_check" CHECK (("notification_discord_deliveries"."state" = 'sending') = ("notification_discord_deliveries"."lease_expires_at" is not null)),
	CONSTRAINT "notification_discord_deliveries_sent_check" CHECK (("notification_discord_deliveries"."state" = 'sent') = ("notification_discord_deliveries"."sent_at" is not null)),
	CONSTRAINT "notification_discord_deliveries_failed_check" CHECK (("notification_discord_deliveries"."state" in ('skipped','failed')) = ("notification_discord_deliveries"."failure_code" is not null))
);
--> statement-breakpoint
CREATE TABLE "notification_discord_link_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"state_hash" text NOT NULL,
	"browser_binding_hash" text NOT NULL,
	"verifier_envelope" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	CONSTRAINT "notification_discord_link_attempts_session_check" CHECK (char_length("notification_discord_link_attempts"."session_id") between 1 and 200),
	CONSTRAINT "notification_discord_link_attempts_expiry_check" CHECK ("notification_discord_link_attempts"."expires_at" > "notification_discord_link_attempts"."created_at")
);
--> statement-breakpoint
CREATE TABLE "notification_discord_links" (
	"user_id" text PRIMARY KEY NOT NULL,
	"discord_user_id" text NOT NULL,
	"display_name" text NOT NULL,
	"state" text NOT NULL,
	"unreachable_reason" text,
	"categories" text[] DEFAULT '{}'::text[] NOT NULL,
	"dm_channel_id" text,
	"last_test_at" timestamp with time zone,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_discord_links_discord_user_check" CHECK ("notification_discord_links"."discord_user_id" ~ '^[0-9]{17,20}$'),
	CONSTRAINT "notification_discord_links_display_name_check" CHECK (char_length("notification_discord_links"."display_name") between 1 and 100),
	CONSTRAINT "notification_discord_links_state_check" CHECK ("notification_discord_links"."state" in ('active','unreachable')),
	CONSTRAINT "notification_discord_links_reason_check" CHECK ("notification_discord_links"."unreachable_reason" in ('dm_closed', 'server_join_failed', 'account_missing')),
	CONSTRAINT "notification_discord_links_unreachable_check" CHECK (("notification_discord_links"."state" = 'unreachable') = ("notification_discord_links"."unreachable_reason" is not null)),
	CONSTRAINT "notification_discord_links_categories_check" CHECK ("notification_discord_links"."categories" <@ array['orders', 'messages', 'deliveries', 'disputes_refunds']::text[]),
	CONSTRAINT "notification_discord_links_dm_channel_check" CHECK ("notification_discord_links"."dm_channel_id" ~ '^[0-9]{17,20}$')
);
--> statement-breakpoint
ALTER TABLE "notification_discord_deliveries" ADD CONSTRAINT "notification_discord_deliveries_notification_id_notifications_id_fk" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE cascade ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "notification_discord_deliveries" ADD CONSTRAINT "notification_discord_deliveries_user_id_identity_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity_users"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "notification_discord_link_attempts" ADD CONSTRAINT "notification_discord_link_attempts_user_id_identity_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity_users"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "notification_discord_links" ADD CONSTRAINT "notification_discord_links_user_id_identity_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity_users"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_discord_deliveries_notification_uidx" ON "notification_discord_deliveries" USING btree ("notification_id");--> statement-breakpoint
CREATE INDEX "notification_discord_deliveries_available_idx" ON "notification_discord_deliveries" USING btree ("available_at") WHERE "notification_discord_deliveries"."state" in ('pending','sending');--> statement-breakpoint
CREATE INDEX "notification_discord_deliveries_user_sent_idx" ON "notification_discord_deliveries" USING btree ("user_id","sent_at") WHERE "notification_discord_deliveries"."sent_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_discord_link_attempts_state_uidx" ON "notification_discord_link_attempts" USING btree ("state_hash");--> statement-breakpoint
CREATE INDEX "notification_discord_link_attempts_expiry_idx" ON "notification_discord_link_attempts" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_discord_links_discord_user_uidx" ON "notification_discord_links" USING btree ("discord_user_id");
