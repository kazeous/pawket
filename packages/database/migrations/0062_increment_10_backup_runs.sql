CREATE TABLE "ops_backup_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"outcome" text NOT NULL,
	"backup_label" text,
	"marker_id" uuid,
	"failure_code" text,
	"revision" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ops_backup_runs_kind_check" CHECK ("ops_backup_runs"."kind" in ('base_full','base_diff','restore_marker','restore_check')),
	CONSTRAINT "ops_backup_runs_outcome_check" CHECK ("ops_backup_runs"."outcome" in ('succeeded','failed')),
	CONSTRAINT "ops_backup_runs_time_check" CHECK ("ops_backup_runs"."finished_at" >= "ops_backup_runs"."started_at"),
	CONSTRAINT "ops_backup_runs_label_check" CHECK ("ops_backup_runs"."backup_label" is null or "ops_backup_runs"."backup_label" ~ '^[0-9]{8}-[0-9]{6}F(_[0-9]{8}-[0-9]{6}[DI])?$'),
	CONSTRAINT "ops_backup_runs_failure_code_check" CHECK ("ops_backup_runs"."failure_code" is null or "ops_backup_runs"."failure_code" in ('not_configured','backup_failed','archive_timeout','restore_failed','recovery_failed','marker_missing','migrations_mismatch','owner_missing','verify_failed')),
	CONSTRAINT "ops_backup_runs_failure_pair_check" CHECK (("ops_backup_runs"."failure_code" is not null) = ("ops_backup_runs"."outcome" = 'failed')),
	CONSTRAINT "ops_backup_runs_revision_check" CHECK ("ops_backup_runs"."revision" ~ '^[0-9a-f]{40}$' or "ops_backup_runs"."revision" = 'local'),
	CONSTRAINT "ops_backup_runs_restore_marker_check" CHECK (not ("ops_backup_runs"."kind" = 'restore_check' and "ops_backup_runs"."outcome" = 'succeeded') or "ops_backup_runs"."marker_id" is not null),
	CONSTRAINT "ops_backup_runs_marker_kind_check" CHECK ("ops_backup_runs"."marker_id" is null or "ops_backup_runs"."kind" = 'restore_check')
);
--> statement-breakpoint
CREATE INDEX "ops_backup_runs_kind_finished_idx" ON "ops_backup_runs" USING btree ("kind","finished_at" DESC NULLS LAST);
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pawket_backup_reporter') THEN CREATE ROLE pawket_backup_reporter LOGIN; END IF; END $$;
--> statement-breakpoint
GRANT INSERT ON TABLE "ops_backup_runs" TO pawket_backup_reporter;
--> statement-breakpoint
GRANT USAGE ON SCHEMA drizzle TO pawket_backup_reporter;
--> statement-breakpoint
GRANT SELECT ON TABLE drizzle.__drizzle_migrations TO pawket_backup_reporter;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pg_switch_wal() TO pawket_backup_reporter;
