#!/usr/bin/env bash
# RNX-407: wait until a running container's Docker HEALTHCHECK reports "healthy".
# Usage: scripts/ci/wait-healthy.sh <container> [timeout-seconds, default 120]
# Exits 0 when healthy; exits 1 (after printing the container's logs) when the container has
# stopped or the timeout passes. "unhealthy" is not final: Docker flips it back once a later check passes
# (a slow boot fails the first checks), so only the timeout ends that wait.
set -u
container="${1:?usage: wait-healthy.sh <container> [timeout-seconds]}"
timeout="${2:-120}"
status="unknown"
for ((elapsed = 0; elapsed < timeout; elapsed += 2)); do
  status="$(docker inspect --format '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}' "$container" 2>&1)"
  echo "[${elapsed}s] ${container}: ${status}"
  case "$status" in
    */healthy) exit 0 ;;
    exited/* | dead/*) break ;;
  esac
  sleep 2
done
echo "::error::${container} did not become healthy (last state: ${status})"
docker logs "$container" 2>&1 | tail -n 100
exit 1
