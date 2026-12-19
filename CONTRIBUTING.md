# Contributing

Thanks for helping. DC-9 is zero-dependency Node 18+.

1. Fork and clone the repo.
2. Make your change in `src/core.js` where possible — the CLI, studio
   server and MCP server are thin shells over it.
3. Add or update a test in `test/core.test.js`.
4. Run `node --test` and make sure everything passes.
5. Open a pull request describing what changed and why.

Please do not add network calls, telemetry or runtime dependencies.
