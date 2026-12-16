#!/usr/bin/env bash
# Startet eine Wegwerf-Postgres (16) für die Server-Tests und gibt TEST_DATABASE_URL aus.
set -euo pipefail
BIN=${PG_BIN:-/usr/lib/postgresql/16/bin}
DIR=${PG_TEST_DIR:-/tmp/filmserien-pg}
PORT=${PG_TEST_PORT:-54329}
if [ ! -d "$DIR/data" ]; then
  mkdir -p "$DIR"
  chown postgres "$DIR" 2>/dev/null || true
  su postgres -c "$BIN/initdb -D $DIR/data -A trust" >/dev/null
fi
if ! su postgres -c "$BIN/pg_ctl -D $DIR/data status" >/dev/null 2>&1; then
  su postgres -c "$BIN/pg_ctl -D $DIR/data -o '-k $DIR -p $PORT -c wal_level=logical' -l $DIR/log start" >/dev/null
  sleep 2
fi
echo "postgres://postgres@127.0.0.1:$PORT/postgres"
