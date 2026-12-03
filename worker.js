/**
 * A Dark Room — Cloudflare Worker
 *
 * - 托管静态游戏资源（Workers Static Assets）
 * - /api/save 提供云端存档读写，存档保存在 D1
 * - 使用匿名 UUID Cookie 作为玩家标识（HttpOnly，不在浏览器保存存档内容）
 */

const COOKIE_NAME = 'adr_pid';
const MAX_SAVE_BYTES = 4 * 1024 * 1024;
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365 * 2;

function jsonResponse(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(headers || {})
    }
  });
}

function readCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  const match = raw.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return match ? decodeURIComponent(match[1]) : null;
}

function isValidPlayerId(id) {
  return typeof id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function playerCookie(id) {
  return `${COOKIE_NAME}=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`;
}

async function handleSaveApi(request, env) {
  const method = request.method.toUpperCase();

  let playerId = readCookie(request, COOKIE_NAME);
  let setCookie = null;
  if (!isValidPlayerId(playerId)) {
    playerId = crypto.randomUUID();
    setCookie = playerCookie(playerId);
  }

  const extraHeaders = setCookie ? { 'Set-Cookie': setCookie } : undefined;

  if (method === 'GET') {
    const row = await env.DB
      .prepare('SELECT data FROM saves WHERE player_id = ?')
      .bind(playerId)
      .first();
    return jsonResponse({ save: row ? row.data : null }, 200, extraHeaders);
  }

  if (method === 'PUT' || method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch (e) {
      return jsonResponse({ error: 'invalid json' }, 400, extraHeaders);
    }
    if (!body || typeof body.save !== 'string') {
      return jsonResponse({ error: 'missing save' }, 400, extraHeaders);
    }
    if (body.save.length > MAX_SAVE_BYTES) {
      return jsonResponse({ error: 'save too large' }, 413, extraHeaders);
    }
    await env.DB
      .prepare(
        'INSERT INTO saves (player_id, data, updated_at) VALUES (?, ?, ?) ' +
        'ON CONFLICT(player_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'
      )
      .bind(playerId, body.save, Date.now())
      .run();
    return jsonResponse({ ok: true }, 200, extraHeaders);
  }

  if (method === 'DELETE') {
    await env.DB
      .prepare('DELETE FROM saves WHERE player_id = ?')
      .bind(playerId)
      .run();
    return jsonResponse({ ok: true }, 200, extraHeaders);
  }

  return jsonResponse({ error: 'method not allowed' }, 405, extraHeaders);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/save') {
      return handleSaveApi(request, env);
    }

    return env.ASSETS.fetch(request);
  }
};
