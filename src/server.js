'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const core = require('./core');

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 20 * 1024 * 1024) reject(new Error('request body too large (20 MB limit)'));
      else chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

/** Local studio server. Binds via the caller; CLI binds 127.0.0.1 only. */
function createServer() {
  const indexFile = path.join(__dirname, '..', 'public', 'index.html');
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(fs.readFileSync(indexFile, 'utf8'));
      }
      if (req.method === 'GET' && url.pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, tool: 'DC-9' });
      }
      if (req.method === 'POST' && url.pathname === '/api/catalog') {
        const body = await readBody(req);
        if (!Array.isArray(body.files) || !body.files.length) {
          return sendJson(res, 400, { error: 'files: [{name, content}] is required' });
        }
        const catalog = core.buildCatalog(body.files);
        return sendJson(res, 200, { catalog, markdown: core.catalogToMarkdown(catalog) });
      }
      if (req.method === 'POST' && url.pathname === '/api/search') {
        const body = await readBody(req);
        return sendJson(res, 200, { results: core.searchCatalog(body.catalog || {}, body.query || '') });
      }
      if (req.method === 'POST' && url.pathname === '/api/diff') {
        const body = await readBody(req);
        return sendJson(res, 200, { diff: core.diffCatalogs(body.before || {}, body.after || {}) });
      }
      return sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  });
}

module.exports = { createServer };
