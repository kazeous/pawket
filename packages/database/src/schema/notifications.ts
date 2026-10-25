import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { EncryptionEnvelope } from "@pawket/security";

// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- Drizzle Kit requires extensionless schema imports.
// @ts-ignore Drizzle Kit resolves this TypeScript schema without the emitted suffix.
import { identityEmailHandoffs, identityUsers } from "./identity-core";

export const NOTIFICATION_KINDS = [
  "order_requested", "order_quoted", "order_payment_due", "order_transfer_claimed", "order_in_progress",
  "order_delivered", "order_completed", "order_closed", "order_messages", "draft_sent", "draft_responded",
  "proposal_received", "proposal_ended", "dispute_opened", "dispute_statement", "dispute_closed",
  "ruling_recorded", "ruling_corrected", "late_claim_filed", "late_claim_ended", "refund_account_needed",
  "refund_owed", "refund_send_due", "refund_sent", "refund_not_received", "refund_resend_required",
  "refund_settled", "refund_overdue", "content_hidden", "content_restored", "penalty_applied", "penalty_ended",
  "appeal_received", "appeal_decided", "report_received", "report_closed", "owner_case_opened", "tip_status",
  "tip_transfer_claimed", "account_application", "account_creator_status", "account_deposit_refund",
  "reminder_due", "deadline_missed",
] as const;
export const NOTIFICATION_CATEGORIES = ["orders", "messages", "deliveries", "disputes_refunds", "moderation", "owner_queue", "tips", "account"] as const;
export const OPTIONAL_EMAIL_CATEGORIES = ["orders", "messages", "deliveries", "disputes_refunds", "moderation", "owner_queue"] as const;
export const NOTIFICATION_CHANNELS = ["email"] as const;
export const DISCORD_CATEGORIES = ["orders", "messages", "deliveries", "disputes_refunds"] as const;
export const DISCORD_UNREACHABLE_REASONS = ["dm_closed", "server_join_failed", "account_missing"] as const;
export const DISCORD_DELIVERY_STATES = ["pending", "sending", "sent", "skipped", "failed"] as const;
export const DISCORD_DELIVERY_FAILURES = ["unreachable", "rejected", "retry_limit", "not_linked", "category_off", "account_closed", "read_before_send", "stale"] as const;
export const NOTIFICATION_CLOCKS = ["request_response", "quote_acceptance", "payment", "delivery_due", "review_window", "proposal_response", "dispute_response", "late_claim_response", "refund_send", "refund_confirm", "appeal_window"] as const;
export const NOTIFICATION_SUBJECT_TYPES = ["commission_order", "commission_proposal", "commission_dispute", "commission_late_payment_claim",
  "commission_refund_obligation", "trust_case", "trust_content_hide", "trust_penalty", "trust_appeal", "trust_report",
  "tip", "creator_application", "creator_capability", "verification_deposit"] as const;

const time = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const reference = { onDelete: "restrict", onUpdate: "restrict" } as const;
const enumValues = (values: readonly string[]) => sql.join(values.map((value) => sql.raw(`'${value}'`)), sql`, `);

