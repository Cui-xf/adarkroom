/**
 * Cloudflare Worker API for A Dark Room.
 *
 * Static files are served from the assets binding. Only /api/* is handled
 * here. Accounts are just names: no passwords, no auth checks.
 */
const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store'
};

let schemaPromise = null;

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: JSON_HEADERS
  });
}

function error(message, status, extra) {
  const body = { error: message };
  if (extra) {
    for (const key in extra) {
      body[key] = extra[key];
    }
  }
  return json(body, status);
}

function ensureSchema(env) {
  if (!schemaPromise) {
    schemaPromise = env.DB.prepare(
      'CREATE TABLE IF NOT EXISTS accounts (' +
      'name TEXT PRIMARY KEY, ' +
      'save TEXT, ' +
      'created_at INTEGER NOT NULL, ' +
      'updated_at INTEGER NOT NULL' +
      ')'
    ).run().catch(function(err) {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

function cleanName(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim();
}

function rowToAccount(row) {
  return {
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    hasSave: Boolean(row.hasSave)
  };
}

async function handleAccounts(request, env, url) {
  if (request.method === 'GET') {
    const result = await env.DB.prepare(
      'SELECT name, created_at, updated_at, (save IS NOT NULL) AS hasSave ' +
      'FROM accounts ORDER BY created_at ASC, name ASC'
    ).all();
    return json({
      accounts: (result.results || []).map(rowToAccount)
    });
  }

  if (request.method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch (e) {
      return error('invalid_json', 400);
    }
    const name = cleanName(body && body.name);
    if (!name) {
      return error('account_name_required', 400);
    }

    const now = Date.now();
    const insert = await env.DB.prepare(
      'INSERT OR IGNORE INTO accounts (name, save, created_at, updated_at) ' +
      'VALUES (?, NULL, ?, ?)'
    ).bind(name, now, now).run();
    const row = await env.DB.prepare(
      'SELECT name, created_at, updated_at, (save IS NOT NULL) AS hasSave ' +
      'FROM accounts WHERE name = ?'
    ).bind(name).first();
    return json({
      account: rowToAccount(row),
      created: insert.meta && insert.meta.changes > 0
    });
  }

  if (request.method === 'DELETE') {
    const name = cleanName(url.searchParams.get('name'));
    if (!name) {
      return error('account_name_required', 400);
    }
    const result = await env.DB.prepare(
      'DELETE FROM accounts WHERE name = ?'
    ).bind(name).run();
    return json({
      ok: true,
      deleted: Boolean(result.meta && result.meta.changes > 0)
    });
  }

  return error('method_not_allowed', 405);
}

async function handleSave(request, env, url) {
  const name = cleanName(url.searchParams.get('name'));
  if (!name) {
    return error('account_name_required', 400);
  }

  if (request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT save, updated_at FROM accounts WHERE name = ?'
    ).bind(name).first();
    if (!row) {
      return error('account_not_found', 404);
    }
    return json({
      name: name,
      save: row.save === undefined ? null : row.save,
      updatedAt: row.updated_at
    });
  }

  if (request.method === 'PUT' || request.method === 'POST') {
    const text = await request.text();
    if (!text) {
      return error('save_required', 400);
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return error('invalid_save', 400);
    }
    if (!parsed || typeof parsed !== 'object') {
      return error('invalid_save', 400);
    }

    const now = Date.now();
    const result = await env.DB.prepare(
      'UPDATE accounts SET save = ?, updated_at = ? WHERE name = ?'
    ).bind(JSON.stringify(parsed), now, name).run();
    if (!result.meta || !result.meta.changes) {
      return error('account_not_found', 404);
    }
    return json({ ok: true, updatedAt: now });
  }

  if (request.method === 'DELETE') {
    const now = Date.now();
    const result = await env.DB.prepare(
      'UPDATE accounts SET save = NULL, updated_at = ? WHERE name = ?'
    ).bind(now, name).run();
    if (!result.meta || !result.meta.changes) {
      return error('account_not_found', 404);
    }
    return json({ ok: true, updatedAt: now });
  }

  return error('method_not_allowed', 405);
}

async function handleApi(request, env, url) {
  if (url.pathname === '/api/health' && request.method === 'GET') {
    await ensureSchema(env);
    return json({ ok: true });
  }
  if (url.pathname === '/api/accounts') {
    await ensureSchema(env);
    return handleAccounts(request, env, url);
  }
  if (url.pathname === '/api/save') {
    await ensureSchema(env);
    return handleSave(request, env, url);
  }
  return error('not_found', 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.indexOf('/api/') === 0) {
      try {
        return await handleApi(request, env, url);
      } catch (err) {
        console.error('API error', err);
        return error('server_error', 500);
      }
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  }
};
