// Security headers for every response.
// `outside` is the one other site a page may load scripts and frames from.
export function contentPolicy({ scriptHashes = [], outside } = {}) {
  const extra = outside ? [outside] : [];
  return [
    "default-src 'self'",
    ["script-src 'self'", ...scriptHashes, ...extra].join(' '),
    ["frame-src 'self'", ...extra].join(' '),
    "style-src 'self' 'unsafe-inline'", // every page keeps its styles inline
    "img-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function addSecurityHeaders(app, { https }) {
  const policy = contentPolicy();
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    // Browsers remember this and refuse plain http afterwards.
    if (https) reply.header('strict-transport-security', 'max-age=31536000');
    // A policy would break the browser's own PDF viewer. Pages may set their own.
    const type = String(reply.getHeader('content-type') ?? '');
    if (!type.startsWith('application/pdf') && !reply.getHeader('content-security-policy')) {
      reply.header('content-security-policy', policy);
    }
    return payload;
  });
}
