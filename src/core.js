'use strict';
/**
 * DC-9 core: a local-first data catalog for the files you already have.
 * Parses CSV / TSV / JSON / NDJSON, profiles every column, flags likely
 * sensitive columns, scores data quality, suggests joins between tables,
 * and exports a searchable catalog as JSON or a Markdown data dictionary.
 * Deterministic and offline: no network, no dependencies.
 */

const MAX_SAMPLE = 5;
const MAX_TOP = 5;

function isBlank(value) {
  return value === null || value === undefined ||
    (typeof value === 'string' && value.trim() === '');
}

/** Detect the delimiter of a delimited text file from its first line. */
function detectDelimiter(text) {
  const first = String(text).split(/\r?\n/, 1)[0] || '';
  let best = ',';
  let bestCount = -1;
  for (const candidate of [',', '\t', ';', '|']) {
    let count = 0;
    let inQuotes = false;
    for (const ch of first) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === candidate && !inQuotes) count += 1;
    }
    if (count > bestCount) { bestCount = count; best = candidate; }
  }
  return best;
}

/** Parse delimited text (RFC-4180-style quoting) into row objects. */
function parseDelimited(text, delimiter) {
  const delim = delimiter || detectDelimiter(text);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const src = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const nonEmpty = rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  if (!nonEmpty.length) return { headers: [], rows: [] };
  const headers = nonEmpty[0].map((h, i) => String(h).trim() || `column_${i + 1}`);
  const objects = nonEmpty.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = cells[i] === undefined ? '' : cells[i]; });
    return obj;
  });
  return { headers, rows: objects };
}

/** Parse a JSON document: array of objects, or an object of arrays. */
function parseJsonTables(text) {
  const data = JSON.parse(text);
  if (Array.isArray(data)) return [{ name: null, rows: data.map(flattenRow) }];
  if (data && typeof data === 'object') {
    const tables = Object.entries(data)
      .filter(([, v]) => Array.isArray(v))
      .map(([name, rows]) => ({ name, rows: rows.map(flattenRow) }));
    if (tables.length) return tables;
    return [{ name: null, rows: [flattenRow(data)] }];
  }
  throw new Error('JSON file must contain an array or an object');
}

function flattenRow(row) {
  if (row === null || typeof row !== 'object') return { value: row };
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = value !== null && typeof value === 'object'
      ? JSON.stringify(value) : value;
  }
  return out;
}

/** Parse newline-delimited JSON. Bad lines are reported, not fatal. */
function parseNdjson(text) {
  const rows = [];
  const errors = [];
  String(text).split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    try { rows.push(flattenRow(JSON.parse(line))); }
    catch { errors.push(i + 1); }
  });
  return { rows, errors };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[\d\s()-]{7,}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?/;
const SENSITIVE_NAME_RE = /(pass(word)?|secret|token|api[_-]?key|ssn|nid|credit|card|cvv|salary)/i;

