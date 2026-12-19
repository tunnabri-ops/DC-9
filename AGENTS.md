# AGENTS.md

DC-9 is a local-first data catalog. Zero dependencies, Node 18+.

- Core logic lives in `src/core.js` and must stay deterministic and
  offline. `src/cli.js`, `src/server.js` and `src/mcp.js` are thin
  shells over it.
- Run `node --test` before and after changes.
- Never add network calls, telemetry, or a hosted component. The
  studio binds to 127.0.0.1 only.
- Profiling reports column statistics and a few sample values; do not
  add features that copy whole datasets into the catalog.
