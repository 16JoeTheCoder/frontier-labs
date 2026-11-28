import { handleAuthRequest, jsonResponse } from './auth';
import type { RequestContextOptions, WorkerEnv } from './env';
import { handleSavesRequest } from './saves';

const HASHED_ASSET_PATTERN =
  /^\/assets\/|\/[^/]+\.[a-f0-9]{8,}\.(js|css|glb|png|webp|webm|m4a|woff2|svg)$/i;

function isHashedStaticAsset(pathname: string): boolean {
  return HASHED_ASSET_PATTERN.test(pathname);
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  options?: RequestContextOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname.startsWith('/api/auth/')) {
    return handleAuthRequest(request, env, options);
  }

  if (pathname.startsWith('/api/saves/')) {
    return handleSavesRequest(request, env, options);
  }

  if (pathname.startsWith('/api/')) {
    return jsonResponse({ error: 'NOT_FOUND' }, 404);
  }

  const assetResponse = await env.ASSETS.fetch(request);
  if (assetResponse.status === 200 && isHashedStaticAsset(pathname)) {
    const headers = new Headers(assetResponse.headers);
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  }

  return assetResponse;
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    _ctx?: ExecutionContext,
  ): Promise<Response> {
    return handleRequest(request, env);
  },
};
