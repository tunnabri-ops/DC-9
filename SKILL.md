# DC-9 skill

Use DC-9 when you need to understand a folder of CSV, TSV, JSON or
NDJSON files before writing code against them.

## Commands

- `node src/cli.js scan <folder> --out catalog.json --md dictionary.md`
  profiles every supported file and writes a catalog plus a Markdown
  data dictionary.
- `node src/cli.js search catalog.json <query>` finds tables, columns
  and values.
- `node src/cli.js diff before.json after.json` shows schema drift.
- `node src/cli.js mcp` starts the MCP stdio server (`build_catalog`,
  `search_catalog`, `diff_catalogs`).

## Notes

- Everything runs locally; no file content leaves the machine.
- Sensitive columns (email values, password/token-like names, phone
  columns) are flagged — mention them before sharing a catalog.
- Join suggestions are name-and-type heuristics with a sample-overlap
  check, not proof that two columns mean the same thing.
