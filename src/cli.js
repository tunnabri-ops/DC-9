#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const core = require('./core');

const SUPPORTED = new Set(['.csv', '.tsv', '.txt', '.json', '.ndjson', '.jsonl']);

function collectFiles(inputs) {
  const files = [];
  for (const input of inputs) {
    const stat = fs.statSync(input);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(input).sort()) {
        const full = path.join(input, entry);
        if (fs.statSync(full).isFile() && SUPPORTED.has(path.extname(entry).toLowerCase())) {
          files.push({ name: entry, content: fs.readFileSync(full, 'utf8') });
        }
      }
    } else {
      files.push({ name: path.basename(input), content: fs.readFileSync(input, 'utf8') });
    }
  }
  return files;
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
}

function printSummary(catalog) {
  for (const table of catalog.tables) {
    console.log(`${table.name}  ${table.rows} rows  ${table.columnCount} columns  ` +
      `quality ${table.quality}/100` +
      (table.sensitiveColumns.length ? `  sensitive: ${table.sensitiveColumns.join(', ')}` : ''));
    for (const col of table.columns) {
      console.log(`  ${col.name}: ${col.type}, ${col.distinct} distinct, ${col.nulls} nulls`);
    }
  }
  for (const join of catalog.joins) {
    console.log(`join? ${join.left} = ${join.right} (${join.confidence})`);
  }
  for (const s of catalog.skipped) console.log(`skipped ${s.name}: ${s.reason}`);
  console.log(`total: ${catalog.totals.tables} tables, ${catalog.totals.rows} rows, ` +
    `average quality ${catalog.totals.averageQuality}/100`);
}

function main(argv) {
  const [command, ...args] = argv;
  if (command === 'scan') {
    const inputs = args.filter((a, i) =>
      !a.startsWith('--') && args[i - 1] !== '--out' && args[i - 1] !== '--md');
    if (!inputs.length) throw new Error('usage: dc9 scan <file-or-folder...> [--out catalog.json] [--md dictionary.md]');
    const catalog = core.buildCatalog(collectFiles(inputs));
    printSummary(catalog);
    const out = flag(args, '--out');
    const md = flag(args, '--md');
    if (out) { fs.writeFileSync(out, JSON.stringify(catalog, null, 2) + '\n'); console.log(`wrote ${out}`); }
    if (md) { fs.writeFileSync(md, core.catalogToMarkdown(catalog)); console.log(`wrote ${md}`); }
  } else if (command === 'search') {
    const [file, ...query] = args;
    if (!file || !query.length) throw new Error('usage: dc9 search <catalog.json> <query>');
    const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
    const results = core.searchCatalog(catalog, query.join(' '));
    if (!results.length) console.log('no matches');
    for (const r of results) {
      console.log(r.kind === 'table' ? `table ${r.table}` : `${r.kind} ${r.table}.${r.column} (${r.type})`);
    }
  } else if (command === 'diff') {
    const [a, b] = args;
    if (!a || !b) throw new Error('usage: dc9 diff <before.json> <after.json>');
    const diff = core.diffCatalogs(
      JSON.parse(fs.readFileSync(a, 'utf8')),
      JSON.parse(fs.readFileSync(b, 'utf8')));
    console.log(JSON.stringify(diff, null, 2));
  } else if (command === 'serve') {
    const port = Number(flag(args, '--port') || args[0] || 4179);
    require('./server').createServer().listen(port, '127.0.0.1', () => {
      console.log(`DC-9 studio at http://127.0.0.1:${port}`);
    });
  } else if (command === 'mcp') {
    require('./mcp').start();
  } else if (command === 'demo') {
    const dir = path.join(__dirname, '..', 'examples');
    const catalog = core.buildCatalog(collectFiles([dir]));
    printSummary(catalog);
    console.log('\n' + core.catalogToMarkdown(catalog));
  } else {
    console.log([
      'DC-9 — local-first data catalog for CSV / TSV / JSON / NDJSON files',
      '',
      '  dc9 scan <file-or-folder...> [--out catalog.json] [--md dictionary.md]',
      '  dc9 search <catalog.json> <query>',
      '  dc9 diff <before.json> <after.json>',
      '  dc9 serve [--port 4179]   local web studio',
      '  dc9 mcp                   MCP stdio server for AI agents',
      '  dc9 demo                  catalog the bundled examples',
    ].join('\n'));
  }
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (err) { console.error('error: ' + err.message); process.exit(1); }
}

module.exports = { collectFiles, main };
