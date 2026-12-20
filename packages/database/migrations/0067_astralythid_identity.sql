ALTER TABLE "identity_accounts" DROP CONSTRAINT "identity_accounts_provider_issuer_check";--> statement-breakpoint
ALTER TABLE "identity_oidc_sessions" DROP CONSTRAINT "identity_oidc_sessions_primary_method_check";--> statement-breakpoint
ALTER TABLE "identity_accounts" ADD CONSTRAINT "identity_accounts_provider_issuer_check" CHECK (("identity_accounts"."provider_id" = 'credential' and "identity_accounts"."issuer" = 'local:credential')
        or ("identity_accounts"."provider_id" = 'google' and "identity_accounts"."issuer" = 'https://accounts.google.com')
        or ("identity_accounts"."provider_id" = 'discord' and "identity_accounts"."issuer" = 'https://discord.com')
        or ("identity_accounts"."provider_id" = 'authentik' and "identity_accounts"."issuer" like 'https://%' and "identity_accounts"."password_hash" is null and "identity_accounts"."password_hash_version" is null)
        or ("identity_accounts"."provider_id" = 'astralythid' and "identity_accounts"."issuer" = 'https://account.astralyth.org' and "identity_accounts"."password_hash" is null and "identity_accounts"."password_hash_version" is null));--> statement-breakpoint
ALTER TABLE "identity_oidc_sessions" ADD CONSTRAINT "identity_oidc_sessions_primary_method_check" CHECK ("identity_oidc_sessions"."primary_method" in ('password', 'source', 'social', 'passkey'));