'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/core');

const customers = 'customer_id,name,email,city\n' +
  '1,Alice,alice@example.com,Dhaka\n2,Bob,bob@example.com,\n3,Carmen,carmen@example.com,Madrid\n';
const orders = JSON.stringify([
  { order_id: 101, customer_id: 1, amount: 49.99, status: 'paid' },
  { order_id: 102, customer_id: 2, amount: 120, status: 'paid' },
]);

test('detectDelimiter picks comma, tab, semicolon and pipe', () => {
  assert.equal(core.detectDelimiter('a,b,c'), ',');
  assert.equal(core.detectDelimiter('a\tb\tc'), '\t');
  assert.equal(core.detectDelimiter('a;b;c'), ';');
  assert.equal(core.detectDelimiter('a|b|c'), '|');
});

test('parseDelimited handles quoted commas and escaped quotes', () => {
  const { headers, rows } = core.parseDelimited('id,note\n1,"hello, ""world"""\n2,plain\n');
  assert.deepEqual(headers, ['id', 'note']);
  assert.equal(rows[0].note, 'hello, "world"');
  assert.equal(rows.length, 2);
});

test('parseDelimited fills missing cells and names blank headers', () => {
  const { headers, rows } = core.parseDelimited('a,,c\n1,2\n');
  assert.equal(headers[1], 'column_2');
  assert.equal(rows[0].c, '');
});

test('parseJsonTables supports arrays and objects of arrays', () => {
  assert.equal(core.parseJsonTables('[{\"a\":1}]')[0].rows.length, 1);
  const tables = core.parseJsonTables('{"users":[{"id":1}],"meta":{"x":1}}');
  assert.equal(tables.length, 1);
  assert.equal(tables[0].name, 'users');
});

test('parseNdjson reports bad lines without failing', () => {
  const { rows, errors } = core.parseNdjson('{"a":1}\nnot json\n{"a":2}\n');
  assert.equal(rows.length, 2);
  assert.deepEqual(errors, [2]);
});

test('inferValueType classifies common values', () => {
  assert.equal(core.inferValueType('42'), 'integer');
  assert.equal(core.inferValueType('4.25'), 'number');
  assert.equal(core.inferValueType('true'), 'boolean');
  assert.equal(core.inferValueType('2026-12-19'), 'date');
  assert.equal(core.inferValueType('a@b.com'), 'email');
  assert.equal(core.inferValueType(''), 'null');
  assert.equal(core.inferValueType('hello'), 'string');
});

test('profileColumn counts nulls, distinct values and numeric range', () => {
  const col = core.profileColumn('amount', [{ amount: '10' }, { amount: '20' }, { amount: '' }, { amount: '20' }]);
  assert.equal(col.type, 'integer');
  assert.equal(col.nulls, 1);
  assert.equal(col.distinct, 2);
  assert.equal(col.min, 10);
  assert.equal(col.max, 20);
  assert.equal(col.mean, 16.6667);
  assert.equal(col.topValues[0].value, '20');
});

test('mixed integer and decimal column becomes number, other mixes stay mixed', () => {
  assert.equal(core.profileColumn('x', [{ x: '1' }, { x: '1.5' }]).type, 'number');
  assert.equal(core.profileColumn('x', [{ x: '1' }, { x: 'abc' }]).type, 'mixed');
});

test('sensitive columns are flagged by name and by email values', () => {
  const table = core.profileTable('users', [
    { id: 1, email: 'a@b.com', api_key: 'x' },
    { id: 2, email: 'c@d.com', api_key: 'y' },
  ]);
  assert.ok(table.sensitiveColumns.includes('email'));
  assert.ok(table.sensitiveColumns.includes('api_key'));
});

test('primary key candidates must be unique and non-null', () => {
  const table = core.profileTable('t', [{ id: 1, v: 'a' }, { id: 2, v: 'a' }]);
  assert.deepEqual(table.primaryKeyCandidates, ['id']);
});