function inferValueType(value) {
  if (isBlank(value)) return 'null';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  const s = String(value).trim();
  if (/^(true|false)$/i.test(s)) return 'boolean';
  if (/^-?\d+$/.test(s)) return 'integer';
  if (/^-?(\d+\.\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return 'number';
  if (DATE_RE.test(s) && !Number.isNaN(Date.parse(s))) return 'date';
  if (EMAIL_RE.test(s)) return 'email';
  if (s.startsWith('{') || s.startsWith('[')) return 'json';
  return 'string';
}

function mergeTypes(types) {
  const present = [...types].filter((t) => t !== 'null');
  if (!present.length) return 'empty';
  if (present.length === 1) return present[0];
  if (present.every((t) => t === 'integer' || t === 'number')) return 'number';
  return 'mixed';
}

/** Profile one column across all rows. */
function profileColumn(name, rows) {
  const values = rows.map((r) => r[name]);
  const nonNull = values.filter((v) => !isBlank(v));
  const types = new Set(nonNull.map(inferValueType));
  const type = mergeTypes(types);
  const counts = new Map();
  for (const v of nonNull) counts.set(String(v), (counts.get(String(v)) || 0) + 1);
  const topValues = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_TOP)
    .map(([value, count]) => ({ value: value.slice(0, 80), count }));
  const profile = {
    name,
    type,
    rows: rows.length,
    nulls: rows.length - nonNull.length,
    nullRate: rows.length ? round4((rows.length - nonNull.length) / rows.length) : 0,
    distinct: counts.size,
    unique: nonNull.length > 0 && counts.size === nonNull.length,
    topValues,
    sample: nonNull.slice(0, MAX_SAMPLE).map((v) => String(v).slice(0, 80)),
    sensitive: [],
  };
  if (type === 'integer' || type === 'number') {
    const nums = nonNull.map(Number).filter((n) => !Number.isNaN(n));
    if (nums.length) {
      profile.min = Math.min(...nums);
      profile.max = Math.max(...nums);
      profile.mean = round4(nums.reduce((a, b) => a + b, 0) / nums.length);
    }
  }
  if (nonNull.length) {
    const lengths = nonNull.map((v) => String(v).length);
    profile.minLength = Math.min(...lengths);
    profile.maxLength = Math.max(...lengths);
  }
  if (SENSITIVE_NAME_RE.test(name)) profile.sensitive.push('sensitive-name');
  if (type === 'email') profile.sensitive.push('email-values');
  if (nonNull.length >= 3 &&
      nonNull.filter((v) => PHONE_RE.test(String(v).trim()) &&
        String(v).replace(/\D/g, '').length >= 9).length / nonNull.length >= 0.8 &&
      /phone|mobile|tel|contact/i.test(name)) {
    profile.sensitive.push('phone-values');
  }
  return profile;
}

function round4(n) { return Math.round(n * 10000) / 10000; }

/** Quality score 0-100: completeness, typed columns, no empty columns. */
function qualityScore(columns, rowCount) {
  if (!rowCount || !columns.length) return 0;
  const completeness = 1 - avg(columns.map((c) => c.nullRate));
  const typed = columns.filter((c) => c.type !== 'mixed' && c.type !== 'empty').length / columns.length;
  const nonEmpty = columns.filter((c) => c.type !== 'empty').length / columns.length;
  return Math.round(100 * (0.5 * completeness + 0.3 * typed + 0.2 * nonEmpty));
}

function avg(nums) { return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0; }

/** Profile a table (array of row objects). */
function profileTable(name, rows, source) {
  const headers = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) if (!headers.includes(key)) headers.push(key);
  }
  const columns = headers.map((h) => profileColumn(h, rows));
  return {
    name,
    source: source || null,
    rows: rows.length,
    columns,
    columnCount: columns.length,
    quality: qualityScore(columns, rows.length),
    primaryKeyCandidates: columns
      .filter((c) => c.unique && c.nulls === 0 && rows.length > 1)
      .map((c) => c.name),
    sensitiveColumns: columns.filter((c) => c.sensitive.length).map((c) => c.name),
  };
}

function tableNameFromFile(fileName) {
  return String(fileName).replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_') || 'table';
}

/**
 * Build a catalog from files: [{ name, content }].
 * Supports .csv .tsv .json .ndjson / .jsonl. Unknown files are reported
 * in `skipped`, never silently dropped.
 */
function buildCatalog(files, options = {}) {
  const tables = [];
  const skipped = [];
  const usedNames = new Set();
  const uniqueName = (base) => {
    let name = base;
    let n = 2;
    while (usedNames.has(name)) { name = `${base}_${n}`; n += 1; }
    usedNames.add(name);
    return name;
  };
  for (const file of files || []) {
    const fileName = file.name || 'data.csv';
    const ext = (fileName.match(/\.([^.]+)$/) || [])[1]?.toLowerCase() || '';
    try {
      if (['csv', 'tsv', 'txt'].includes(ext)) {
        const { rows } = parseDelimited(file.content, ext === 'tsv' ? '\t' : undefined);
        tables.push(profileTable(uniqueName(tableNameFromFile(fileName)), rows, fileName));
      } else if (ext === 'json') {
        for (const t of parseJsonTables(file.content)) {
          const base = t.name || tableNameFromFile(fileName);
          tables.push(profileTable(uniqueName(base), t.rows, fileName));
        }
      } else if (['ndjson', 'jsonl'].includes(ext)) {
        const { rows, errors } = parseNdjson(file.content);
        const table = profileTable(uniqueName(tableNameFromFile(fileName)), rows, fileName);
        if (errors.length) table.parseErrorLines = errors;
        tables.push(table);
      } else {
        skipped.push({ name: fileName, reason: `unsupported extension .${ext || '(none)'}` });
      }
    } catch (err) {
      skipped.push({ name: fileName, reason: err.message });
    }
  }
  const catalog = {
    tool: 'DC-9',
    version: 1,
    generatedAt: options.now || new Date().toISOString(),
    tables,
    skipped,
    totals: {
      tables: tables.length,
      rows: tables.reduce((a, t) => a + t.rows, 0),
      columns: tables.reduce((a, t) => a + t.columnCount, 0),
      sensitiveColumns: tables.reduce((a, t) => a + t.sensitiveColumns.length, 0),
      averageQuality: tables.length ? Math.round(avg(tables.map((t) => t.quality))) : 0,
    },
    joins: suggestJoins(tables),
  };
  return catalog;
}

