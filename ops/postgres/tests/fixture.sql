-- Round-trip fixture (ops/postgres/tests/round-trip.sh): the single active owner grant the restore
-- check requires, and a table for the point-in-time restore phases. Synthetic values only.
insert into identity_users
  (id, name, email, canonical_email, email_verified, email_verified_at, email_verification_provenance,
   two_factor_enabled, access_status, authorization_version)
values
  ('round-trip-owner', 'Round Trip Owner', 'owner@round-trip.example.test', 'owner@round-trip.example.test',
   false, null, null, false, 'active', 1);

insert into identity_role_grants (user_id, role, state, grant_source, version)
values ('round-trip-owner', 'owner', 'active', 'bootstrap_cli', 1);

create table ci_round_trip (phase text not null);
