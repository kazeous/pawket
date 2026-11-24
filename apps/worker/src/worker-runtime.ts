import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { types as nodeTypes } from "node:util";
import type { createResolutionMaintenance } from "@pawket/resolutions";
import type { createEnforcementMaintenance } from "@pawket/trust";

import { DelayedError, Worker, type Job, type Processor } from "bullmq";
import { isTipPaymentsEnabled, type TipPaymentsMode } from "@pawket/config/increment-four";
import type { CommissionOrderMaintenanceService } from "@pawket/orders";
import { NOTIFICATION_DISCORD_POLICY, NOTIFICATION_POLICY, NOTIFICATION_SOURCE_EVENTS, type DiscordSendFailure, type DiscordSendResult, type NotificationsDiscordMode, type NotificationMaintenanceFailure, type NotificationMaintenanceResult, type NotificationsMode,
  type NotificationSourceEvent } from "@pawket/notifications";
import { expireOidcTransientData } from "@pawket/identity/oidc-cleanup";

import {
  acknowledgeOutboxEvent,
  createDatabase,
  readBackupHealth,
  readOperationalBacklogMetrics,
  runRetentionSweep,
  type PawketDatabase,
} from "@pawket/database";
import {
  deliverSecurityEmailHandoff,
} from "@pawket/identity/security-email-handoff";
import type {
  SecurityEmailPurpose,
  SecurityEmailSender,
} from "@pawket/identity/security-email";
import type { EncryptionKeyring } from "@pawket/security";
import {
  recordRefundOperation,
  recordNotificationOperation,
  recordPublicMediaOperation,
  recordWorkerJobMetrics,
  recordSecurityEmailMetrics,
  recordRetentionMetrics,
  recordTipOperation,
  recordCommissionOperation,
  recordResolutionOperation,
  setResolutionPausedMetric,
  setCommissionRefundOverdueMetric,
  setCommissionOperationalMetrics,
  setCommissionCleanupConfiguredMetric,
  setCommissionFulfillmentConfiguredMetric,
  setCommissionFulfillmentPausedMetric,
  recordCommissionFileOperation,
  setCommissionFileBacklogMetrics,
  setCommissionFileScannerMetric,
  recordSePayOperation,
  setSePayBacklogMetrics,
  setSePayRecoveryEnabledMetric,
  setTipPaymentsEnabledMetric,
  setBackupHealthMetrics,
  setBackupHealthReadMetric,
  setOutboxMetrics,
  setPublicContentReportBacklogMetric,
  setRefundLiabilityMetrics,
  setSecurityEmailBacklogMetrics,
  setPublicMediaProcessingBacklogMetric,
  setPublicMediaCleanupOldestEligibleMetric,
  setWorkerLastSuccessMetric,
  setWorkerScanHealthMetric,
  withRequestContext,
} from "@pawket/observability";
import { processCommissionFileScan, runCommissionFileMaintenance, type ClamdClient, type CommissionFileEvidenceHoldPort, type CommissionFileOrderAccessPort, type CommissionFilePurgeCursor, type CommissionFileRetentionCursor, type CommissionFileStoragePort } from "@pawket/commission-files";
import { expireTipPaymentIntents, scanVerificationDepositRefundWindows, TIP_NOTIFICATION_EVENTS, SEPAY_EVENT_RECEIVED, resolveSePayWorkerSource, readSePayBacklog, type TipExpiryPort } from "@pawket/payments";
import {
  processPublicMediaAsset,
  PublicMediaWorkerRetryableError,
  runPublicMediaCleanup,
  type ObjectStoragePort,
  type PublicMediaCleanupRule,
  type PublicMediaRetentionAcceptancePort,
  type PublicMediaRetentionHoldPort,
} from "@pawket/public-media";
import {
  COMMISSION_FILE_QUEUE,
  COMMISSION_FILE_SCAN_JOB,
  MEDIA_PROCESS_JOB,
  MEDIA_QUEUE,
  OUTBOX_JOB,
  SYSTEM_QUEUE,
  commissionFileScanJobId,
  connectQueueProducer,
  connectQueueWorker,
  createCommissionFileQueue,
  createMediaQueue,
  createQueueConnection,
  createSystemQueue,
  createWorkerConnection,
  dispatchOutboxBatch,
  enqueueCommissionFileScan,
  enqueueMediaAsset,
  parseCommissionFileJob,
  parseCommissionFileUploadedPayload,
  parsePublicMediaCompletedPayload,
  writePublicMediaWorkerHealth,
  type CommissionFileQueuePublisher,
  type CommissionFileScanJob,
  type MediaAssetJob,
  type MediaQueuePublisher,
  type SystemOutboxJob,
} from "@pawket/queue";

import type { WorkerHealthState } from "./worker-health.js";
import { DOMAIN_EMAIL_EVENTS, materializeDomainEmailHandoff } from "./domain-email.js";
import { materializeTipNotification } from "./tip-notification.js";
import { RESOLUTION_OUTBOX_EVENTS, validateResolutionOutboxEvent } from "./resolution-events.js";
import { COMMISSION_OUTBOX_EVENTS, validateCommissionOutboxEvent } from "./commission-events.js";
import { REFUND_OUTBOX_EVENTS, validateRefundOutboxEvent } from "./refund-events.js";
import { commissionUuid } from "@pawket/orders";

const POLL_INTERVAL_MS = 1_000;
const SHUTDOWN_TIMEOUT_MS = 25_000;
const REFUND_SCAN_INTERVAL_MS = 60_000;
const TRUST_ENFORCEMENT_SCAN_INTERVAL_MS = 60_000;
const BACKUP_HEALTH_REFRESH_INTERVAL_MS = 60_000;
const SAFE_PAYMENTS_EVENTS = new Set([
  "payments.verification_deposit_challenge_issued.v1",
  "payments.verification_deposit_received.v1",
  "payments.receiving_account_control_verified.v1",
  "payments.verification_deposit_refund_due_soon.v1",
  "payments.verification_deposit_refund_due_today.v1",
  "payments.verification_deposit_refund_overdue.v1",
  "payments.verification_deposit_refund_sent.v1",
  "payments.verification_deposit_refund_attention_required.v1",
]);
const SAFE_DOMAIN_EVENTS = new Set([
  "trust.appeal_submitted.v1",
  "trust.appeal_decided.v1",
  "trust.penalty_applied.v1",
  "trust.penalty_ended.v1",
  "identity.credential_email_retired.v1",
  "creator.tip_settings_updated.v1",
  "tip.transfer_claimed.v1",
  "tip.notification_available.v1",
  "identity.user_registered.v1",
  "identity.email_verified.v1",
  "identity.password_changed.v1",
  "identity.primary_email_changed.v1",
  "identity.user_access_changed.v1",
  "identity.account_access_changed.v1",
  "creator.application.submitted.v1",
  "creator.application.withdrawn.v1",
  "creator.application_changes_requested.v1",
  "creator.application_approved.v1",
  "creator.application_rejected.v1",
  "creator.application_reopened.v1",
  "creator.capability_suspended.v1",
  "creator.capability_reinstated.v1",
  "creator.capability_removed.v1",
  "creator.capability_restored.v1",
  "creator.page_initialized.v1",
  "creator.handle_claimed.v1",
  "creator.handle_renamed.v1",
  "creator.page_draft_saved.v1",
  "creator.showcase_upserted.v1",
  "creator.showcase_removed.v1",
  "creator.showcase_reordered.v1",
  "creator.page_published.v1",
  "creator.page_unpublished.v1",
  "media.public_asset_ready.v1",
  "media.public_asset_failed.v1",
  "trust.public_content_reported.v1",
  "trust.public_report_triaged.v1",
  "trust.report_received.v1",
  "trust.content_hidden.v1",
  "trust.content_restored.v1",
  "trust.report_case_closed.v1",
  "commission.file_scanned.v1",
]);

type RuntimeLogger = {
  info(data: Record<string, unknown>, message?: string): void;
  error(data: Record<string, unknown>, message?: string): void;
};

type SignalSource = {
  on(event: "SIGTERM", listener: () => void): unknown;
  off(event: "SIGTERM", listener: () => void): unknown;
};

type DatabaseResource = ReturnType<typeof createDatabase>;
type ConnectionResource = ReturnType<typeof createQueueConnection>;
type QueueResource = ReturnType<typeof createSystemQueue>;
type WorkerResource = Pick<Worker<SystemOutboxJob>, "close" | "disconnect">;
type MediaQueueResource = ReturnType<typeof createMediaQueue>;
type MediaWorkerResource = Pick<Worker<MediaAssetJob>, "close" | "disconnect">;
type CommissionFileQueueResource = ReturnType<typeof createCommissionFileQueue>;
type CommissionFileWorkerResource = Pick<Worker<CommissionFileScanJob>, "close" | "disconnect">;
export type CommissionFilesWorkerConfiguration = Readonly<{
  storage: CommissionFileStoragePort; scanner: ClamdClient; scannerProbe: Pick<ClamdClient, "version">; concurrency: number; batchSize: number; scanIntervalMs: number;
  retentionMode: "report_only" | "enforce"; orders: Pick<CommissionFileOrderAccessPort, "retentionFacts">; holds: CommissionFileEvidenceHoldPort;
}>;

export type SePayWorkerService = {
  processInbox(inboxId: string): Promise<"confirmed" | "review_required" | "deferred" | "unchanged">;
  recoverDue(limit: number): Promise<number>;
};
export type ResolutionWorkerConfiguration = Readonly<{ mode: "disabled" | "enabled"; createService(db: DatabaseResource["db"]): Pick<ReturnType<typeof createResolutionMaintenance>, "observeResolutionMode" | "scan" | "readRefundOverdueCount"> }>;
export type TrustEnforcementWorkerConfiguration = Readonly<{ mode: "disabled" | "enabled";
  createService(db: DatabaseResource["db"], onPenaltyFailure: (penaltyId: string) => void): Pick<ReturnType<typeof createEnforcementMaintenance>, "runOnce"> }>;
export type NotificationWorkerMaterializer = { materialize(event: NotificationSourceEvent): Promise<{ created: number; emailed: number }> };
export type NotificationWorkerMaintenance = { runOnce(): Promise<NotificationMaintenanceResult> };
export type DiscordWorkerConfiguration = Readonly<{ mode: NotificationsDiscordMode;
  createSender(db: DatabaseResource["db"], onFailure: (failure: DiscordSendFailure) => void): { runOnce(): Promise<DiscordSendResult> } }>;
