import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pickEncoding } from '../compress.js';
import { iconPng } from '../icon.js';

const read = (name, folder = 'staff') => readFileSync(join(import.meta.dirname, '..', '..', 'public', folder, name), 'utf8');

const manifest = {
  name: 'Tableside staff',
  short_name: 'Tableside',
  start_url: '/staff',
  scope: '/staff',
  display: 'standalone',
  background_color: '#f6f4f0',
  theme_color: '#1d1b18',
  icons: [192, 512].map((size) => ({ src: `/staff/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
};

// Static files of the staff and admin apps. The data behind them needs a session.
export async function dashboardRoutes(app) {
  const files = [
    ['/staff', 'text/html; charset=utf-8', read('index.html')],
    ['/staff/app.js', 'text/javascript; charset=utf-8', read('app.js')],
    ['/staff/sw.js', 'text/javascript; charset=utf-8', read('sw.js')],
    ['/staff/manifest.webmanifest', 'application/manifest+json', JSON.stringify(manifest)],
    ['/admin', 'text/html; charset=utf-8', read('index.html', 'admin')],
    ['/admin/app.js', 'text/javascript; charset=utf-8', read('app.js', 'admin')],
    ['/admin/print', 'text/html; charset=utf-8', read('print.html', 'admin')],
    ['/admin/print.js', 'text/javascript; charset=utf-8', read('print.js', 'admin')],
    ...[180, 192, 512].map((size) => [`/staff/icon-${size}.png`, 'image/png', iconPng(size)]),
  ];
  for (const [url, type, body] of files) {
    // The worker lives under /staff/ but must also control the page at /staff.
    const scope = url === '/staff/sw.js' ? { 'service-worker-allowed': '/staff' } : {};
    // Browsers keep a copy and ask if it changed, which costs one small request.
    const tag = createHash('sha256').update(body).digest('base64url').slice(0, 16);
    const compressed = new Map(); // encoding -> bytes, filled on first use
    app.get(url, async (request, reply) => {
      const [encoding, compress] = type === 'image/png' ? [] : pickEncoding(request);
      const etag = `"${tag}${encoding ? `-${encoding}` : ''}"`;
      reply.headers({ ...scope, etag, 'cache-control': 'no-cache', vary: 'accept-encoding' });
      if (request.headers['if-none-match'] === etag) return reply.code(304).send();
      reply.header('content-type', type);
      if (!encoding) return reply.send(body);
      if (!compressed.has(encoding)) compressed.set(encoding, compress(body));
      return reply.header('content-encoding', encoding).send(compressed.get(encoding));
    });
  }
}
