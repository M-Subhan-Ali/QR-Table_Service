import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pickEncoding } from '../compress.js';
import { giveDevice } from '../guard.js';
import { contentPolicy } from '../headers.js';
import { TURNSTILE_ORIGIN } from '../human.js';

// Browsers hash a script with plain newlines, so a Windows checkout must not change them.
const template = readFileSync(join(import.meta.dirname, '..', '..', 'public', 'guest', 'index.html'), 'utf8')
  .replaceAll('\r\n', '\n');

// The one inline script the guest page may run.
const script = template.match(/<script>([\s\S]*?)<\/script>/)[1];
const scriptHashes = [`'sha256-${createHash('sha256').update(script).digest('base64')}'`];
const policy = contentPolicy({ scriptHashes });
const checkPolicy = contentPolicy({ scriptHashes, outside: TURNSTILE_ORIGIN });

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

function send(request, reply, status, html, csp = policy) {
  reply.code(status).headers({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': csp,
    vary: 'accept-encoding',
  });
  const [encoding, compress] = pickEncoding(request);
  if (!encoding) return reply.send(html);
  return reply.header('content-encoding', encoding).send(compress(html));
}

const notice = (text) => `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Tableside</title>
<p style="font-family:system-ui,sans-serif;text-align:center;padding:4rem 1rem">${text}</p>`;

export async function pageRoutes(app, { data, limits, guard, human, cookieSecure }) {
  app.get('/t/:token', async (request, reply) => {
    const busy = () => send(request, reply, 429, notice('Too many requests. Please wait a minute and reload.'));
    if (!limits.ip.allow(request.ip)) return busy();
    const table = data.tableByToken(request.params.token);
    if (!table) return send(request, reply, 404, notice('This table link does not work. Please ask a waiter.'));
    if (!limits.read.allow(table.id)) return busy();
    giveDevice(request, reply, cookieSecure);
    guard.record(request, table, 'page', 200);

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
        checkKey: human?.siteKey,
      }),
    };
    const html = template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]);
    return send(request, reply, 200, html, human ? checkPolicy : policy);
  });
}
