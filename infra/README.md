# infra (placeholder, when a server is needed)

Persistence is local-first (IndexedDB) until there is a reason for a server: opt-in log upload for training, sync across devices, sharing, then collaboration. See [ADR 0007](../docs/adr/0007-local-first-persistence.md).

- `migrations/`: Postgres DDL for the append-only operation log and snapshots, implemented as another `LogSink` adapter.