test('buildCatalog profiles csv + json, suggests the join, totals add up', () => {
  const catalog = core.buildCatalog([
    { name: 'customers.csv', content: customers },
    { name: 'orders.json', content: orders },
  ], { now: '2026-12-19T00:00:00.000Z' });
  assert.equal(catalog.totals.tables, 2);
  assert.equal(catalog.totals.rows, 5);
  assert.ok(catalog.joins.some((j) => j.left === 'customers.customer_id' && j.right === 'orders.customer_id'));
  assert.ok(catalog.tables[0].sensitiveColumns.includes('email'));
});

test('buildCatalog reports unsupported and broken files as skipped', () => {
  const catalog = core.buildCatalog([
    { name: 'photo.png', content: 'binary' },
    { name: 'broken.json', content: '{nope' },
  ]);
  assert.equal(catalog.tables.length, 0);
  assert.equal(catalog.skipped.length, 2);
});

test('duplicate table names are made unique', () => {
  const catalog = core.buildCatalog([
    { name: 'data.csv', content: 'a\n1\n' },
    { name: 'data.json', content: '[{"a":2}]' },
  ]);
  assert.deepEqual(catalog.tables.map((t) => t.name), ['data', 'data_2']);
});

test('searchCatalog finds tables, columns and values', () => {
  const catalog = core.buildCatalog([{ name: 'customers.csv', content: customers }]);
  assert.ok(core.searchCatalog(catalog, 'customers').some((r) => r.kind === 'table'));
  assert.ok(core.searchCatalog(catalog, 'email').some((r) => r.kind === 'column'));
  assert.ok(core.searchCatalog(catalog, 'dhaka').some((r) => r.kind === 'value'));
  assert.deepEqual(core.searchCatalog(catalog, '  '), []);
});

test('diffCatalogs reports added columns, type changes and row deltas', () => {
  const before = core.buildCatalog([{ name: 't.csv', content: 'id,amount\n1,10\n' }]);
  const after = core.buildCatalog([{ name: 't.csv', content: 'id,amount,note\n1,10.5,x\n2,20,y\n' }]);
  const diff = core.diffCatalogs(before, after);
  assert.equal(diff.changedTables[0].rowDelta, 1);
  assert.deepEqual(diff.changedTables[0].addedColumns, ['note']);
  assert.deepEqual(diff.changedTables[0].typeChanges, [{ column: 'amount', from: 'integer', to: 'number' }]);
});

test('catalogToMarkdown renders a data dictionary with joins', () => {
  const catalog = core.buildCatalog([
    { name: 'customers.csv', content: customers },
    { name: 'orders.json', content: orders },
  ]);
  const md = core.catalogToMarkdown(catalog);
  assert.match(md, /# Data dictionary/);
  assert.match(md, /## customers/);
  assert.match(md, /Suggested joins/);
  assert.match(md, /\| email \| email \|/);
});

test('quality score drops with nulls and mixed types', () => {
  const clean = core.profileTable('t', [{ a: 1, b: 'x' }, { a: 2, b: 'y' }]);
  const messy = core.profileTable('t', [{ a: '', b: 1 }, { a: '', b: 'x' }]);
  assert.ok(clean.quality > messy.quality);
  assert.equal(clean.quality, 100);
});

test('MCP tools build, search and diff catalogs', () => {
  const mcp = require('../src/mcp');
  const { catalog } = mcp.callTool('build_catalog', {
    files: [{ name: 'customers.csv', content: customers }],
  });
  assert.equal(catalog.totals.tables, 1);
  assert.ok(mcp.callTool('search_catalog', { catalog, query: 'city' }).results.length);
  assert.throws(() => mcp.callTool('nope'), /unknown tool/);
});

test('server catalogues posted files and rejects empty input', async () => {
  const { createServer } = require('../src/server');
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ok = await fetch(base + '/api/catalog', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ files: [{ name: 'customers.csv', content: customers }] }),
    });
    const body = await ok.json();
    assert.equal(ok.status, 200);
    assert.equal(body.catalog.totals.rows, 3);
    const bad = await fetch(base + '/api/catalog', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ files: [] }),
    });
    assert.equal(bad.status, 400);
    const health = await (await fetch(base + '/api/health')).json();
    assert.equal(health.ok, true);
  } finally {
    server.close();
  }
});