export type NotificationWorkerConfiguration = Readonly<{ mode: NotificationsMode; createMaterializer(db: DatabaseResource["db"]): NotificationWorkerMaterializer;
  createMaintenance(db: DatabaseResource["db"], onFailure: (failure: NotificationMaintenanceFailure) => void): NotificationWorkerMaintenance }>;
export type CommissionWorkerConfiguration = {
  resolution?: ResolutionWorkerConfiguration;
  paymentsMode?: TipPaymentsMode;
  fulfillmentMode: "disabled" | "enabled";
  batchSize: number;
  scanIntervalMs: number;
  createService(db: DatabaseResource["db"]): CommissionOrderMaintenanceService;
};
export type SePayWorkerConfiguration = {
  environment: "test" | "live";
  mode: TipPaymentsMode;
  commissionMode?: TipPaymentsMode;
  providerContractReady: boolean;
  batchSize: number;
  scanIntervalMs: number;
  createService(db: DatabaseResource["db"], workerId: string): SePayWorkerService;
};

export type WorkerRuntimeDependencies = {
  createDatabase(databaseUrl: string): DatabaseResource;
  createProducerConnection(valkeyUrl: string): ConnectionResource;
  createWorkerConnection(valkeyUrl: string): ConnectionResource;
  createQueue(connection: ConnectionResource): QueueResource;
  createMediaQueue(connection: ConnectionResource): MediaQueueResource;
  createWorker(
    processor: Processor<SystemOutboxJob>,
    connection: ConnectionResource,
    concurrency: number,
  ): WorkerResource;
  createMediaWorker(
    processor: Processor<MediaAssetJob>,
    connection: ConnectionResource,
    concurrency: number,
  ): MediaWorkerResource;
  createCommissionFileQueue(connection: ConnectionResource): CommissionFileQueueResource;
  createCommissionFileWorker(processor: Processor<CommissionFileScanJob>, connection: ConnectionResource, concurrency: number): CommissionFileWorkerResource;
  processCommissionFile: typeof processCommissionFileScan;
  runCommissionFileMaintenance: typeof runCommissionFileMaintenance;
  dispatch: typeof dispatchOutboxBatch;
  acknowledge: typeof acknowledgeOutboxEvent;
  processMediaAsset: typeof processPublicMediaAsset;
  scanRefundWindows: typeof scanVerificationDepositRefundWindows;
  expireTipIntents: typeof expireTipPaymentIntents;
  readSePayBacklog: typeof readSePayBacklog;
  readBacklogMetrics: typeof readOperationalBacklogMetrics;
  readBackupHealth: typeof readBackupHealth;
  runRetention: typeof runRetentionSweep;
  runMediaCleanup: typeof runPublicMediaCleanup;
  expireOidcTransientData: typeof expireOidcTransientData;
  writePublicMediaWorkerHealth: typeof writePublicMediaWorkerHealth;
  hostname(): string;
  randomUUID(): string;
};

export type StartWorkerOptions = {
  oidcCleanup?: boolean;
  databaseUrl: string;
  valkeyUrl: string;
  revision?: string;
  tipPayments?: { mode: TipPaymentsMode; batchSize: number; scanIntervalMs: number; tips: TipExpiryPort };
  sepay?: SePayWorkerConfiguration;
  commissions?: CommissionWorkerConfiguration;
  trustEnforcement?: TrustEnforcementWorkerConfiguration;
  notifications?: NotificationWorkerConfiguration;
  discord?: DiscordWorkerConfiguration;
  concurrency: number;
  batchSize: number;
  leaseMs: number;
  logger?: RuntimeLogger;
  signalSource?: SignalSource;
  shutdownTimeoutMs?: number;
  producerOperationTimeoutMs?: number;
  securityEmail?: {
    keyring: EncryptionKeyring;
    sender: SecurityEmailSender;
  };
  publicMedia?: {
    storage: ObjectStoragePort;
    concurrency: number;
    cleanup?: {
      holds?: PublicMediaRetentionHoldPort;
      mode: "report_only" | "enforce";
      retentionMode: "report_only" | "enforce";
      globalPause: boolean;
      acceptanceReference?: string;
      acceptance?: PublicMediaRetentionAcceptancePort;
      batchSize: number;
      scanIntervalMs: number;
    };
  };
  publicMediaCleanup?: {
    storage?: ObjectStoragePort;
    holds?: PublicMediaRetentionHoldPort;
    mode: "report_only" | "enforce";
    retentionMode: "report_only" | "enforce";
    globalPause: boolean;
    acceptanceReference?: string;
    acceptance?: PublicMediaRetentionAcceptancePort;
    batchSize: number;
    scanIntervalMs: number;
  };
  healthState?: WorkerHealthState;
  commissionFiles?: CommissionFilesWorkerConfiguration;
  retention?: {
    mode: "report_only" | "enforce";
    policyVersion: string;
    enforcementPaused: boolean;
    batchSize: number;
    scanIntervalMs: number;
    minimizeCreatorIdentities?: (db: PawketDatabase, at: Date) => Promise<number>;
  };
  dependencies?: Partial<WorkerRuntimeDependencies>;
};

export type WorkerHandle = {
  stop(): Promise<void>;
  whenStopped: Promise<void>;
};

const defaultLogger: RuntimeLogger = {
  info(data, message) {
    console.info(JSON.stringify({ ...data, message }));
  },
  error(data, message) {
    console.error(JSON.stringify({ ...data, message }));
  },
};

const defaultDependencies: WorkerRuntimeDependencies = {
  createDatabase,
  createProducerConnection: createQueueConnection,
  createWorkerConnection,
  createQueue: createSystemQueue,
  createMediaQueue,
  createWorker(processor, connection, concurrency) {
    return new Worker<SystemOutboxJob>(SYSTEM_QUEUE, processor, {
      concurrency,
      connection,
    });
  },
  createMediaWorker(processor, connection, concurrency) {
    return new Worker<MediaAssetJob>(MEDIA_QUEUE, processor, {
      concurrency,
      connection,
    });
  },
  createCommissionFileQueue,
  createCommissionFileWorker(processor, connection, concurrency) {
    return new Worker<CommissionFileScanJob>(COMMISSION_FILE_QUEUE, processor, { concurrency, connection });
  },
  processCommissionFile: processCommissionFileScan,
  runCommissionFileMaintenance,
  dispatch: dispatchOutboxBatch,
  acknowledge: acknowledgeOutboxEvent,
  processMediaAsset: processPublicMediaAsset,
  scanRefundWindows: scanVerificationDepositRefundWindows,
  expireTipIntents: expireTipPaymentIntents,
  readSePayBacklog,
  readBacklogMetrics: readOperationalBacklogMetrics,
  readBackupHealth,
  runRetention: runRetentionSweep,
  expireOidcTransientData,
  runMediaCleanup: runPublicMediaCleanup,
  writePublicMediaWorkerHealth,
  hostname,
  randomUUID,
};

