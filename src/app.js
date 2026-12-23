import Fastify from 'fastify';

const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tableside</title>
<body style="font-family:system-ui,sans-serif;text-align:center;padding:4rem 1rem">
<h1>Hello from Tableside</h1>
</body>
</html>`;

export function buildApp(options = {}) {
  const app = Fastify(options);
  app.get('/', async (request, reply) => reply.type('text/html; charset=utf-8').send(page));
  return app;
}
