import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { EspressoStore } from './src/store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_DATA_FILE = process.env.VERCEL
  ? path.join(os.tmpdir(), 'cremalpha.json')
  : path.join(__dirname, 'data', 'cremalpha.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });

    req.on('error', reject);
  });
}

export function getLocalIPv4Addresses() {
  const nets = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      const isV4 = net.family === 'IPv4' || net.family === 4;
      if (isV4 && !net.internal) {
        addresses.push({ interface: name, address: net.address });
      }
    }
  }
  return addresses;
}

async function serveStatic(res, reqPath) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(resolved);
    if (stat.isDirectory()) {
      return serveStatic(res, path.join(cleanPath, 'index.html'));
    }
    const data = await fs.readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  } catch (err) {
    if (err.code === 'ENOENT') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
}

/**
 * Create the Cremalpha HTTP server instance.
 */
export function createAppServer({ dataFile = DEFAULT_DATA_FILE } = {}) {
  const store = new EspressoStore(dataFile);
  let server;

  async function requestHandler(req, res) {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const { pathname } = url;

      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true, app: 'cremalpha' });
      }

      if (pathname === '/api/network-info' && req.method === 'GET') {
        const addr = server?.address?.();
        const port = typeof addr === 'object' && addr ? addr.port : Number(process.env.PORT || 3000);
        const ips = getLocalIPv4Addresses();
        return sendJson(res, 200, {
          port,
          urls: ips.map((item) => `http://${item.address}:${port}`)
        });
      }

      if (pathname === '/api/state' && req.method === 'GET') {
        const state = await store.getState();
        return sendJson(res, 200, state);
      }

      if (pathname === '/api/shots' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await store.addShot(body);
        return sendJson(res, 201, result);
      }

      if (pathname.startsWith('/api/shots/') && req.method === 'DELETE') {
        const id = decodeURIComponent(pathname.slice('/api/shots/'.length));
        if (!id) return sendJson(res, 400, { error: 'Missing shot ID' });
        const result = await store.deleteShot(id);
        if (!result.removed) return sendJson(res, 404, { error: 'Shot not found' });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/session/reset' && req.method === 'POST') {
        const state = await store.resetSession();
        return sendJson(res, 200, state);
      }

      if (pathname === '/api/session/restore' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const state = await store.restoreSession(body);
        return sendJson(res, 200, state);
      }

      if (pathname === '/api/settings' && req.method === 'PUT') {
        const body = await readJsonBody(req);
        const state = await store.updateSettings(body);
        return sendJson(res, 200, state);
      }

      if (pathname === '/api/import' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const mode = body?.mode === 'replace' ? 'replace' : 'merge';
        const state = await store.importState(body?.data || body, mode);
        return sendJson(res, 200, state);
      }

      if (pathname === '/api/reset-all' && req.method === 'POST') {
        const state = await store.resetAll();
        return sendJson(res, 200, state);
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API route not found' });
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      return await serveStatic(res, pathname);
    } catch (err) {
      const status = err.statusCode || 500;
      return sendJson(res, status, { error: err.message || 'Internal Server Error' });
    }
  }

  server = http.createServer(requestHandler);

  return { server, store, requestHandler };
}

let vercelAppInstance;

export default async function handler(req, res) {
  if (!vercelAppInstance) {
    vercelAppInstance = createAppServer({
      dataFile: process.env.CREMALPHA_DATA_FILE || DEFAULT_DATA_FILE
    });
  }
  return vercelAppInstance.requestHandler(req, res);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const dataFile = process.env.CREMALPHA_DATA_FILE || DEFAULT_DATA_FILE;
  const { server } = createAppServer({ dataFile });

  server.listen(port, host, () => {
    const ips = getLocalIPv4Addresses();
    console.log(`\n☕ Cremalpha berjalan!`);
    console.log(`   • PC (lokal) : http://localhost:${port}`);
    if (ips.length > 0) {
      for (const ip of ips) {
        console.log(`   • HP (Wi-Fi) : http://${ip.address}:${port}`);
      }
    }
    console.log(`   • Penyimpanan: ${dataFile}\n`);
  });
}