/** Candidate joins: same column name and compatible type in two tables. */
function suggestJoins(tables) {
  const joins = [];
  for (let i = 0; i < tables.length; i += 1) {
    for (let j = i + 1; j < tables.length; j += 1) {
      for (const a of tables[i].columns) {
        const b = tables[j].columns.find((c) => c.name === a.name);
        if (!b) continue;
        const compatible = a.type === b.type ||
          [a.type, b.type].every((t) => t === 'integer' || t === 'number');
        if (!compatible) continue;
        const overlap = a.sample.filter((v) => b.sample.includes(v)).length;
        joins.push({
          left: `${tables[i].name}.${a.name}`,
          right: `${tables[j].name}.${b.name}`,
          type: a.type,
          sampleOverlap: overlap,
          confidence: overlap > 0 ? 'sample-overlap' : 'name-and-type',
        });
      }
    }
  }
  return joins.sort((x, y) => y.sampleOverlap - x.sampleOverlap);
}

/** Search table and column names, types and top values. */
function searchCatalog(catalog, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const results = [];
  for (const table of catalog.tables || []) {
    if (table.name.toLowerCase().includes(q)) {
      results.push({ kind: 'table', table: table.name, match: table.name });
    }
    for (const col of table.columns) {
      if (col.name.toLowerCase().includes(q) || col.type === q) {
        results.push({ kind: 'column', table: table.name, column: col.name, type: col.type });
      } else if (col.topValues.some((t) => t.value.toLowerCase().includes(q))) {
        results.push({ kind: 'value', table: table.name, column: col.name, type: col.type });
      }
    }
  }
  return results;
}

/** Diff two catalogs: added/removed tables and columns, type changes. */
function diffCatalogs(before, after) {
  const byName = (c) => new Map((c.tables || []).map((t) => [t.name, t]));
  const a = byName(before);
  const b = byName(after);
  const diff = {
    addedTables: [...b.keys()].filter((n) => !a.has(n)),
    removedTables: [...a.keys()].filter((n) => !b.has(n)),
    changedTables: [],
  };
  for (const [name, tableB] of b) {
    const tableA = a.get(name);
    if (!tableA) continue;
    const colsA = new Map(tableA.columns.map((c) => [c.name, c]));
    const colsB = new Map(tableB.columns.map((c) => [c.name, c]));
    const entry = {
      table: name,
      rowDelta: tableB.rows - tableA.rows,
      addedColumns: [...colsB.keys()].filter((n) => !colsA.has(n)),
      removedColumns: [...colsA.keys()].filter((n) => !colsB.has(n)),
      typeChanges: [...colsB.entries()]
        .filter(([n, c]) => colsA.has(n) && colsA.get(n).type !== c.type)
        .map(([n, c]) => ({ column: n, from: colsA.get(n).type, to: c.type })),
    };
    if (entry.rowDelta || entry.addedColumns.length ||
        entry.removedColumns.length || entry.typeChanges.length) {
      diff.changedTables.push(entry);
    }
  }
  return diff;
}

/** Render the catalog as a Markdown data dictionary. */
function catalogToMarkdown(catalog) {
  const lines = [
    '# Data dictionary',
    '',
    `Generated by DC-9 on ${catalog.generatedAt}. ` +
    `${catalog.totals.tables} table(s), ${catalog.totals.rows} row(s), ` +
    `${catalog.totals.columns} column(s), average quality ${catalog.totals.averageQuality}/100.`,
    '',
  ];
  for (const table of catalog.tables) {
    lines.push(`## ${table.name}`, '');
    lines.push(`Source: \`${table.source || 'unknown'}\` · ${table.rows} rows · ` +
      `${table.columnCount} columns · quality ${table.quality}/100` +
      (table.primaryKeyCandidates.length
        ? ` · key candidate(s): ${table.primaryKeyCandidates.join(', ')}` : ''), '');
    lines.push('| Column | Type | Nulls | Distinct | Range / top values | Flags |');
    lines.push('|---|---|---|---|---|---|');
    for (const col of table.columns) {
      const range = col.min !== undefined
        ? `${col.min} – ${col.max} (mean ${col.mean})`
        : col.topValues.map((t) => `${t.value} (${t.count})`).join(', ');
      lines.push(`| ${col.name} | ${col.type} | ${col.nulls} | ${col.distinct} | ` +
        `${String(range).replace(/\|/g, '\\|')} | ${col.sensitive.join(', ')} |`);
    }
    lines.push('');
  }
  if (catalog.joins.length) {
    lines.push('## Suggested joins', '');
    for (const join of catalog.joins) {
      lines.push(`- \`${join.left}\` = \`${join.right}\` (${join.type}, ${join.confidence})`);
    }
    lines.push('');
  }
  if (catalog.skipped.length) {
    lines.push('## Skipped files', '');
    for (const s of catalog.skipped) lines.push(`- \`${s.name}\` — ${s.reason}`);
    lines.push('');
  }
  return lines.join('\n');
}

module.exports = {
  detectDelimiter,
  parseDelimited,
  parseJsonTables,
  parseNdjson,
  inferValueType,
  profileColumn,
  profileTable,
  buildCatalog,
  suggestJoins,
  searchCatalog,
  diffCatalogs,
  catalogToMarkdown,
};
