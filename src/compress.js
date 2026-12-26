import { brotliCompressSync, gzipSync } from 'node:zlib';

const ENCODERS = [['br', brotliCompressSync], ['gzip', gzipSync]];

// The best encoding the browser accepts, or nothing.
export function pickEncoding(request) {
  const accepts = request.headers['accept-encoding'] ?? '';
  return ENCODERS.find(([name]) => accepts.includes(name)) ?? [];
}