export function createWorkerJobProcessor(input: {
  logger: RuntimeLogger;
  database: DatabaseResource["db"];
  acknowledge: typeof acknowledgeOutboxEvent;
  mediaQueue?: MediaQueuePublisher;
  commissionFileQueue?: CommissionFileQueuePublisher;
  sepay?: { environment: "test" | "live"; mode: TipPaymentsMode; commissionMode?: TipPaymentsMode; service: SePayWorkerService; resolveSource?: typeof resolveSePayWorkerSource };
  securityEmail?: {
    keyring: EncryptionKeyring;
    sender: SecurityEmailSender;
    deliver?: typeof deliverSecurityEmailHandoff;
    materialize?: typeof materializeDomainEmailHandoff;
  };
  /** Wired only when NOTIFICATIONS_MODE=enabled; absent, every event is processed exactly as before Increment 9. */
  notifications?: NotificationWorkerMaterializer;
}): Processor<SystemOutboxJob> {
  return async (job: Job<SystemOutboxJob>) => {
    if (!job.id) {
      throw new Error("BullMQ job ID is required");
    }

    return withRequestContext(
      {
        requestId: job.id,
        outboxEventId: job.data.outboxEventId,
        jobId: job.id,
      },
      async () => {
        const startedAt = performance.now();
        let outcome: "completed" | "failed" = "completed";
        const metricJobName = job.name === OUTBOX_JOB ? OUTBOX_JOB : "unsupported";

        try {
          if (job.name !== OUTBOX_JOB) {
            throw new Error("Unsupported system job name");
          }
          if (job.id !== job.data.outboxEventId) {
            throw new Error("Outbox job ID does not match outbox event ID");
          }
          if (job.data.eventType === SEPAY_EVENT_RECEIVED) {
            if (!input.sepay) throw new Error("SePay reconciliation unavailable");
            const inboxId = await (input.sepay.resolveSource ?? resolveSePayWorkerSource)(input.database, job.data, input.sepay.environment);
            // Ingress is independent from automatic settlement. The durable inbox
            // remains recoverable after this delivery is acknowledged while paused.
            if (input.sepay.mode === "sepay_optional" || input.sepay.commissionMode === "sepay_optional") await input.sepay.service.processInbox(inboxId);
          } else if (job.data.eventType === "identity.security_email.requested.v1") {
            const handoffId = job.data.payload.handoffId;
            const purpose = job.data.payload.purpose;
            if (
              typeof handoffId !== "string" ||
              handoffId !== job.data.aggregateId ||
              typeof purpose !== "string" ||
              ![
                "email_verification",
                "password_reset",
                "email_change",
                "security_notice",
                "application_outcome",
                "creator_status",
                "refund_status",
                "tip_status",
                "enforcement_notice",
                "notification",
              ].includes(purpose)
            ) {
              throw new Error("Invalid security email job");
            }
            if (!input.securityEmail) {
              throw new Error("Security email delivery unavailable");
            }
            let delivery:
              | "delivered"
              | "already_delivered"
              | "attention_required"
              | "already_attention_required";
            try {
              delivery = await (input.securityEmail.deliver ?? deliverSecurityEmailHandoff)(input.database, {
                handoffId,
                workerId: job.id,
                keyring: input.securityEmail.keyring,
                sender: input.securityEmail.sender,
                now: new Date(),
              });
            } catch (error) {
              recordSecurityEmailMetrics({
                purpose: purpose as SecurityEmailPurpose,
                outcome: "retryable_failure",
              });
              throw error;
            }
            if (delivery === "delivered") {
              recordSecurityEmailMetrics({
                purpose: purpose as SecurityEmailPurpose,
                outcome: "sent",
              });
            } else if (delivery === "attention_required") {
              recordSecurityEmailMetrics({
                purpose: purpose as SecurityEmailPurpose,
                outcome: "attention_required",
              });
            }
          } else if (RESOLUTION_OUTBOX_EVENTS.has(job.data.eventType)) {
            try { await validateResolutionOutboxEvent(input.database, job.data); recordResolutionOperation({ operation: "event", outcome: "validated" }); }
            catch { recordResolutionOperation({ operation: "event", outcome: "failed" }); throw new Error("Resolution event validation failed"); }
          } else if (COMMISSION_OUTBOX_EVENTS.has(job.data.eventType)) {
            try { await validateCommissionOutboxEvent(input.database, job.data); recordCommissionOperation({ operation: "event", outcome: "validated" }); }
            catch { recordCommissionOperation({ operation: "event", outcome: "failed" }); throw new Error("Commission event validation failed"); }
          } else if (REFUND_OUTBOX_EVENTS.has(job.data.eventType)) {
            try { await validateRefundOutboxEvent(input.database, job.data); recordCommissionOperation({ operation: "event", outcome: "validated" }); }
            catch { recordCommissionOperation({ operation: "event", outcome: "failed" }); throw new Error("Refund event validation failed"); }
          } else if ((TIP_NOTIFICATION_EVENTS as readonly string[]).includes(job.data.eventType)) {
            try {
              if (!input.securityEmail) throw new Error("Security email delivery unavailable");
              const outcome = await materializeTipNotification({ db: input.database, event: job.data, keyring: input.securityEmail.keyring, now: new Date() });
              recordTipOperation({ operation: "notification", outcome });
              if (outcome !== "already_materialized") recordSecurityEmailMetrics({ purpose: "tip_status", outcome: outcome === "attention_required" ? "attention_required" : "queued" });
            } catch { recordTipOperation({ operation: "notification", outcome: "failed" }); throw new Error("Tip notification handoff failed"); }
          } else if (DOMAIN_EMAIL_EVENTS.has(job.data.eventType)) {
            if (!input.securityEmail) {
              throw new Error("Security email delivery unavailable");
            }
            const materialized = await (input.securityEmail.materialize ?? materializeDomainEmailHandoff)({
              db: input.database,
              event: job.data,
              keyring: input.securityEmail.keyring,
              now: new Date(),
            });
            if (materialized !== "already_materialized") {
              const purpose = job.data.eventType.startsWith("creator.application")
                ? "application_outcome"
                : job.data.eventType.startsWith("creator.capability")
                  ? "creator_status"
                  : "refund_status";
              recordSecurityEmailMetrics({
                purpose,
                outcome: materialized === "created" ? "queued" : "attention_required",
              });
            }
          } else if (job.data.eventType === "commission.file_uploaded.v1") {
            if (!input.commissionFileQueue) throw new Error("Commission file scanning unavailable");
            const payload = parseCommissionFileUploadedPayload(job.data.payload);
            if (job.data.aggregateType !== "commission_file" || payload.fileId !== job.data.aggregateId) throw new Error("Invalid commission file upload payload");
            await enqueueCommissionFileScan(input.commissionFileQueue, payload.fileId, 0);
          } else if (job.data.eventType === "media.public_upload_completed.v1") {
            if (!input.mediaQueue) throw new Error("Public media processing unavailable");
            const payload = parsePublicMediaCompletedPayload(job.data.payload);
            if (payload.assetId !== job.data.aggregateId) {
              throw new Error("Invalid public media completion payload");
            }
            await enqueueMediaAsset(input.mediaQueue, payload.assetId);
          } else if (
            job.data.eventType !== "system.foundation.ping.v1" &&
            !SAFE_PAYMENTS_EVENTS.has(job.data.eventType) &&
            !SAFE_DOMAIN_EVENTS.has(job.data.eventType)
          ) {
            throw new Error("Unsupported outbox event type");
          }
          // Notices follow the event's own branch and precede acknowledgement, so a failure retries the whole event
          // (each branch above is idempotent) and the item rows are idempotent on (source_key, recipient).
          if (input.notifications && NOTIFICATION_SOURCE_EVENTS.has(job.data.eventType)) {
            let materialized: { created: number; emailed: number };
            try { materialized = await input.notifications.materialize(job.data); }
            catch { recordNotificationOperation({ operation: "materialize", outcome: "failed" }); throw new Error("Notification materialization failed"); }
            if (materialized.created > 0) recordNotificationOperation({ operation: "materialize", outcome: "created", count: materialized.created });
            else recordNotificationOperation({ operation: "materialize", outcome: "skipped" });
          }
          const acknowledged = await input.acknowledge(input.database, {
            eventId: job.data.outboxEventId,
          });
          if (!acknowledged) {
            throw new Error("Outbox event acknowledgement failed");
          }
        } catch (error) {
          outcome = "failed";
          input.logger.error(
            {
              category: "worker_job_failed",
              outboxEventId: job.data.outboxEventId,
              jobId: job.id,
            },
            "Worker job failed",
          );
          if (
            error instanceof Error &&
            (error.message === "Unsupported system job name" ||
              error.message === "Outbox job ID does not match outbox event ID" ||
              error.message === "Unsupported outbox event type" ||
              error.message === "Invalid security email job" ||
              error.message === "Security email delivery unavailable" ||
              error.message === "Notification materialization failed" ||
              error.message === "Outbox event acknowledgement failed")
          ) {
            throw error;
          }
          throw new Error("Worker job processing failed");
        } finally {
          recordWorkerJobMetrics({
            name: metricJobName,
            outcome,
            durationSeconds: (performance.now() - startedAt) / 1_000,
          });
        }
      },
    );
  };
}

function exactMediaJobData(value: unknown): { assetId: string } | null {
  if (!value || typeof value !== "object" || nodeTypes.isProxy(value)) return null;
  try {
    if (Object.getPrototypeOf(value) !== Object.prototype) return null;
    const ownKeys = Reflect.ownKeys(value);
    if (ownKeys.length !== 1 || ownKeys[0] !== "assetId") return null;
    const descriptor = Object.getOwnPropertyDescriptor(value, "assetId");
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) return null;
    const assetId = descriptor.value;
    return typeof assetId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(assetId)
      ? { assetId }
      : null;
  } catch {
    return null;
  }
}

export function createMediaJobProcessor(input: {
  logger: RuntimeLogger;
  database: DatabaseResource["db"];
  storage: ObjectStoragePort;
  workerId: string;
  processAsset?: typeof processPublicMediaAsset;
}): Processor<MediaAssetJob> {
  return async (job: Job<MediaAssetJob>) => {
    const data = exactMediaJobData(job.data);
    if (
      !job.id ||
      job.name !== MEDIA_PROCESS_JOB ||
      !data ||
      job.id !== data.assetId
    ) throw new Error("Invalid public media worker job");
    return withRequestContext(
      { requestId: job.id, jobId: job.id },
      async () => {
        let metricOutcome: "succeeded" | "rejected" | "retryable_failure" | "attention_required" =
          "retryable_failure";
        try {
          const result = await (input.processAsset ?? processPublicMediaAsset)(
            input.database,
            input.storage,
            data.assetId,
            { workerId: input.workerId },
          );
          metricOutcome = result.state === "ready"
            ? "succeeded"
            : result.state === "failed"
              ? "attention_required"
              : "rejected";
        } catch (error) {
          if (
            error instanceof PublicMediaWorkerRetryableError &&
            error.code === "processing_lease_active"
          ) {
            const retryAt = error.retryAt;
            const retryAtMs = retryAt instanceof Date ? retryAt.getTime() : Number.NaN;
            if (!Number.isFinite(retryAtMs) || !job.token) {
              input.logger.error(
                { category: "public_media_worker_delay_failed", jobId: job.id },
                "Public media worker delay failed",
              );
              throw new Error("Public media worker delay failed");
            }
            try {
              await job.moveToDelayed(retryAtMs, job.token);
            } catch {
              input.logger.error(
                { category: "public_media_worker_delay_failed", jobId: job.id },
                "Public media worker delay failed",
              );
              throw new Error("Public media worker delay failed");
            }
            throw new DelayedError();
          }
          input.logger.error(
            { category: "public_media_worker_failed", jobId: job.id },
            "Public media worker job failed",
          );
          throw new Error("Public media worker processing failed");
        } finally {
          recordPublicMediaOperation({
            operation: "process",
            outcome: metricOutcome,
          });
        }
      },
    );
  };
}

export function createCommissionFileJobProcessor(input: {
  logger: RuntimeLogger; database: DatabaseResource["db"]; storage: CommissionFileStoragePort; scanner: ClamdClient; process?: typeof processCommissionFileScan;
}): Processor<CommissionFileScanJob> {
  return async (job: Job<CommissionFileScanJob>) => {
    let data: CommissionFileScanJob;
    try { data = parseCommissionFileJob(job.data); } catch { throw new Error("Invalid commission file worker job"); }
    if (!job.id || job.name !== COMMISSION_FILE_SCAN_JOB || job.id !== commissionFileScanJobId(data.fileId, data.attempt)) throw new Error("Invalid commission file worker job");
    return withRequestContext({ requestId: job.id, jobId: job.id }, async () => {
      try {
        const result = await (input.process ?? processCommissionFileScan)({ db: input.database, storage: input.storage, scanner: input.scanner, fileId: data.fileId });
        recordCommissionFileOperation({ operation: "scan", outcome: result.outcome });
      } catch {
        recordCommissionFileOperation({ operation: "scan", outcome: "failed" });
        input.logger.error({ category: "commission_file_scan_failed", jobId: job.id }, "Commission file scan failed");
        throw new Error("Commission file scan failed");
      }
    });
  };
}

