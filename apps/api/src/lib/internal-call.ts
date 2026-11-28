import type { FastifyRequest } from 'fastify';

const PRIVATE = /^(::1$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::ffff:(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|f[cd][0-9a-f]{2}:)/i;

/**
 * A call from our own storefront server (the Next.js container) rather than from a visitor.
 *
 * Every public request arrives through Nginx or Cloudflare, which always add `X-Forwarded-For` with the visitor's address.
 * The storefront renders pages on the server and calls the API from one private address without that header. If those
 * calls counted against one rate limit, every visitor would share a single bucket and busy pages would silently
 * come back empty. Visitors are still limited individually, by their real address.
 *
 * Safe because the API port is only reachable from the proxy and the private Docker network (never the internet).
 */
export function isInternalCall(req: FastifyRequest): boolean {
  return !req.headers['x-forwarded-for'] && PRIVATE.test(req.socket.remoteAddress ?? '');
}
