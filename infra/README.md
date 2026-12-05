# infra (placeholder, Phase 3)

- `migrations/`: Postgres DDL for the append-only operation log and snapshots.
  The engine reaches the database only through its `LogSink` port, so this lands as an adapter.
