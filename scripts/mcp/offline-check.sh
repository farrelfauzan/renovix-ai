#!/bin/sh
# RNX-446 AC1: on an internal Docker network (no route out) with a Postgres on it, starts the four MCP servers inside
# the api image as uid 1001 the way McpClientService does and lists their tools; then the planted fault: brave-search
# started with `npx -y <pkg@version>` instead. Usage: sh scripts/mcp/offline-check.sh <api image> (build it first: docker build -f apps/api/Dockerfile -t <api image> .)
set -eu
IMAGE="$1"
HERE="$(cd "$(dirname "$0")" && pwd)"
cleanup() {
  docker rm -f rx446-db >/dev/null 2>&1 || true
  docker network rm rx446-net >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker network create --internal rx446-net
docker network inspect --format 'network {{.Name}}: internal={{.Internal}}' rx446-net
docker run -d --name rx446-db --network rx446-net \
  -e POSTGRES_USER=ci -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" -e POSTGRES_DB=ci_test pgvector/pgvector:pg16
for _ in $(seq 1 30); do docker exec rx446-db pg_isready -U ci -d ci_test >/dev/null && break; sleep 2; done
docker exec rx446-db pg_isready -U ci -d ci_test
run_check() {
  docker run --rm --network rx446-net --user 1001:1001 "$@" \
    -v "${HERE}/list-tools.mjs:/check/list-tools.mjs:ro" --entrypoint node "${IMAGE}" /check/list-tools.mjs /app
}
echo "=== image files: owner and writability for uid 1001 ==="
docker run --rm --user 1001:1001 --entrypoint sh "${IMAGE}" -c \
  'id; ls -ld /app/mcp-servers /app/mcp-servers/node_modules; echo "entries under /app/mcp-servers: $(find /app/mcp-servers | wc -l)"; echo "entries writable by uid 1001 (test -w): $(find /app/mcp-servers -exec sh -c '\''for f; do [ -w "$f" ] && echo "$f"; done'\'' sh {} + | wc -l)"; echo "files not readable by others: $(find /app/mcp-servers ! -perm -o+r | wc -l)"; echo "not owned by root: $(find /app/mcp-servers ! -user root | wc -l)"; touch /app/mcp-servers/node_modules/rnx446-probe 2>&1 || true'
echo "=== the four servers, node <bin>, internal network ==="
run_check
echo "=== planted fault: brave-search with npx -y, internal network ==="
set +e
run_check -e FAULT_NPX=brave-search
echo "planted-fault run exit: $?"