export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  recipientUserId: text("recipient_user_id").notNull().references(() => identityUsers.id, reference),
  kind: text("kind").notNull(),
  variant: text("variant"),
  category: text("category").notNull(),
  actionRequired: boolean("action_required").notNull(),
  subjectType: text("subject_type").notNull(),
  subjectId: text("subject_id").notNull(),
  linkPath: text("link_path").notNull(),
  collapseKey: text("collapse_key"),
  collapsedCount: integer("collapsed_count").notNull().default(1),
  lastSequence: integer("last_sequence"),
  sourceKey: text("source_key").notNull(),
  emailState: text("email_state").notNull(),
  emailDueAt: time("email_due_at"),
  emailQueuedAt: time("email_queued_at"),
  emailHandoffId: uuid("email_handoff_id").references(() => identityEmailHandoffs.id, reference),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
  readAt: time("read_at"),
}, (table) => [
  uniqueIndex("notifications_source_recipient_uidx").on(table.sourceKey, table.recipientUserId),
  uniqueIndex("notifications_unread_collapse_uidx").on(table.recipientUserId, table.collapseKey)
    .where(sql`${table.collapseKey} is not null and ${table.readAt} is null`),
  index("notifications_inbox_idx").on(table.recipientUserId, table.createdAt.desc(), table.id.desc()),
  index("notifications_unread_idx").on(table.recipientUserId).where(sql`${table.readAt} is null`),
  index("notifications_pending_email_idx").on(table.emailDueAt).where(sql`${table.emailState} = 'pending'`),
  index("notifications_retention_idx").on(table.createdAt),
  check("notifications_kind_check", sql`${table.kind} in (${enumValues(NOTIFICATION_KINDS)})`),
  check("notifications_variant_check", sql`${table.variant} ~ '^[a-z_]{1,40}$'`),
  check("notifications_category_check", sql`${table.category} in (${enumValues(NOTIFICATION_CATEGORIES)})`),
  check("notifications_subject_type_check", sql`${table.subjectType} in (${enumValues(NOTIFICATION_SUBJECT_TYPES)})`),
  check("notifications_link_path_check", sql`${table.linkPath} ~ '^/[A-Za-z0-9/_-]{1,200}$' and ${table.linkPath} !~ '//'`),
  check("notifications_collapse_key_check", sql`${table.collapseKey} ~ '^messages:[0-9a-f-]{36}$'`),
  check("notifications_collapsed_count_check", sql`${table.collapsedCount} >= 1`),
  check("notifications_last_sequence_check", sql`(${table.lastSequence} is not null) = (${table.collapseKey} is not null)`),
  check("notifications_email_state_check", sql`${table.emailState} in ('none','pending','queued','suppressed','attention_required')`),
  check("notifications_email_due_check", sql`(${table.emailDueAt} is not null) = (${table.emailState} = 'pending')`),
  check("notifications_email_handoff_check", sql`(${table.emailHandoffId} is not null) = (${table.emailState} in ('queued','attention_required'))`),
  check("notifications_read_at_check", sql`${table.readAt} >= ${table.createdAt}`),
]);

export const notificationPreferences = pgTable("notification_preferences", {
  userId: text("user_id").notNull().references(() => identityUsers.id, reference),
  category: text("category").notNull(),
  channel: text("channel").notNull(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.category, table.channel] }),
  check("notification_preferences_category_check", sql`${table.category} in (${enumValues(OPTIONAL_EMAIL_CATEGORIES)})`),
  check("notification_preferences_channel_check", sql`${table.channel} in (${enumValues(NOTIFICATION_CHANNELS)})`),
]);

