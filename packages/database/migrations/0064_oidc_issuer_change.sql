CREATE TABLE "identity_oidc_issuer_changes" (
	"id" serial PRIMARY KEY NOT NULL,
	"operation_reference" text NOT NULL,
	"from_issuer" text NOT NULL,
	"to_issuer" text NOT NULL,
	"application_revision" text NOT NULL,
	"operator_reference" text NOT NULL,
	"evidence_reference" text NOT NULL,
	"applied_at" timestamp with time zone NOT NULL,
	"finalizes_cutover" boolean DEFAULT false NOT NULL,
	CONSTRAINT "identity_oidc_issuer_changes_shape_check" CHECK ("identity_oidc_issuer_changes"."finalizes_cutover" = ("identity_oidc_issuer_changes"."from_issuer" = "identity_oidc_issuer_changes"."to_issuer"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "identity_oidc_issuer_changes_operation_uidx" ON "identity_oidc_issuer_changes" USING btree ("operation_reference");
--> statement-breakpoint
CREATE TRIGGER identity_oidc_issuer_changes_immutable BEFORE UPDATE OR DELETE ON identity_oidc_issuer_changes
FOR EACH ROW EXECUTE FUNCTION pawket_preserve_oidc_cutover();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pawket_enforce_oidc_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM identity_oidc_cutover WHERE id = 1)
     AND EXISTS (SELECT 1 FROM identity_sessions s WHERE s.id = NEW.id AND s.revoked_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM identity_oidc_sessions o JOIN identity_accounts a ON a.id = o.account_id
         JOIN identity_oidc_cutover c ON c.id = 1 AND c.client_id = o.client_id
         JOIN identity_oidc_transactions t ON t.id = o.transaction_id
         LEFT JOIN LATERAL (SELECT to_issuer, applied_at FROM identity_oidc_issuer_changes
           WHERE NOT finalizes_cutover ORDER BY id DESC LIMIT 1) active ON true
         WHERE o.session_id = s.id AND o.user_id = s.user_id AND a.user_id = s.user_id AND a.provider_id = 'authentik'
           AND a.issuer = COALESCE(active.to_issuer, c.issuer)
           AND (active.applied_at IS NULL OR (t.issuer = active.to_issuer AND t.client_id = o.client_id
             AND t.provider_revision = o.provider_revision AND t.created_at >= active.applied_at)))) THEN
    RAISE EXCEPTION 'AUTH_MOVED' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
