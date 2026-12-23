import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const template = readFileSync(join(import.meta.dirname, '..', '..', 'public', 'guest', 'index.html'), 'utf8');

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// JSON inside a <script> tag must not be able to close the tag.
const scriptJson = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

function menuControl(menuUrl) {
  const inner = (hint) => `<b>View Menu</b><small aria-live="polite">${hint}</small>`;
  // Only web addresses and our own paths may become links.
  if (/^(https?:\/\/|\/(?!\/))/i.test(menuUrl ?? '')) {
    return `<a class="btn" id="menu" href="${escapeHtml(menuUrl)}" target="_blank" rel="noopener noreferrer">${inner('Opens in a new tab')}</a>`;
  }
  return `<button class="btn" type="button" id="menu">${inner('Ask for a menu')}</button>`;
}

function send(request, reply, status, html) {
  reply.code(status).headers({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer', // the address holds the table token
    'x-content-type-options': 'nosniff',
    vary: 'accept-encoding',
  });
  const accepts = request.headers['accept-encoding'] ?? '';
  for (const [encoding, compress] of [['br', brotliCompressSync], ['gzip', gzipSync]]) {
    if (accepts.includes(encoding)) return reply.header('content-encoding', encoding).send(compress(html));
  }
  return reply.send(html);
}

const notice = (text) => `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Tableside</title>
<p style="font-family:system-ui,sans-serif;text-align:center;padding:4rem 1rem">${text}</p>`;

export async function pageRoutes(app, { data, limits }) {
  app.get('/t/:token', async (request, reply) => {
    const busy = () => send(request, reply, 429, notice('Too many requests. Please wait a minute and reload.'));
    if (!limits.ip.allow(request.ip)) return busy();
    const table = data.tableByToken(request.params.token);
    if (!table) return send(request, reply, 404, notice('This table link does not work. Please ask a waiter.'));
    if (!limits.read.allow(table.id)) return busy();

    const { name, menuUrl } = data.restaurant(table.restaurantId);
    const values = {
      name: escapeHtml(name),
      label: escapeHtml(table.label),
      menu: menuControl(menuUrl),
      // Everything the script needs, so the first view takes one request.
      boot: scriptJson({
        sessionId: table.sessionId,
        tickets: data.tableTickets(table.restaurantId, table),
        ...data.latestMessages(table.restaurantId, table),
      }),
    };
    return send(request, reply, 200, template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]));
  });
}
