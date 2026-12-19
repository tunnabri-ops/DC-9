'use strict';
/**
 * Minimal MCP stdio server (newline-delimited JSON-RPC).
 * Read/analyse only: catalog files the caller supplies, search a catalog,
 * diff two catalogs. Nothing here reaches the network or writes to disk.
 */
const readline = require('node:readline');
const core = require('./core');

const TOOLS = [
  {
    name: 'build_catalog',
    description: 'Profile CSV/TSV/JSON/NDJSON files (name + content) into a data catalog: column types, nulls, distinct counts, ranges, sensitive-column flags, quality scores and suggested joins. Returns the catalog and a Markdown data dictionary.',
    inputSchema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, content: { type: 'string' } },
            required: ['name', 'content'],
          },
        },
      },
      required: ['files'],
    },
  },
  {
    name: 'search_catalog',
    description: 'Search a DC-9 catalog for tables, columns or values matching a query.',
    inputSchema: {
      type: 'object',
      properties: { catalog: { type: 'object' }, query: { type: 'string' } },
      required: ['catalog', 'query'],
    },
  },
  {
    name: 'diff_catalogs',
    description: 'Diff two DC-9 catalogs: added/removed tables and columns, type changes and row deltas.',
    inputSchema: {
      type: 'object',
      properties: { before: { type: 'object' }, after: { type: 'object' } },
      required: ['before', 'after'],
    },
  },
];

function callTool(name, args = {}) {
  switch (name) {
    case 'build_catalog': {
      const catalog = core.buildCatalog(args.files || []);
      return { catalog, markdown: core.catalogToMarkdown(catalog) };
    }
    case 'search_catalog':
      return { results: core.searchCatalog(args.catalog || {}, args.query || '') };
    case 'diff_catalogs':
      return { diff: core.diffCatalogs(args.before || {}, args.after || {}) };
    default:
      throw new Error('unknown tool: ' + name);
  }
}

function start() {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const reply = (result) => process.stdout.write(
      JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\n');
    const fail = (code, text) => process.stdout.write(
      JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code, message: text } }) + '\n');
    try {
      if (message.method === 'initialize') {
        reply({
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'dc-9', version: '1.0.0' },
        });
      } else if (message.method === 'tools/list') {
        reply({ tools: TOOLS });
      } else if (message.method === 'tools/call') {
        const result = callTool(message.params.name, message.params.arguments);
        reply({ content: [{ type: 'text', text: JSON.stringify(result) }] });
      } else if (message.id !== undefined) {
        fail(-32601, 'method not found: ' + message.method);
      }
    } catch (err) {
      fail(-32000, err.message);
    }
  });
}

module.exports = { TOOLS, callTool, start };
