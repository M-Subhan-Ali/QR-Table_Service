import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { iconPng } from '../icon.js';

const read = (name) => readFileSync(join(import.meta.dirname, '..', '..', 'public', 'staff', name), 'utf8');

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

// Static files of the staff app. The data behind them needs a session (see staff.js).
export async function dashboardRoutes(app) {
  const files = [
    ['/staff', 'text/html; charset=utf-8', read('index.html')],
    ['/staff/app.js', 'text/javascript; charset=utf-8', read('app.js')],
    ['/staff/sw.js', 'text/javascript; charset=utf-8', read('sw.js')],
    ['/staff/manifest.webmanifest', 'application/manifest+json', JSON.stringify(manifest)],
    ...[180, 192, 512].map((size) => [`/staff/icon-${size}.png`, 'image/png', iconPng(size)]),
  ];
  for (const [url, type, body] of files) {
    // The worker lives under /staff/ but must also control the page at /staff.
    const scope = url === '/staff/sw.js' ? { 'service-worker-allowed': '/staff' } : {};
    app.get(url, async (request, reply) => reply
      .headers({ ...scope, 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' })
      .send(body));
  }
}
