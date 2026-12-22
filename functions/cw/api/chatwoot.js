const ALLOWED_METHODS = new Set(['GET', 'POST', 'HEAD', 'OPTIONS']);
const ALLOWED_ACTIONS = new Set(['presence', 'start', 'conversation', 'messages', 'send', 'leave']);
const DEFAULT_UPSTREAM = 'https://www.aurellix.com/cw/api/chatwoot';

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method.toUpperCase();

  if (!ALLOWED_METHODS.has(method)) {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'allow': 'GET, POST, HEAD, OPTIONS',
        'cache-control': 'no-store',
      },
    });
  }

  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'allow': 'GET, POST, HEAD, OPTIONS',
        'cache-control': 'no-store',
      },
    });
  }

  const reqUrl = new URL(request.url);
  const action = reqUrl.searchParams.get('action') || '';
  if (!ALLOWED_ACTIONS.has(action)) {
    return new Response(JSON.stringify({ error: 'invalid_action' }), {
      status: 400,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    });
  }

  const upstreamBase = ((env && env.CW_UPSTREAM_URL) || DEFAULT_UPSTREAM).replace(/\/+$/, '');
  const upstreamUrl = `${upstreamBase}${reqUrl.search}`;

  const forwardHeaders = new Headers();
  for (const name of ['content-type', 'accept', 'accept-language', 'user-agent']) {
    const val = request.headers.get(name);
    if (val) forwardHeaders.set(name, val);
  }

  const init = {
    method,
    headers: forwardHeaders,
    redirect: 'manual',
  };
  if (method === 'POST') {
    init.body = request.body;
  }

  try {
    const upstreamRes = await fetch(upstreamUrl, init);
    const resHeaders = new Headers();
    const contentType = upstreamRes.headers.get('content-type');
    if (contentType) resHeaders.set('content-type', contentType);
    resHeaders.set('cache-control', 'no-store');

    return new Response(method === 'HEAD' ? null : upstreamRes.body, {
      status: upstreamRes.status,
      headers: resHeaders,
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: 'upstream_unreachable' }), {
      status: 502,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    });
  }
}
