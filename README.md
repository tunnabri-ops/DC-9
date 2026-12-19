# DC-9

**A local-first data catalog for the files you already have.**

Point DC-9 at a folder of CSV, TSV, JSON and NDJSON files and it profiles
every table and column — types, nulls, distinct counts, numeric ranges, top
values — flags likely sensitive columns, scores data quality, suggests joins
between tables, and exports a searchable catalog plus a Markdown data
dictionary. No account, no upload, no network: everything runs on your
machine. Zero dependencies, Node 18+.

Inspired by [unitycatalog/unitycatalog](https://github.com/unitycatalog/unitycatalog),
the open multi-modal catalog for data and AI — DC-9 takes the catalog idea
down to a single folder of files, with no server to run.

## Quick start

```sh
git clone https://github.com/tunnabri-ops/DC-9.git
cd DC-9

# Catalogue the bundled examples
node src/cli.js demo

# Catalogue your own folder, write catalog + data dictionary
node src/cli.js scan ./data --out catalog.json --md dictionary.md

# Search the catalog
node src/cli.js search catalog.json email

# See how a schema drifted between two scans
node src/cli.js diff catalog-old.json catalog.json

# Local web studio (drag & drop files, search, download exports)
node src/cli.js serve          # http://127.0.0.1:4179
```

## What it does

- **Profiles** CSV/TSV (delimiter auto-detected: `,` tab `;` `|`), JSON
  (array of objects, or an object of arrays = one table per key) and
  NDJSON/JSONL (bad lines are reported, not fatal).
- **Infers column types**: integer, number, boolean, date, email, JSON,
  string, mixed, empty.
- **Per-column stats**: row/null counts and null rate, distinct count,
  uniqueness, top values, sample values, min/max/mean for numeric columns,
  min/max length.
- **Flags sensitive columns**: email values, password/secret/token/API-key
  style names, and phone-number columns — so you notice before sharing.
- **Quality score** per table (0–100) from completeness, typed columns and
  non-empty columns, plus primary-key candidates (unique, non-null).
- **Suggests joins**: same column name and compatible type across tables,
  ranked by sample-value overlap.
- **Exports** `catalog.json` (machine-readable) and a Markdown data
  dictionary you can commit next to your data.
- **Search and diff**: find tables/columns/values in a catalog; diff two
  catalogs for added/removed tables and columns, type changes, row deltas.
- **Web studio**: drag & drop files or paste CSV, search live, download
  the catalog or dictionary. Served locally on 127.0.0.1 only.
- **MCP server** for AI agents: `node src/cli.js mcp` exposes
  `build_catalog`, `search_catalog` and `diff_catalogs` over stdio.

Unsupported or broken files are listed as *skipped* with a reason — never
silently dropped.

## Example output

```
customers  5 rows  5 columns  quality 100/100  sensitive: email
  customer_id: integer, 5 distinct, 0 nulls
  name: string, 5 distinct, 0 nulls
  email: email, 5 distinct, 0 nulls
  ...
orders  4 rows  4 columns  quality 100/100
join? customers.customer_id = orders.customer_id (sample-overlap)
total: 3 tables, 12 rows, average quality 100/100
```

## Limits, honestly

- Files only: DC-9 does not connect to databases or cloud catalogs, and it
  is not a replacement for Unity Catalog or similar systems. It catalogues
  what is on disk.
- Profiling reads whole files into memory; it is built for everyday
  datasets, not multi-gigabyte dumps. The studio API caps requests at 20 MB.
- Sensitive-column flags and join suggestions are heuristics. A flag means
  "look at this", not a compliance verdict; a suggested join means the
  name and type match, not that the columns mean the same thing.
- Nested JSON values are stored as JSON text in one column rather than
  exploded into sub-tables.
- Sample and top values (up to 5 each, truncated) are included in the
  catalog — review before sharing a catalog built from private data.

## Development

```sh
node --test   # 19 tests, no install step
```

Core logic lives in `src/core.js` (deterministic, offline); the CLI,
studio server and MCP server are thin shells over it.

## License

MIT
