/**
 * A Dark Room — Cloudflare Worker
 *
 * - 托管静态游戏资源（Workers Static Assets）
 * - /api/session  当前登录账号
 * - /api/login    输入账号名登录（首次使用自动创建），存档按账号隔离
 * - /api/logout   退出登录
 * - /api/adopt-legacy  把本机旧匿名存档并入当前账号（需用户确认）
 * - /api/save     读写当前账号的存档（D1）
 *
 * 登录态使用 HttpOnly Cookie 中的随机 session token；存档内容不保存在浏览器。
 */

const SESSION_COOKIE = 'adr_sid';
const LEGACY_COOKIE = 'adr_pid';
const ACCOUNT_SAVE_PREFIX = 'acct:';
const SESSION_MAX_AGE = 60 * 60 * 24 * 365 * 2;
const MAX_SAVE_BYTES = 4 * 1024 * 1024;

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

function isValidLegacyId(id) {
  return typeof id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function normalizeAccount(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const name = value.trim().toLowerCase();
  if (!name || name.length > 64) {
    return null;
  }
  // 拒绝控制字符
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    return null;
  }
  return name;
}

function cookieSecure(request) {
  return new URL(request.url).protocol === 'https:' ? '; Secure' : '';
}

function sessionCookie(token, request) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly${cookieSecure(request)}; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}`;
}

function clearSessionCookie(request) {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly${cookieSecure(request)}; SameSite=Lax; Max-Age=0`;
}

async function getSession(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) {
    return null;
  }
  const row = await env.DB
    .prepare('SELECT account FROM sessions WHERE token = ?')
    .bind(token)
    .first();
  return row ? { token: token, account: row.account } : null;
}

async function handleSession(request, env) {
  const session = await getSession(request, env);
  return jsonResponse({ account: session ? session.account : null });
}

async function readLegacySave(request, env) {
  const legacyId = readCookie(request, LEGACY_COOKIE);
  if (!isValidLegacyId(legacyId)) {
    return null;
  }
  return env.DB
    .prepare('SELECT data, updated_at FROM saves WHERE player_id = ?')
    .bind(legacyId)
    .first();
}

async function handleLogin(request, env) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'method not allowed' }, 405);
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonResponse({ error: 'invalid json' }, 400);
  }

  const account = normalizeAccount(body && body.account);
  if (!account) {
    return jsonResponse({ error: 'invalid account' }, 400);
  }

  await env.DB
    .prepare('INSERT OR IGNORE INTO accounts (name, created_at) VALUES (?, ?)')
    .bind(account, Date.now())
    .run();

  const accountKey = ACCOUNT_SAVE_PREFIX + account;
  const accountSave = await env.DB
    .prepare('SELECT updated_at FROM saves WHERE player_id = ?')
    .bind(accountKey)
    .first();
  const legacySave = await readLegacySave(request, env);

  let legacyAvailable = false;
  if (legacySave && !accountSave) {
    // 账号下还没有存档：非破坏性地把本机旧匿名存档复制过来
    await env.DB
      .prepare('INSERT OR IGNORE INTO saves (player_id, data, updated_at) VALUES (?, ?, ?)')
      .bind(accountKey, legacySave.data, legacySave.updated_at)
      .run();
  } else if (legacySave && accountSave && legacySave.updated_at > accountSave.updated_at) {
    // 本机旧档比账号存档更新：交给用户选择，避免误覆盖
    legacyAvailable = true;
  }

  const token = crypto.randomUUID();
  await env.DB
    .prepare('INSERT INTO sessions (token, account, created_at) VALUES (?, ?, ?)')
    .bind(token, account, Date.now())
    .run();

  return jsonResponse({ account: account, legacyAvailable: legacyAvailable }, 200, {
    'Set-Cookie': sessionCookie(token, request)
  });
}

async function handleLogout(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) {
    await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
  }
  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(request) });
}

async function handleAdoptLegacy(request, env) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'method not allowed' }, 405);
  }
  const session = await getSession(request, env);
  if (!session) {
    return jsonResponse({ error: 'not logged in' }, 401);
  }
  const legacySave = await readLegacySave(request, env);
  if (!legacySave) {
    return jsonResponse({ error: 'no legacy save' }, 404);
  }
  const accountKey = ACCOUNT_SAVE_PREFIX + session.account;
  await env.DB
    .prepare(
      'INSERT INTO saves (player_id, data, updated_at) VALUES (?, ?, ?) ' +
      'ON CONFLICT(player_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'
    )
    .bind(accountKey, legacySave.data, legacySave.updated_at)
    .run();
  return jsonResponse({ ok: true });
}

async function handleSaveApi(request, env) {
  const session = await getSession(request, env);
  if (!session) {
    return jsonResponse({ error: 'not logged in' }, 401);
  }

  const playerId = ACCOUNT_SAVE_PREFIX + session.account;
  const method = request.method.toUpperCase();

  if (method === 'GET') {
    const row = await env.DB
      .prepare('SELECT data FROM saves WHERE player_id = ?')
      .bind(playerId)
      .first();
    return jsonResponse({ save: row ? row.data : null });
  }

  if (method === 'PUT' || method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch (e) {
      return jsonResponse({ error: 'invalid json' }, 400);
    }
    if (!body || typeof body.save !== 'string') {
      return jsonResponse({ error: 'missing save' }, 400);
    }
    if (body.save.length > MAX_SAVE_BYTES) {
      return jsonResponse({ error: 'save too large' }, 413);
    }
    await env.DB
      .prepare(
        'INSERT INTO saves (player_id, data, updated_at) VALUES (?, ?, ?) ' +
        'ON CONFLICT(player_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'
      )
      .bind(playerId, body.save, Date.now())
      .run();
    return jsonResponse({ ok: true });
  }

  if (method === 'DELETE') {
    await env.DB
      .prepare('DELETE FROM saves WHERE player_id = ?')
      .bind(playerId)
      .run();
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: 'method not allowed' }, 405);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    switch (url.pathname) {
      case '/api/session':
        return handleSession(request, env);
      case '/api/login':
        return handleLogin(request, env);
      case '/api/logout':
        return handleLogout(request, env);
      case '/api/adopt-legacy':
        return handleAdoptLegacy(request, env);
      case '/api/save':
        return handleSaveApi(request, env);
      default:
        return env.ASSETS.fetch(request);
    }
  }
};
