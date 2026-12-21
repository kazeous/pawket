-- Preserve the historical cutover and allow only the registered AstralythID replacement.
CREATE OR REPLACE FUNCTION pawket_enforce_oidc_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM identity_oidc_cutover WHERE id = 1)
     AND EXISTS (SELECT 1 FROM identity_sessions s WHERE s.id = NEW.id AND s.revoked_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM identity_oidc_sessions o JOIN identity_accounts a ON a.id = o.account_id
         JOIN identity_oidc_cutover c ON c.id = 1
         JOIN identity_oidc_transactions t ON t.id = o.transaction_id
         LEFT JOIN LATERAL (SELECT to_issuer, applied_at FROM identity_oidc_issuer_changes
           WHERE NOT finalizes_cutover ORDER BY id DESC LIMIT 1) active ON true
         WHERE o.session_id = s.id AND o.user_id = s.user_id AND a.user_id = s.user_id
           AND (
             (a.provider_id = 'authentik' AND o.client_id = c.client_id
               AND a.issuer = COALESCE(active.to_issuer, c.issuer)
               AND (active.applied_at IS NULL OR (t.issuer = active.to_issuer AND t.client_id = o.client_id
                 AND t.provider_revision = o.provider_revision AND t.created_at >= active.applied_at)))
             OR (a.provider_id = 'astralythid' AND a.issuer = 'https://account.astralyth.org'
               AND o.client_id = 'pawket' AND o.provider_revision = '3'
               AND t.issuer = a.issuer AND t.client_id = o.client_id AND t.provider_revision = o.provider_revision
               AND t.status = 'consumed' AND t.created_at >= c.activated_at)
           ))) THEN
    RAISE EXCEPTION 'AUTH_MOVED' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
