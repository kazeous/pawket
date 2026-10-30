# The official PostgreSQL 18 image (same Debian release, so collation is unchanged) plus pgBackRest for
# encrypted S3 backups and WAL archiving, and supercronic for the backup schedule. Coolify cannot bind-mount
# repository files, so the configuration and job scripts are baked in. One image runs both the postgres
# service and the backup scheduler; see ops/runbooks/database-backup-restore.md.

# Download stage: fetch supercronic for the target architecture and verify its checksum.
FROM --platform=$BUILDPLATFORM postgres:18-bookworm@sha256:5c4783a8cc3f0074912164f94dfa1be4e043438f0f707cf968d7af9a0d31a2c8 AS supercronic
ARG TARGETARCH
ARG SUPERCRONIC_VERSION=v0.2.50
RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) sha256=d2d7c97fbfefc763d5bbcbbb3f8d61f9dd3410ce5d05a737c414994b80b8cdd0 ;; \
      arm64) sha256=a1c0af9872e8de89a1ce5c1b596e26c42917d5a2cf914d98faee2e28156899e2 ;; \
      *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl; \
    curl -fsSL -o /supercronic "https://github.com/aptible/supercronic/releases/download/${SUPERCRONIC_VERSION}/supercronic-linux-${TARGETARCH}"; \
    echo "${sha256}  /supercronic" | sha256sum -c -; \
    chmod 0755 /supercronic

FROM postgres:18-bookworm@sha256:5c4783a8cc3f0074912164f94dfa1be4e043438f0f707cf968d7af9a0d31a2c8
# pgBackRest comes from PGDG. apt.postgresql.org keeps only recent versions, so the PGDG archive suite
# (every version, signed by the same key the official image already trusts) is added to keep the exact pin
# installable. ca-certificates is installed first for that HTTPS source and lets pgBackRest verify the AWS
# S3 certificate; jq reads backup labels from `pgbackrest info --output=json`; tini becomes PID 1 (see
# ENTRYPOINT).
RUN set -eu; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates; \
    echo "deb [ signed-by=/usr/local/share/keyrings/postgres.gpg.asc ] https://apt-archive.postgresql.org/pub/repos/apt bookworm-pgdg-archive main" \
      > /etc/apt/sources.list.d/pgdg-archive.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends jq pgbackrest=2.60.0-1.pgdg12+1 tini; \
    rm -rf /var/lib/apt/lists/* /etc/pgbackrest.conf; \
    install -d -m 0755 /etc/pgbackrest /etc/pawket; \
    install -d -o postgres -g postgres -m 0750 /var/log/pgbackrest /var/spool/pgbackrest; \
    install -d -o postgres -g postgres -m 0700 /var/lib/pawket-restore
COPY --from=supercronic /supercronic /usr/local/bin/supercronic
COPY --chmod=0644 pgbackrest.conf /etc/pgbackrest/pgbackrest.conf
COPY --chmod=0644 backup.crontab /etc/pawket/backup.crontab
COPY --chmod=0755 bin/ /usr/local/bin/
# A Windows checkout (core.autocrlf) would bake CRLF line endings into the scripts; strip them, then
# fail the build if the crontab does not parse.
RUN set -eu; \
    sed -i 's/\r$//' /etc/pgbackrest/pgbackrest.conf /etc/pawket/backup.crontab /usr/local/bin/pawket-*; \
    supercronic -test /etc/pawket/backup.crontab

# Asynchronous archive-push leaves a pgBackRest process behind that is reparented to PID 1. If the
# postmaster were PID 1 it would reap that process and treat a non-zero exit as a crashed child, restarting
# every backend, so tini runs as PID 1 (or as a subreaper under `docker run --init`) and reaps it instead.
ENTRYPOINT ["/usr/bin/tini", "-s", "--", "docker-entrypoint.sh"]

# WAL goes through pawket-archive-push, which reports success without archiving while
# PAWKET_BACKUP_MODE is disabled. pgBackRest refuses to back up unless archive_command contains
# "pgbackrest", hence the trailing shell comment. archive_timeout bounds data loss to about five minutes.
CMD ["postgres", "-c", "archive_mode=on", "-c", "archive_command=/usr/local/bin/pawket-archive-push %p # wraps pgbackrest archive-push", "-c", "archive_timeout=300"]
