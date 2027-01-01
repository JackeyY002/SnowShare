import { handleApi } from './api.js';

export async function respond(request, db, assets, bucket) {
  const path = new URL(request.url).pathname;
  try {
    if (path.startsWith('/api/')) return await handleApi(request, db, bucket);
    if (!['HEAD', 'GET'].includes(request.method)) return new Response(null, { status: 405 });
    const asset = assets[path === '/' ? '/index.html' : path];
    if (!asset) return new Response('Not found', { status: 404 });
    return new Response(request.method === 'HEAD' ? null : asset.content, { headers: {
      'Content-Type': asset.type + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'",
    } });
  } catch {
    return Response.json({error: '共享服务暂时不可用，稍后可重试。'}, {status: 503, headers: {'Cache-Control':'no-store'}});
  }
}