export const notificationReminders = pgTable("notification_reminders", {
  id: uuid("id").primaryKey().defaultRandom(),
  subjectType: text("subject_type").notNull(),
  subjectId: text("subject_id").notNull(),
  clock: text("clock").notNull(),
  stage: text("stage").notNull(),
  effectiveDeadline: time("effective_deadline").notNull(),
  createdAt: time("created_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("notification_reminders_deadline_uidx").on(table.subjectType, table.subjectId, table.clock, table.stage, table.effectiveDeadline),
  check("notification_reminders_clock_check", sql`${table.clock} in (${enumValues(NOTIFICATION_CLOCKS)})`),
  check("notification_reminders_stage_check", sql`${table.stage} in ('due_24h','missed')`),
]);

export const notificationDiscordLinks = pgTable("notification_discord_links", {
  userId: text("user_id").primaryKey().references(() => identityUsers.id, reference),
  discordUserId: text("discord_user_id").notNull(),
  displayName: text("display_name").notNull(),
  state: text("state").notNull(),
  unreachableReason: text("unreachable_reason"),
  categories: text("categories").array().notNull().default(sql`'{}'::text[]`),
  dmChannelId: text("dm_channel_id"),
  lastTestAt: time("last_test_at"),
  linkedAt: time("linked_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("notification_discord_links_discord_user_uidx").on(table.discordUserId),
  check("notification_discord_links_discord_user_check", sql`${table.discordUserId} ~ '^[0-9]{17,20}$'`),
  check("notification_discord_links_display_name_check", sql`char_length(${table.displayName}) between 1 and 100`),
  check("notification_discord_links_state_check", sql`${table.state} in ('active','unreachable')`),
  check("notification_discord_links_reason_check", sql`${table.unreachableReason} in (${enumValues(DISCORD_UNREACHABLE_REASONS)})`),
  check("notification_discord_links_unreachable_check", sql`(${table.state} = 'unreachable') = (${table.unreachableReason} is not null)`),
  check("notification_discord_links_categories_check", sql`${table.categories} <@ array[${enumValues(DISCORD_CATEGORIES)}]::text[]`),
  check("notification_discord_links_dm_channel_check", sql`${table.dmChannelId} ~ '^[0-9]{17,20}$'`),
]);

export const notificationDiscordLinkAttempts = pgTable("notification_discord_link_attempts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").notNull().references(() => identityUsers.id, reference),
  sessionId: text("session_id").notNull(),
  stateHash: text("state_hash").notNull(),
  browserBindingHash: text("browser_binding_hash").notNull(),
  verifierEnvelope: jsonb("verifier_envelope").$type<EncryptionEnvelope<"notification_discord_link_attempt", "verifier">>().notNull(),
  createdAt: time("created_at").notNull().defaultNow(),
  expiresAt: time("expires_at").notNull(),
  claimedAt: time("claimed_at"),
}, (table) => [
  uniqueIndex("notification_discord_link_attempts_state_uidx").on(table.stateHash),
  index("notification_discord_link_attempts_expiry_idx").on(table.expiresAt),
  check("notification_discord_link_attempts_session_check", sql`char_length(${table.sessionId}) between 1 and 200`),
  check("notification_discord_link_attempts_expiry_check", sql`${table.expiresAt} > ${table.createdAt}`),
]);

export const notificationDiscordDeliveries = pgTable("notification_discord_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  notificationId: uuid("notification_id").notNull().references(() => notifications.id, { onDelete: "cascade", onUpdate: "restrict" }),
  userId: text("user_id").notNull().references(() => identityUsers.id, reference),
  state: text("state").notNull(),
  attempts: integer("attempts").notNull().default(0),
  availableAt: time("available_at").notNull(),
  leaseExpiresAt: time("lease_expires_at"),
  sentAt: time("sent_at"),
  failureCode: text("failure_code"),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("notification_discord_deliveries_notification_uidx").on(table.notificationId),
  index("notification_discord_deliveries_available_idx").on(table.availableAt).where(sql`${table.state} in ('pending','sending')`),
  index("notification_discord_deliveries_user_sent_idx").on(table.userId, table.sentAt).where(sql`${table.sentAt} is not null`),
  check("notification_discord_deliveries_state_check", sql`${table.state} in (${enumValues(DISCORD_DELIVERY_STATES)})`),
  check("notification_discord_deliveries_attempts_check", sql`${table.attempts} between 0 and 10`),
  check("notification_discord_deliveries_failure_check", sql`${table.failureCode} in (${enumValues(DISCORD_DELIVERY_FAILURES)})`),
  check("notification_discord_deliveries_lease_check", sql`(${table.state} = 'sending') = (${table.leaseExpiresAt} is not null)`),
  check("notification_discord_deliveries_sent_check", sql`(${table.state} = 'sent') = (${table.sentAt} is not null)`),
  check("notification_discord_deliveries_failed_check", sql`(${table.state} in ('skipped','failed')) = (${table.failureCode} is not null)`),
]);
