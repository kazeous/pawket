# Grafana Alloy (metrics agent) with the Pawket scrape configuration baked in. Coolify cannot bind-mount
# repository files, so the configuration and entrypoint live in the image. It runs as root because it reads the
# host /proc, /sys and / mounts; see ops/runbooks/alerting.md.
FROM grafana/alloy:v1.21.3@sha256:8ab871206bd2d8f89277f53abffee5f452a293980788d52f85fa183a87a505a4
COPY --chmod=0644 config.alloy /etc/alloy/config.alloy
COPY --chmod=0755 pawket-alloy /usr/local/bin/pawket-alloy
# A Windows checkout (core.autocrlf) would bake CRLF line endings in; strip them, then fail the build if the
# configuration does not parse. The environment is empty at build time, which validation accepts.
RUN set -eu; \
    sed -i 's/\r$//' /etc/alloy/config.alloy /usr/local/bin/pawket-alloy; \
    mkdir -p /var/lib/alloy/data; \
    alloy validate /etc/alloy/config.alloy
ENTRYPOINT ["/usr/local/bin/pawket-alloy"]