export async function startWorker(options: StartWorkerOptions): Promise<WorkerHandle> {
  if (options.tipPayments && (!["disabled", "manual_only", "sepay_optional"].includes(options.tipPayments.mode) || !Number.isInteger(options.tipPayments.batchSize) || options.tipPayments.batchSize < 1 || options.tipPayments.batchSize > 500 ||
    !Number.isSafeInteger(options.tipPayments.scanIntervalMs) || options.tipPayments.scanIntervalMs < 5_000 || options.tipPayments.scanIntervalMs > 300_000 || typeof options.tipPayments.tips?.expireTip !== "function")) throw new Error("Invalid tip expiry configuration");
  if (options.sepay && (!["test", "live"].includes(options.sepay.environment) || !["disabled", "manual_only", "sepay_optional"].includes(options.sepay.mode) ||
    (options.sepay.commissionMode !== undefined && !["disabled", "manual_only", "sepay_optional"].includes(options.sepay.commissionMode)) ||
    typeof options.sepay.providerContractReady !== "boolean" || !Number.isInteger(options.sepay.batchSize) || options.sepay.batchSize < 1 || options.sepay.batchSize > 100 ||
    !Number.isInteger(options.sepay.scanIntervalMs) || options.sepay.scanIntervalMs < 5_000 || options.sepay.scanIntervalMs > 300_000 || typeof options.sepay.createService !== "function" ||
    (options.tipPayments && options.tipPayments.mode !== options.sepay.mode) ||
    (options.commissions?.paymentsMode !== undefined && options.commissions.paymentsMode !== (options.sepay.commissionMode ?? "disabled")))) throw new Error("Invalid SePay worker configuration");
  if (options.commissions && (!Number.isInteger(options.commissions.batchSize) || options.commissions.batchSize < 1 || options.commissions.batchSize > 500 ||
    !["disabled", "enabled"].includes(options.commissions.fulfillmentMode) ||
    (options.commissions.paymentsMode !== undefined && !["disabled", "manual_only", "sepay_optional"].includes(options.commissions.paymentsMode)) ||
    !Number.isInteger(options.commissions.scanIntervalMs) || options.commissions.scanIntervalMs < 5_000 || options.commissions.scanIntervalMs > 300_000 ||
    typeof options.commissions.createService !== "function")) throw new Error("Invalid commission worker configuration");
  if (options.commissionFiles && (!Number.isInteger(options.commissionFiles.concurrency) || options.commissionFiles.concurrency < 1 || options.commissionFiles.concurrency > 2 ||
    !Number.isInteger(options.commissionFiles.batchSize) || options.commissionFiles.batchSize < 1 || options.commissionFiles.batchSize > 500 ||
    !Number.isInteger(options.commissionFiles.scanIntervalMs) || options.commissionFiles.scanIntervalMs < 10_000 || options.commissionFiles.scanIntervalMs > 600_000)) throw new Error("Invalid commission file worker configuration");
  if (options.commissions?.resolution && (!["disabled", "enabled"].includes(options.commissions.resolution.mode) ||
    typeof options.commissions.resolution.createService !== "function")) throw new Error("Invalid resolution worker configuration");
  if (options.notifications && (!["disabled", "enabled"].includes(options.notifications.mode) ||
    typeof options.notifications.createMaterializer !== "function" || typeof options.notifications.createMaintenance !== "function")) throw new Error("Invalid notification worker configuration");
  if (options.discord && (!["disabled", "enabled"].includes(options.discord.mode) || typeof options.discord.createSender !== "function")) throw new Error("Invalid Discord worker configuration");
  const dependencies = { ...defaultDependencies, ...options.dependencies };
  const logger = options.logger ?? defaultLogger;
  const signalSource = options.signalSource ?? process;
  const mediaCleanup = options.publicMediaCleanup ?? (options.publicMedia?.cleanup
    ? { ...options.publicMedia.cleanup, storage: options.publicMedia.storage }
    : undefined);
  let workerId: string;
  try {
    workerId = `${dependencies.hostname()}:${dependencies.randomUUID()}`;
  } catch {
    throw new Error("Worker startup failed");
  }
  let database: DatabaseResource | undefined;
  let producerConnection: ConnectionResource | undefined;
  let workerConnection: ConnectionResource | undefined;
  let queue: QueueResource | undefined;
  let worker: WorkerResource | undefined;
  let mediaQueue: MediaQueueResource | undefined;
  let mediaWorker: MediaWorkerResource | undefined;
  let commissionFileQueue: CommissionFileQueueResource | undefined;
  let commissionFileWorker: CommissionFileWorkerResource | undefined;
  let sepayService: SePayWorkerService | undefined;
  let commissionService: CommissionOrderMaintenanceService | undefined;
  let resolutionService: ReturnType<ResolutionWorkerConfiguration["createService"]> | undefined;
  let trustEnforcementService: ReturnType<TrustEnforcementWorkerConfiguration["createService"]> | undefined;
  let trustEnforcementFailedCount = 0;
  let notificationMaintenance: NotificationWorkerMaintenance | undefined;
  let discordSender: ReturnType<DiscordWorkerConfiguration["createSender"]> | undefined;

  const startupCleanup = async (): Promise<void> => {
    const attemptCleanup = async (
      resource: string,
      operation: () => Promise<unknown> | unknown,
    ): Promise<void> => {
      try {
        await operation();
      } catch {
        try {
          logger.error(
            { category: "worker_startup_cleanup_failed", resource },
            "Worker startup cleanup failed",
          );
        } catch {
          // Cleanup and the fixed startup error must survive logger failures.
        }
      }
    };

    if (mediaWorker) {
      await attemptCleanup("media-worker", () => mediaWorker?.disconnect());
    }
    if (commissionFileWorker) {
      await attemptCleanup("commission-file-worker", () => commissionFileWorker?.disconnect());
    }
    if (worker) {
      await attemptCleanup("worker", () => worker?.disconnect());
    }
    if (mediaQueue) {
      await attemptCleanup("media-queue", () => mediaQueue?.disconnect());
    }
    if (commissionFileQueue) {
      await attemptCleanup("commission-file-queue", () => commissionFileQueue?.disconnect());
    }
    if (queue) {
      await attemptCleanup("queue", () => queue?.disconnect());
    }
    if (workerConnection) {
      await attemptCleanup("worker-valkey", () => workerConnection?.disconnect());
    }
    if (producerConnection) {
      await attemptCleanup("producer-valkey", () => producerConnection?.disconnect());
    }
    if (database) {
      await attemptCleanup("postgres", () => database?.close());
    }
  };

  try {
    database = dependencies.createDatabase(options.databaseUrl);
    sepayService = options.sepay?.createService(database.db, workerId);
    commissionService = options.commissions?.createService(database.db);
    resolutionService = options.commissions?.resolution?.createService(database.db);
    trustEnforcementService = options.trustEnforcement?.createService(database.db, (penaltyId) => {
      trustEnforcementFailedCount += 1;
      logger.error({ category: "trust_enforcement_penalty_failed", penaltyId }, "Trust penalty expiry failed");
    });
    // Disabled notifications build nothing: no digest, reminder or retention scan runs (global constraint).
    // Isolated item failures are logged by row id only (never content); they keep the scan from counting as healthy.
    if (options.notifications?.mode === "enabled") notificationMaintenance = options.notifications.createMaintenance(database.db, (failure) => {
      if (failure.step === "digest") logger.error({ category: "notification_digest_failed", notificationId: failure.notificationId }, "Notification digest failed");
      else logger.error({ category: "notification_reminder_failed", clock: failure.clock, subjectId: failure.subjectId }, "Notification reminder failed");
    });
    if (options.discord?.mode === "enabled") discordSender = options.discord.createSender(database.db, (failure) => {
      if ("deliveryId" in failure) logger.error({ category: "discord_delivery_failed", deliveryId: failure.deliveryId }, "Discord delivery failed");
      else logger.error({ category: "discord_unauthorized" }, "Discord bot authorization failed");
    });
    producerConnection = dependencies.createProducerConnection(options.valkeyUrl);
    await connectQueueProducer(producerConnection, options.producerOperationTimeoutMs);
    workerConnection = dependencies.createWorkerConnection(options.valkeyUrl);
    await connectQueueWorker(workerConnection, options.producerOperationTimeoutMs);
    queue = dependencies.createQueue(producerConnection);
    if (options.publicMedia) {
      mediaQueue = dependencies.createMediaQueue(producerConnection);
    }
    if (options.commissionFiles) commissionFileQueue = dependencies.createCommissionFileQueue(producerConnection);
    worker = dependencies.createWorker(
      createWorkerJobProcessor({
        logger,
        database: database.db,
        acknowledge: dependencies.acknowledge,
        mediaQueue,
        commissionFileQueue,
        securityEmail: options.securityEmail,
        ...(options.notifications?.mode === "enabled" ? { notifications: options.notifications.createMaterializer(database.db) } : {}),
        ...(options.sepay && sepayService ? { sepay: { environment: options.sepay.environment, mode: options.sepay.mode, commissionMode: options.sepay.commissionMode, service: sepayService } } : {}),
      }),
      workerConnection,
      options.concurrency,
    );
    if (options.publicMedia) {
      mediaWorker = dependencies.createMediaWorker(
        createMediaJobProcessor({
          logger,
          database: database.db,
          storage: options.publicMedia.storage,
          workerId,
          processAsset: dependencies.processMediaAsset,
        }),
        workerConnection,
        options.publicMedia.concurrency,
      );
    }
    if (options.commissionFiles) {
      commissionFileWorker = dependencies.createCommissionFileWorker(createCommissionFileJobProcessor({ logger, database: database.db, storage: options.commissionFiles.storage,
        scanner: options.commissionFiles.scanner, process: dependencies.processCommissionFile }), workerConnection, options.commissionFiles.concurrency);
    }
    if (options.healthState) {
      options.healthState.initializedAt = Date.now();
      options.healthState.stopping = false;
      options.healthState.publicMediaCleanupConfigured = mediaCleanup !== undefined;
      options.healthState.publicMediaCleanupMaximumAgeMs = mediaCleanup
        ? mediaCleanup.scanIntervalMs + 300_000
        : null;
      options.healthState.lastPublicMediaCleanupScanSucceededAt = null;
      options.healthState.oldestPublicMediaCleanupCandidateAt = null;
      options.healthState.commissionFilesConfigured = options.commissionFiles !== undefined;
      options.healthState.commissionFilesMaximumAgeMs = options.commissionFiles ? options.commissionFiles.scanIntervalMs * 3 + 120_000 : null;
      options.healthState.lastCommissionFilesMaintenanceSucceededAt = null;
      options.healthState.commissionFileScanner = options.commissionFiles ? "down" : "not_configured";
    }
  } catch {
    await startupCleanup();
    throw new Error("Worker startup failed");
  }

  let running = true;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let currentDispatch: Promise<void> | undefined;
  let currentSePayScan: Promise<void> | undefined;
  let currentCommissionScan: Promise<void> | undefined;
  let lastCommissionScanAt = 0;
  let commissionScanCursor: string | null = null;
  let currentCommissionFulfillmentScan: Promise<void> | undefined;
  let lastCommissionFulfillmentScanAt = 0;
  let currentCommissionResolutionScan: Promise<void> | undefined;
  let lastCommissionResolutionScanAt = 0;
  let currentTrustEnforcementScan: Promise<void> | undefined;
  let lastTrustEnforcementScanAt = 0;
  let lastBackupHealthRefreshAt = 0;
  let currentBackupHealthRefresh: Promise<void> | undefined;
  let currentNotificationMaintenance: Promise<void> | undefined;
  let lastNotificationMaintenanceAt = 0;
  let currentDiscordDelivery: Promise<void> | undefined;
  let lastDiscordDeliveryAt = 0;
  let commissionCompletionCursor: { reviewEndsAt: Date; id: string } | null = null;
  let currentCommissionFilesScan: Promise<void> | undefined;
  let currentScannerProbe: Promise<void> | undefined;
  let lastCommissionFilesScanAt = 0;
  let lastScannerProbeAt = 0;
  let commissionFilesRetentionCursor: CommissionFileRetentionCursor | null = null;
  let commissionFilesPurgeCursor: CommissionFilePurgeCursor | null = null;
  const scannerProbeAbort = new AbortController();
  let lastRefundScanAt = 0;
  let lastRetentionScanAt = 0;
  let lastOidcCleanupAt = 0;
  let lastTipExpiryScanAt = 0;
  let lastSePayScanAt = 0;
  let lastMediaCleanupScanAt = 0;
  let lastMediaCleanupScanSucceededAt: number | null = null;
  let lastPublicMediaWorkerHealthPublishedAt = 0;
  let stopPromise: Promise<void> | undefined;
  let resolveStopped!: () => void;
  const whenStopped = new Promise<void>((resolve) => {
    resolveStopped = resolve;
  });

  setWorkerScanHealthMetric({ scan: "outbox", healthy: false });
  if (options.oidcCleanup) {
    setWorkerScanHealthMetric({ scan: "oidc_cleanup", healthy: false });
    if (options.healthState) options.healthState.oidcCleanupConfigured = true;
  }
  // Open tip intents must keep expiring after tips are switched off, so the scan follows configuration, not the mode.
  const tipExpiryEnabled = options.tipPayments !== undefined;
  const tipPaymentsEnabled = options.tipPayments !== undefined && isTipPaymentsEnabled(options.tipPayments.mode);
  const sepayRecoveryEnabled = options.sepay?.mode === "sepay_optional" || options.sepay?.commissionMode === "sepay_optional";
  setCommissionCleanupConfiguredMetric(options.commissions !== undefined);
  setCommissionFulfillmentConfiguredMetric(options.commissions !== undefined);
  setSePayRecoveryEnabledMetric(sepayRecoveryEnabled);
  setTipPaymentsEnabledMetric(tipPaymentsEnabled);
  if (options.healthState) {
    options.healthState.commissionCleanupConfigured = options.commissions !== undefined;
    options.healthState.commissionCleanupMaximumAgeMs = options.commissions ? options.commissions.scanIntervalMs * 3 : null;
    options.healthState.lastCommissionCleanupSucceededAt = null;
    options.healthState.commissionFulfillmentConfigured = options.commissions !== undefined;
    options.healthState.commissionFulfillmentMaximumAgeMs = options.commissions ? options.commissions.scanIntervalMs * 3 : null;
    options.healthState.lastCommissionFulfillmentSucceededAt = null;
    options.healthState.commissionResolutionConfigured = options.commissions?.resolution !== undefined;
    options.healthState.commissionResolutionMaximumAgeMs = options.commissions?.resolution ? options.commissions.scanIntervalMs * 3 : null;
    options.healthState.lastCommissionResolutionSucceededAt = null;
    options.healthState.notificationScanConfigured = options.notifications?.mode === "enabled";
    options.healthState.notificationScanMaximumAgeMs = options.notifications?.mode === "enabled" ? 180_000 : null;
    options.healthState.lastNotificationScanSucceededAt = null;
    options.healthState.discordDeliveryConfigured = options.discord?.mode === "enabled";
    options.healthState.lastDiscordDeliverySucceededAt = null;
    options.healthState.discordDeliveryUnauthorized = false;
    options.healthState.trustEnforcementConfigured = Boolean(options.databaseUrl);
    options.healthState.trustEnforcementMaximumAgeMs = options.databaseUrl ? 180_000 : null;
    options.healthState.lastTrustEnforcementSucceededAt = null;
    options.healthState.tipExpiryConfigured = tipExpiryEnabled;
    options.healthState.tipExpiryMaximumAgeMs = tipExpiryEnabled ? options.tipPayments!.scanIntervalMs * 3 : null;
    options.healthState.sepayRecoveryConfigured = sepayRecoveryEnabled;
    options.healthState.sepayRecoveryMaximumAgeMs = sepayRecoveryEnabled ? options.sepay!.scanIntervalMs * 3 + 120_000 : null;
    const paymentPurposeEnabled = tipPaymentsEnabled || isTipPaymentsEnabled(options.commissions?.paymentsMode ?? options.sepay?.commissionMode ?? "disabled");
    options.healthState.sepayStatus = !paymentPurposeEnabled ? "disabled" : !options.sepay ? "not_configured" : !options.sepay.providerContractReady ? "contract_pending" : "configured";
    options.healthState.lastSePayRecoverySucceededAt = null;
  }
  if (sepayRecoveryEnabled) setWorkerScanHealthMetric({ scan: "sepay_recovery", healthy: false });
  if (tipExpiryEnabled) setWorkerScanHealthMetric({ scan: "tip_expiry", healthy: false });
  setWorkerScanHealthMetric({ scan: "refund", healthy: false });
  if (options.retention) {
    setWorkerScanHealthMetric({ scan: "retention", healthy: false });
  }
  if (mediaCleanup) {
    setWorkerScanHealthMetric({ scan: "public_media_cleanup", healthy: false });
  }
  if (options.commissionFiles) setWorkerScanHealthMetric({ scan: "commission_files", healthy: false });
  if (options.commissions) setWorkerScanHealthMetric({ scan: "commission_fulfillment", healthy: false });
  if (options.commissions?.resolution) setWorkerScanHealthMetric({ scan: "commission_resolution", healthy: false });
  if (options.databaseUrl) setWorkerScanHealthMetric({ scan: "trust_enforcement", healthy: false });
  if (options.notifications?.mode === "enabled") setWorkerScanHealthMetric({ scan: "notification", healthy: false });
  if (options.discord?.mode === "enabled") setWorkerScanHealthMetric({ scan: "discord_delivery", healthy: false });

  const cleanupRules: readonly PublicMediaCleanupRule[] = [
    "processed_source",
    "failed_quarantine",
    "ready_unreferenced",
    "superseded_derivative",
  ];

  const scanMediaCleanupIfDue = async (scanAt: number): Promise<void> => {
    const cleanup = mediaCleanup;
    if (!cleanup || scanAt - lastMediaCleanupScanAt < cleanup.scanIntervalMs) return;
    lastMediaCleanupScanAt = scanAt;
    setWorkerScanHealthMetric({ scan: "public_media_cleanup", healthy: false });
    try {
      const result = await dependencies.runMediaCleanup({
        db: database.db,
        now: new Date(scanAt),
        batchSize: cleanup.batchSize,
        mode: cleanup.mode,
        retentionMode: cleanup.retentionMode,
        globalPause: cleanup.globalPause,
        ...(cleanup.storage === undefined ? {} : { storage: cleanup.storage }),
        ...(cleanup.holds === undefined ? {} : { holds: cleanup.holds }),
        ...(cleanup.acceptanceReference === undefined
          ? {}
          : { acceptanceReference: cleanup.acceptanceReference }),
        ...(cleanup.acceptance === undefined ? {} : { acceptance: cleanup.acceptance }),
      });
      for (const rule of cleanupRules) {
        for (const disposition of ["candidate", "protected", "processed", "failed"] as const) {
          recordRetentionMetrics({
            dataset: rule,
            mode: cleanup.mode,
            disposition,
            count: result.counts[rule][disposition],
          });
        }
      }
      if (options.healthState) {
        options.healthState.oldestPublicMediaCleanupCandidateAt =
          result.oldestEligibleAt?.getTime() ?? null;
      }
      setPublicMediaCleanupOldestEligibleMetric({
        timestampSeconds: result.oldestEligibleAt === null
          ? null
          : result.oldestEligibleAt.getTime() / 1_000,
      });
      if (result.failedCount > 0) {
        logger.error(
          {
            category: "public_media_cleanup_scan_failed",
            workerId,
            mode: cleanup.mode,
            failedCount: result.failedCount,
          },
          "Public media cleanup scan failed",
        );
        return;
      }
      setWorkerLastSuccessMetric({
        scan: "public_media_cleanup",
        timestampSeconds: scanAt / 1_000,
      });
      setWorkerScanHealthMetric({ scan: "public_media_cleanup", healthy: true });
      if (options.healthState) {
        options.healthState.lastPublicMediaCleanupScanSucceededAt = scanAt;
      }
      lastMediaCleanupScanSucceededAt = scanAt;
      logger.info(
        {
          workerId,
          mode: cleanup.mode,
          paused: cleanup.globalPause,
          candidateCount: result.candidateCount,
          protectedCount: result.protectedCount,
          processedCount: result.processedCount,
          failedCount: result.failedCount,
        },
        "Public media cleanup scan completed",
      );
    } catch {
      setWorkerScanHealthMetric({ scan: "public_media_cleanup", healthy: false });
      logger.error(
        { category: "public_media_cleanup_scan_failed", workerId, mode: cleanup.mode },
        "Public media cleanup scan failed",
      );
    }
  };

  const publishPublicMediaWorkerHealthIfDue = async (publishAt: number): Promise<void> => {
    if (
      !mediaCleanup ||
      !options.revision ||
      lastMediaCleanupScanSucceededAt === null ||
      publishAt - lastPublicMediaWorkerHealthPublishedAt < 60_000
    ) {
      return;
    }
    try {
      await dependencies.writePublicMediaWorkerHealth(producerConnection, {
        revision: options.revision,
        scanSucceededAtMs: lastMediaCleanupScanSucceededAt,
      });
      lastPublicMediaWorkerHealthPublishedAt = publishAt;
    } catch {
      logger.error(
        { category: "public_media_worker_health_publish_failed" },
        "Public media worker health publish failed",
      );
    }
  };

  const scanRetentionIfDue = async (scanAt: number): Promise<void> => {
    if (
      !options.retention ||
      scanAt - lastRetentionScanAt < options.retention.scanIntervalMs
    ) {
      return;
    }
    lastRetentionScanAt = scanAt;
    setWorkerScanHealthMetric({ scan: "retention", healthy: false });
    try {
      const at = new Date(scanAt);
      const retention = await dependencies.runRetention({
        db: database.db,
        now: at,
        mode: options.retention.mode,
        policyVersion: options.retention.policyVersion,
        enforcementPaused: options.retention.enforcementPaused,
        batchSize: options.retention.batchSize,
      });
      if (options.retention.minimizeCreatorIdentities) {
        const count = await options.retention.minimizeCreatorIdentities(database.db, at);
        logger.info({ count }, "Creator identity retention scan completed");
      }
      for (const result of retention) {
        recordRetentionMetrics({
          dataset: result.dataset,
          mode: result.mode ?? options.retention.mode,
          disposition: result.outcome === "failed" ? "failed" : "candidate",
          count: result.outcome === "failed" ? 1 : result.candidateCount,
        });
        recordRetentionMetrics({
          dataset: result.dataset,
          mode: result.mode ?? options.retention.mode,
          disposition: "protected",
          count: result.protectedCount,
        });
        recordRetentionMetrics({
          dataset: result.dataset,
          mode: result.mode ?? options.retention.mode,
          disposition: "processed",
          count: result.processedCount,
        });
      }
      if (retention.some((result) => result.outcome === "failed")) {
        setWorkerScanHealthMetric({ scan: "retention", healthy: false });
        logger.error(
          { category: "retention_scan_failed", workerId, mode: options.retention.mode },
          "Retention scan failed",
        );
      } else {
        setWorkerLastSuccessMetric({
          scan: "retention",
          timestampSeconds: scanAt / 1_000,
        });
        setWorkerScanHealthMetric({ scan: "retention", healthy: true });
        logger.info(
          {
            workerId,
            mode: options.retention.mode,
            paused: options.retention.enforcementPaused,
            candidateCount: retention.reduce((sum, result) => sum + result.candidateCount, 0),
            protectedCount: retention.reduce((sum, result) => sum + result.protectedCount, 0),
            processedCount: retention.reduce((sum, result) => sum + result.processedCount, 0),
          },
          "Retention scan completed",
        );
      }
    } catch {
      setWorkerScanHealthMetric({ scan: "retention", healthy: false });
      logger.error(
        { category: "retention_scan_failed", workerId, mode: options.retention.mode },
        "Retention scan failed",
      );
    }
  };

  const scanTipExpiryIfDue = async (scanAt: number): Promise<void> => {
    const policy = options.tipPayments;
    if (!running || !policy || scanAt - lastTipExpiryScanAt < policy.scanIntervalMs) return;
    lastTipExpiryScanAt = scanAt; setWorkerScanHealthMetric({ scan: "tip_expiry", healthy: false });
    try {
      const result = await dependencies.expireTipIntents({ db: database.db, tips: policy.tips, paymentsMode: policy.mode, batchSize: policy.batchSize, now: new Date(scanAt), applicationRevision: options.revision ?? "unversioned" });
      if (!Number.isInteger(result.scanned) || result.scanned < 0 || result.scanned > policy.batchSize || result.expired !== result.scanned) throw new Error("Invalid tip expiry result");
      recordTipOperation({ operation: "expiry", outcome: "completed" }); recordTipOperation({ operation: "expiry", outcome: "expired", count: result.expired });
      setWorkerScanHealthMetric({ scan: "tip_expiry", healthy: true }); setWorkerLastSuccessMetric({ scan: "tip_expiry", timestampSeconds: scanAt / 1_000 });
      if (options.healthState) options.healthState.lastTipExpiryScanSucceededAt = scanAt;
      if (result.expired > 0) logger.info({ category: "tip_expiry_completed", scanned: result.scanned, expired: result.expired }, "Tip expiry scan completed");
    } catch {
      recordTipOperation({ operation: "expiry", outcome: "failed" }); setWorkerScanHealthMetric({ scan: "tip_expiry", healthy: false });
      logger.error({ category: "tip_expiry_failed" }, "Tip expiry scan failed");
    }
  };

  const scanCommissionsIfDue = async (scanAt: number): Promise<void> => {
    const config = options.commissions;
    if (!running || !config || !commissionService || scanAt - lastCommissionScanAt < config.scanIntervalMs) return;
    lastCommissionScanAt = scanAt;
    setWorkerScanHealthMetric({ scan: "commission_cleanup", healthy: false });
    try {
      const expiry = await commissionService.expireDue(config.batchSize);
      const recovery = await commissionService.recoverInvalidations({ limit: config.batchSize, afterId: commissionScanCursor });
      if (![expiry.scanned, expiry.expired, recovery.scanned, recovery.invalidated, recovery.deferred].every((n) => Number.isInteger(n) && n >= 0 && n <= config.batchSize) ||
        expiry.expired > expiry.scanned || recovery.invalidated + recovery.deferred > recovery.scanned ||
        (recovery.nextAfterId !== null && (!/^[0-9a-f-]{36}$/iu.test(recovery.nextAfterId) || recovery.scanned !== config.batchSize))) throw new Error("Invalid commission cleanup result");
      commissionScanCursor = recovery.nextAfterId;
      recordCommissionOperation({ operation: "cleanup", outcome: "expired", count: expiry.expired });
      recordCommissionOperation({ operation: "cleanup", outcome: "invalidated", count: recovery.invalidated });
      recordCommissionOperation({ operation: "cleanup", outcome: "deferred", count: recovery.deferred });
      setCommissionOperationalMetrics(await commissionService.readOperationalReport());
      recordCommissionOperation({ operation: "cleanup", outcome: "completed" });
      const succeededAt = Date.now();
      setWorkerScanHealthMetric({ scan: "commission_cleanup", healthy: true });
      setWorkerLastSuccessMetric({ scan: "commission_cleanup", timestampSeconds: succeededAt / 1_000 });
      if (options.healthState) options.healthState.lastCommissionCleanupSucceededAt = succeededAt;
    } catch {
      recordCommissionOperation({ operation: "cleanup", outcome: "failed" });
      logger.error({ category: "commission_cleanup_failed" }, "Commission cleanup failed");
    }
  };

  const scanCommissionFulfillmentIfDue = async (scanAt: number): Promise<void> => {
    const config = options.commissions;
    if (!running || !config || !commissionService || scanAt - lastCommissionFulfillmentScanAt < config.scanIntervalMs) return;
    lastCommissionFulfillmentScanAt = scanAt;
    setWorkerScanHealthMetric({ scan: "commission_fulfillment", healthy: false });
    try {
      const observation = await commissionService.observeFulfillmentMode(config.fulfillmentMode);
      if (!["opened", "closed", "none"].includes(observation.change) || typeof observation.paused !== "boolean" ||
        observation.paused !== (config.fulfillmentMode === "disabled")) throw new Error("Invalid commission fulfillment observation");
      setCommissionFulfillmentPausedMetric(observation.paused);
      if (config.fulfillmentMode === "enabled") {
        const result = await commissionService.completeDue({ limit: config.batchSize, after: commissionCompletionCursor });
        if (![result.scanned, result.completed, result.held, result.waiting].every((n) => Number.isInteger(n) && n >= 0 && n <= config.batchSize) ||
          result.completed + result.held + result.waiting > result.scanned ||
          (result.nextAfter !== null && (result.scanned !== config.batchSize || !commissionUuid(result.nextAfter.id) ||
            !(result.nextAfter.reviewEndsAt instanceof Date) || !Number.isFinite(result.nextAfter.reviewEndsAt.getTime())))) throw new Error("Invalid commission completion result");
        commissionCompletionCursor = result.nextAfter;
      }
      const succeededAt = Date.now();
      setWorkerScanHealthMetric({ scan: "commission_fulfillment", healthy: true });
      setWorkerLastSuccessMetric({ scan: "commission_fulfillment", timestampSeconds: succeededAt / 1_000 });
      if (options.healthState) options.healthState.lastCommissionFulfillmentSucceededAt = succeededAt;
    } catch {
      logger.error({ category: "commission_fulfillment_failed" }, "Commission fulfillment failed");
    }
  };

  const scanCommissionResolutionIfDue = async (scanAt: number): Promise<void> => {
    const config = options.commissions; const resolution = config?.resolution;
    if (!running || !config || !resolution || !resolutionService || scanAt - lastCommissionResolutionScanAt < config.scanIntervalMs) return;
    lastCommissionResolutionScanAt = scanAt;
    setWorkerScanHealthMetric({ scan: "commission_resolution", healthy: false });
    try {
      const observation = await resolutionService.observeResolutionMode(resolution.mode);
      if (!["opened", "closed", "none"].includes(observation.change) || typeof observation.paused !== "boolean" ||
        observation.paused !== (resolution.mode === "disabled")) throw new Error("Invalid resolution mode observation");
      setResolutionPausedMetric(observation.paused);
      if (resolution.mode === "enabled") {
        const result = await resolutionService.scan({ limit: config.batchSize });
        if (!result || ![result.expiredProposals, result.lapsedProposals, result.escalatedClaims, result.overdueCases, result.presumedReceived, result.purgedDestinations]
          .every((n) => Number.isSafeInteger(n) && n >= 0 && n <= config.batchSize) || result.expiredProposals + result.lapsedProposals > config.batchSize) throw new Error("Invalid resolution scan result");
        setCommissionRefundOverdueMetric(await resolutionService.readRefundOverdueCount());
      } else setCommissionRefundOverdueMetric(0);
      recordResolutionOperation({ operation: "scan", outcome: "completed" });
      const succeededAt = Date.now();
      setWorkerScanHealthMetric({ scan: "commission_resolution", healthy: true });
      setWorkerLastSuccessMetric({ scan: "commission_resolution", timestampSeconds: succeededAt / 1_000 });
      if (options.healthState) options.healthState.lastCommissionResolutionSucceededAt = succeededAt;
    } catch {
      recordResolutionOperation({ operation: "scan", outcome: "failed" });
      logger.error({ category: "commission_resolution_failed" }, "Commission resolution failed");
    }
  };

  const scanTrustEnforcementIfDue = async (scanAt: number): Promise<void> => {
    if (!running || !trustEnforcementService || scanAt - lastTrustEnforcementScanAt < TRUST_ENFORCEMENT_SCAN_INTERVAL_MS) return;
    lastTrustEnforcementScanAt = scanAt;
    trustEnforcementFailedCount = 0;
    setWorkerScanHealthMetric({ scan: "trust_enforcement", healthy: false });
    try {
      // runOnce observes the mode before maintenance. P6 keeps expiry and cleanup running while disabled.
      const result = await trustEnforcementService.runOnce();
      if (!result || ![result.expired, result.purgedSessions, result.purgedRequests].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 500)) throw new Error("Invalid trust enforcement scan result");
      logger.info({ category: "trust_enforcement_completed", ...result, failedCount: trustEnforcementFailedCount }, "Trust enforcement scan completed");
      if (trustEnforcementFailedCount > 0) return;
      const succeededAt = Date.now();
      setWorkerScanHealthMetric({ scan: "trust_enforcement", healthy: true });
      setWorkerLastSuccessMetric({ scan: "trust_enforcement", timestampSeconds: succeededAt / 1_000 });
      if (options.healthState) options.healthState.lastTrustEnforcementSucceededAt = succeededAt;
    } catch {
      logger.error({ category: "trust_enforcement_failed" }, "Trust enforcement scan failed");
    }
  };

  /** Backup and WAL archive health is observability only: it never touches healthState and a failure never reaches the poll loop. */
  const refreshBackupHealthIfDue = async (refreshAt: number): Promise<void> => {
    if (!running || refreshAt - lastBackupHealthRefreshAt < BACKUP_HEALTH_REFRESH_INTERVAL_MS) return;
    lastBackupHealthRefreshAt = refreshAt;
    try {
      const health = await dependencies.readBackupHealth(database.db);
      const seconds = (at: Date | null): number | null => (at ? at.getTime() / 1_000 : null);
      setBackupHealthMetrics({
        runs: {
          base_full: { lastSuccessSeconds: seconds(health.runs.base_full.lastSuccessAt), lastOutcome: health.runs.base_full.lastOutcome },
          base_diff: { lastSuccessSeconds: seconds(health.runs.base_diff.lastSuccessAt), lastOutcome: health.runs.base_diff.lastOutcome },
          restore_check: { lastSuccessSeconds: seconds(health.runs.restore_check.lastSuccessAt), lastOutcome: health.runs.restore_check.lastOutcome },
        },
        walArchive: {
          lastArchivedSeconds: seconds(health.walArchive.lastArchivedAt),
          lastFailedSeconds: seconds(health.walArchive.lastFailedAt),
          readySegments: health.walArchive.readySegments,
        },
      });
      setBackupHealthReadMetric(true);
    } catch {
      setBackupHealthReadMetric(false);
      logger.error({ category: "backup_health_read_failed" }, "Backup health read failed");
    }
  };

  /** Digests, reminders and retention. A run counts as healthy only when it completes with no isolated item failure;
   * a thrown failure is logged by category only and never reaches the outbox loop. */
  const runNotificationMaintenanceIfDue = async (scanAt: number): Promise<void> => {
    if (!running || !notificationMaintenance || scanAt - lastNotificationMaintenanceAt < NOTIFICATION_POLICY.scanIntervalMs) return;
    lastNotificationMaintenanceAt = scanAt;
    setWorkerScanHealthMetric({ scan: "notification", healthy: false });
    try {
      const result = await notificationMaintenance.runOnce();
      const counts = result ? [result.digestsQueued, result.digestsDeferred, result.digestsSuppressed, result.digestsFailed, result.remindersCreated,
        result.remindersFailed, result.deleted] : [];
      if (counts.length === 0 || !counts.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 100_000)) throw new Error("Invalid notification maintenance result");
      if (result.digestsFailed > 0 || result.remindersFailed > 0) return;
      const succeededAt = Date.now();
      setWorkerScanHealthMetric({ scan: "notification", healthy: true });
      setWorkerLastSuccessMetric({ scan: "notification", timestampSeconds: succeededAt / 1_000 });
      if (options.healthState) options.healthState.lastNotificationScanSucceededAt = succeededAt;
    } catch {
      logger.error({ category: "notification_maintenance_failed" }, "Notification maintenance failed");
    }
  };

  const runDiscordDeliveryIfDue = async (scanAt: number): Promise<void> => {
    if (!running || !discordSender || scanAt - lastDiscordDeliveryAt < NOTIFICATION_DISCORD_POLICY.sendIntervalMs) return;
    lastDiscordDeliveryAt = scanAt;
    setWorkerScanHealthMetric({ scan: "discord_delivery", healthy: false });
    try {
      const result = await discordSender.runOnce();
      const counts = result ? [result.sent, result.deferred, result.skipped, result.failed, result.retried] : [];
      if (counts.length === 0 || !counts.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 100_000)
        || ![null, "rate_limited", "unauthorized"].includes(result.pauseReason)
        || (result.pausedUntil !== null && (!(result.pausedUntil instanceof Date) || !Number.isFinite(result.pausedUntil.getTime())))
        || (result.pauseReason === null) !== (result.pausedUntil === null)) throw new Error("Invalid Discord delivery result");
      const unauthorized = result.pauseReason === "unauthorized";
      if (options.healthState) options.healthState.discordDeliveryUnauthorized = unauthorized;
      if (unauthorized) return;
      const succeededAt = Date.now();
      setWorkerScanHealthMetric({ scan: "discord_delivery", healthy: true });
      setWorkerLastSuccessMetric({ scan: "discord_delivery", timestampSeconds: succeededAt / 1_000 });
      if (options.healthState) options.healthState.lastDiscordDeliverySucceededAt = succeededAt;
    } catch { logger.error({ category: "discord_delivery_failed" }, "Discord delivery failed"); }
  };

  const scanCommissionFilesIfDue = async (scanAt: number): Promise<void> => {
    const config = options.commissionFiles; const queueResource = commissionFileQueue;
    if (!running || !config || !queueResource || scanAt - lastCommissionFilesScanAt < config.scanIntervalMs) return;
    lastCommissionFilesScanAt = scanAt;
    setWorkerScanHealthMetric({ scan: "commission_files", healthy: false });
    try {
      const report = await dependencies.runCommissionFileMaintenance({ db: database.db, storage: config.storage, orders: config.orders, holds: config.holds,
        retentionMode: config.retentionMode, batchSize: config.batchSize, retentionAfter: commissionFilesRetentionCursor, purgeAfter: commissionFilesPurgeCursor,
        enqueueScan: async (fileId, attempt) => { await enqueueCommissionFileScan(queueResource, fileId, attempt); } });
      for (const [outcome, count] of [["expired", report.expired], ["discarded", report.discarded], ["scan_failed", report.scanFailed], ["recovered", report.recovered],
        ["purged", report.purged], ["purge_failed", report.purgeFailures], ["retention_deleted", report.retentionDeleted]] as const) {
        if (count > 0) recordCommissionFileOperation({ operation: "maintenance", outcome, count: Math.min(count, 500) });
      }
      setCommissionFileBacklogMetrics({ scanning: report.scanning, oldestScanningSeconds: report.oldestScanningSeconds, retentionDue: report.retentionDue });
      recordCommissionFileOperation({ operation: "maintenance", outcome: "completed" });
      commissionFilesRetentionCursor = report.retentionNextAfter;
      commissionFilesPurgeCursor = report.purgeNextAfter;
      const succeededAt = Date.now();
      setWorkerScanHealthMetric({ scan: "commission_files", healthy: true });
      setWorkerLastSuccessMetric({ scan: "commission_files", timestampSeconds: succeededAt / 1_000 });
      if (options.healthState) options.healthState.lastCommissionFilesMaintenanceSucceededAt = succeededAt;
    } catch {
      recordCommissionFileOperation({ operation: "maintenance", outcome: "failed" });
      logger.error({ category: "commission_files_maintenance_failed" }, "Commission file maintenance failed");
    }
  };
  /** Informational only. A slow or missing scanner must never affect readiness or deploys. */
  const probeCommissionFileScannerIfDue = async (probeAt: number): Promise<void> => {
    const config = options.commissionFiles;
    if (!running || !config || probeAt - lastScannerProbeAt < 60_000) return;
    lastScannerProbeAt = probeAt;
    try {
      const version = await config.scannerProbe.version(scannerProbeAbort.signal);
      const ageSeconds = Math.max(0, Math.floor((Date.now() - version.signatureDate.getTime()) / 1_000));
      setCommissionFileScannerMetric({ up: true, signatureAgeSeconds: ageSeconds });
      if (options.healthState) options.healthState.commissionFileScanner = ageSeconds > 86_400 ? "stale" : "up";
    } catch {
      setCommissionFileScannerMetric({ up: false, signatureAgeSeconds: null });
      if (options.healthState) options.healthState.commissionFileScanner = "down";
    }
  };

  const scanSePayIfDue = async (scanAt: number): Promise<void> => {
    const config = options.sepay;
    if (!running || !config || !sepayService || (config.mode !== "sepay_optional" && config.commissionMode !== "sepay_optional") || scanAt - lastSePayScanAt < config.scanIntervalMs) return;
    lastSePayScanAt = scanAt;
    setWorkerScanHealthMetric({ scan: "sepay_recovery", healthy: false });
    try {
      const processed = await sepayService.recoverDue(config.batchSize);
      if (!Number.isSafeInteger(processed) || processed < 0 || processed > config.batchSize) throw new Error("Invalid SePay recovery result");
      const succeededAt = Date.now();
      setSePayBacklogMetrics(await dependencies.readSePayBacklog(database.db, config.environment, new Date(succeededAt)));
      setWorkerScanHealthMetric({ scan: "sepay_recovery", healthy: true });
      setWorkerLastSuccessMetric({ scan: "sepay_recovery", timestampSeconds: succeededAt / 1_000 });
      recordSePayOperation({ operation: "recovery", outcome: "completed" });
      if (options.healthState) options.healthState.lastSePayRecoverySucceededAt = succeededAt;
    } catch {
      setWorkerScanHealthMetric({ scan: "sepay_recovery", healthy: false });
      recordSePayOperation({ operation: "recovery", outcome: "failed" });
      logger.error({ category: "sepay_recovery_failed" }, "SePay recovery scan failed");
    }
  };

  const scanOidcIfDue = async (scanAt: number): Promise<void> => {
    if (!running || !options.oidcCleanup || scanAt - lastOidcCleanupAt < 60_000) return;
    lastOidcCleanupAt = scanAt;
    try {
      const expired = await dependencies.expireOidcTransientData(database.db, new Date(scanAt), 100);
      setWorkerScanHealthMetric({ scan: "oidc_cleanup", healthy: true });
      setWorkerLastSuccessMetric({ scan: "oidc_cleanup", timestampSeconds: scanAt / 1_000 });
      if (options.healthState) options.healthState.lastOidcCleanupSucceededAt = scanAt;
      if (expired) logger.info({ category: "oidc_cleanup_completed", expired }, "Expired authentication material erased");
    } catch {
      setWorkerScanHealthMetric({ scan: "oidc_cleanup", healthy: false });
      logger.error({ category: "oidc_cleanup_failed" }, "OIDC cleanup failed");
    }
  };
  const poll = async (): Promise<void> => {
    if (!running) {
      return;
    }

    try {
      const scanAt = Date.now();
      if (scanAt - lastRefundScanAt >= REFUND_SCAN_INTERVAL_MS) {
        lastRefundScanAt = scanAt;
        setWorkerScanHealthMetric({ scan: "refund", healthy: false });
        try {
          const liabilities = await dependencies.scanRefundWindows({
            db: database.db,
            now: new Date(scanAt),
          });
          setRefundLiabilityMetrics(liabilities);
          setWorkerLastSuccessMetric({ scan: "refund", timestampSeconds: scanAt / 1_000 });
          setWorkerScanHealthMetric({ scan: "refund", healthy: true });
          recordRefundOperation({ operation: "window", outcome: "succeeded" });
          if (options.healthState) options.healthState.lastRefundScanSucceededAt = scanAt;
          if (liabilities.dueSoon + liabilities.dueToday + liabilities.overdue > 0) {
            logger.info(
              {
                workerId,
                dueSoon: liabilities.dueSoon,
                dueToday: liabilities.dueToday,
                overdue: liabilities.overdue,
                outstandingAmountVnd: liabilities.outstandingAmountVnd,
              },
              "Refund liabilities scanned",
            );
          }
        } catch {
          setWorkerScanHealthMetric({ scan: "refund", healthy: false });
          recordRefundOperation({ operation: "window", outcome: "retryable_failure" });
          logger.error(
            { category: "refund_liability_scan_failed", workerId },
            "Refund liability scan failed",
          );
        }
      }
      setWorkerScanHealthMetric({ scan: "outbox", healthy: false });
      const result = await dependencies.dispatch(
        { db: database.db, queue },
        {
          workerId,
          batchSize: options.batchSize,
          leaseMs: options.leaseMs,
        },
      );
      const pollSucceededAt = Date.now();
      const backlog = await dependencies.readBacklogMetrics(database.db, new Date(pollSucceededAt));
      setOutboxMetrics(backlog.outbox);
      setSecurityEmailBacklogMetrics(backlog.email);
      setPublicMediaProcessingBacklogMetric(backlog.publicMedia);
      setPublicContentReportBacklogMetric(backlog.publicContentReports);
      if (result.failed > 0) {
        setWorkerScanHealthMetric({ scan: "outbox", healthy: false });
        logger.error(
          { category: "outbox_dispatch_incomplete", workerId, ...result },
          "Outbox dispatch completed with enqueue failures",
        );
      } else {
        setWorkerLastSuccessMetric({ scan: "outbox", timestampSeconds: pollSucceededAt / 1_000 });
        setWorkerScanHealthMetric({ scan: "outbox", healthy: true });
        if (options.healthState) options.healthState.lastPollSucceededAt = pollSucceededAt;
      }
      if (result.claimed > 0 && result.failed === 0) {
        logger.info({ workerId, ...result }, "Outbox batch dispatched");
      }
    } catch {
      setWorkerScanHealthMetric({ scan: "outbox", healthy: false });
      logger.error(
        { category: "outbox_poll_failed", workerId },
        "Outbox polling failed",
      );
    } finally {
      await scanTipExpiryIfDue(Date.now());
      if (!currentCommissionScan) {
        currentCommissionScan = scanCommissionsIfDue(Date.now()).finally(() => { currentCommissionScan = undefined; });
      }
      if (!currentCommissionFulfillmentScan) {
        currentCommissionFulfillmentScan = scanCommissionFulfillmentIfDue(Date.now()).finally(() => { currentCommissionFulfillmentScan = undefined; });
      }
      if (!currentCommissionResolutionScan) currentCommissionResolutionScan = scanCommissionResolutionIfDue(Date.now()).finally(() => { currentCommissionResolutionScan = undefined; });
      if (!currentBackupHealthRefresh) currentBackupHealthRefresh = refreshBackupHealthIfDue(Date.now()).finally(() => { currentBackupHealthRefresh = undefined; });
      if (!currentTrustEnforcementScan) currentTrustEnforcementScan = scanTrustEnforcementIfDue(Date.now()).finally(() => { currentTrustEnforcementScan = undefined; });
      if (!currentNotificationMaintenance) currentNotificationMaintenance = runNotificationMaintenanceIfDue(Date.now()).finally(() => { currentNotificationMaintenance = undefined; });
      if (!currentDiscordDelivery) currentDiscordDelivery = runDiscordDeliveryIfDue(Date.now()).finally(() => { currentDiscordDelivery = undefined; });
      if (!currentCommissionFilesScan) currentCommissionFilesScan = scanCommissionFilesIfDue(Date.now()).finally(() => { currentCommissionFilesScan = undefined; });
      if (!currentScannerProbe) currentScannerProbe = probeCommissionFileScannerIfDue(Date.now()).finally(() => { currentScannerProbe = undefined; });
      // Provider readback has its own bounded network budget. Keep one scan in
      // flight without delaying outbox dispatch, notification handoff or health.
      if (!currentSePayScan) {
        currentSePayScan = scanSePayIfDue(Date.now()).finally(() => {
          currentSePayScan = undefined;
        });
      }
      await scanMediaCleanupIfDue(Date.now());
      await scanRetentionIfDue(Date.now());
      await scanOidcIfDue(Date.now());
      await publishPublicMediaWorkerHealthIfDue(Date.now());
      currentDispatch = undefined;
      if (running) {
        pollTimer = setTimeout(runPoll, POLL_INTERVAL_MS);
      }
    }
  };

  const runPoll = (): void => {
    currentDispatch = poll();
  };

  const shutdown = async (): Promise<void> => {
    running = false;
    scannerProbeAbort.abort();
    if (options.healthState) options.healthState.stopping = true;
    if (pollTimer !== undefined) {
      clearTimeout(pollTimer);
      pollTimer = undefined;
    }

    const attemptClose = async (
      resource: string,
      operation: () => Promise<unknown>,
    ): Promise<void> => {
      try {
        await operation();
      } catch {
        logger.error(
          { category: "worker_shutdown_close_failed", resource },
          "Worker resource close failed",
        );
      }
    };
    const gracefulClose = async (): Promise<void> => {
      await currentDispatch;
      await currentSePayScan;
      await currentCommissionScan;
      await currentCommissionFulfillmentScan;
      await currentCommissionResolutionScan;
      await currentTrustEnforcementScan;
      await currentBackupHealthRefresh;
      await currentNotificationMaintenance;
      await currentDiscordDelivery;
      await currentCommissionFilesScan;
      if (mediaWorker) await attemptClose("media-worker", () => mediaWorker.close());
      if (commissionFileWorker) await attemptClose("commission-file-worker", () => commissionFileWorker.close());
      await attemptClose("worker", () => worker.close());
      if (mediaQueue) await attemptClose("media-queue", () => mediaQueue.close());
      if (commissionFileQueue) await attemptClose("commission-file-queue", () => commissionFileQueue.close());
      await attemptClose("queue", () => queue.close());
      await attemptClose("producer-valkey", () => producerConnection.quit());
      await attemptClose("worker-valkey", () => workerConnection.quit());
      await attemptClose("postgres", () => database.close());
    };
    const forceClose = (): void => {
      if (mediaWorker) void attemptClose("media-worker-force", () => mediaWorker.disconnect());
      if (commissionFileWorker) void attemptClose("commission-file-worker-force", () => commissionFileWorker.disconnect());
      void attemptClose("worker-force", () => worker.disconnect());
      if (mediaQueue) void attemptClose("media-queue-force", () => mediaQueue.disconnect());
      if (commissionFileQueue) void attemptClose("commission-file-queue-force", () => commissionFileQueue.disconnect());
      void attemptClose("queue-force", () => queue.disconnect());
      try {
        producerConnection.disconnect();
      } catch {
        logger.error(
          { category: "worker_shutdown_force_disconnect_failed", resource: "producer-valkey" },
          "Worker resource force disconnect failed",
        );
      }
      try {
        workerConnection.disconnect();
      } catch {
        logger.error(
          { category: "worker_shutdown_force_disconnect_failed", resource: "worker-valkey" },
          "Worker resource force disconnect failed",
        );
      }
      void attemptClose("postgres-force", () => database.close());
    };
    const timeoutMarker = Symbol("shutdown-timeout");
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<typeof timeoutMarker>((resolve) => {
      timeoutTimer = setTimeout(
        () => resolve(timeoutMarker),
        options.shutdownTimeoutMs ?? SHUTDOWN_TIMEOUT_MS,
      );
    });
    try {
      const outcome = await Promise.race([gracefulClose(), timeout]);

      if (outcome === timeoutMarker) {
        logger.error(
          { category: "worker_shutdown_timeout", timeoutMs: options.shutdownTimeoutMs ?? SHUTDOWN_TIMEOUT_MS },
          "Worker shutdown exceeded its deadline",
        );
        forceClose();
      }
    } finally {
      if (timeoutTimer !== undefined) {
        clearTimeout(timeoutTimer);
      }
    }
  };

  const stop = (): Promise<void> => {
    if (!stopPromise) {
      stopPromise = shutdown().finally(() => {
        signalSource.off("SIGTERM", onSigterm);
        resolveStopped();
      });
    }
    return stopPromise;
  };
  const onSigterm = (): void => {
    void stop();
  };

  signalSource.on("SIGTERM", onSigterm);
  runPoll();

  return { stop, whenStopped };
}
