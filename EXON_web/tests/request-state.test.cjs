const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { Pool } = require('pg');
const ts = require('typescript');

const connectionString = process.env.TEST_POSTGRES_URL;

function loadRequestState(pool) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'util', 'db.ts'), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const testRequire = (name) => {
    if (name === 'pg') return { Pool: class { constructor() { return pool; } } };
    if (name === './constants') return { Constants: {} };
    return require(name);
  };
  new Function('require', 'exports', js)(testRequire, exports);
  return exports;
}

test('database failures do not allow protected requests', async () => {
  const state = loadRequestState({ query: async () => { throw new Error('database unavailable'); } });
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(state.checkRateLimit('ip:test', 600, 3), state.RequestStateError);
    await assert.rejects(state.consumeTokenNonce('nonce', 123), state.RequestStateError);
    await assert.rejects(state.incrementPageView('test'), state.RequestStateError);
  } finally {
    console.error = originalError;
  }
});

test('PostgreSQL request state', { skip: !connectionString }, async (t) => {
  const schema = `request_state_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = new Pool({ connectionString });
  let pool;
  let created = false;

  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    created = true;
    pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    await pool.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
    const state = loadRequestState(pool);

    await t.test('limits concurrent requests independently per key and window', async () => {
      const { rows } = await pool.query(
        'SELECT 600 - mod(floor(extract(epoch FROM statement_timestamp()))::bigint, 600) AS remaining'
      );
      if (Number(rows[0].remaining) < 10) {
        await new Promise((resolve) => setTimeout(resolve, (Number(rows[0].remaining) + 1) * 1000));
      }

      const results = await Promise.all(
        Array.from({ length: 20 }, () => state.checkRateLimit('token:ip:test', 600, 3))
      );
      assert.equal(results.filter((result) => !result.limited).length, 3);
      assert.ok(results.filter((result) => result.limited).every(
        (result) => result.retryAfter >= 1 && result.retryAfter <= 600
      ));
      assert.deepEqual(await state.checkRateLimit('ip:test', 600, 3), { limited: false });

      await pool.query('UPDATE rate_limit_windows SET bucket = bucket - 1');
      assert.deepEqual(await state.checkRateLimit('token:ip:test', 600, 3), { limited: false });
    });

    await t.test('consumes each nonce only once, including under concurrency', async () => {
      const expiry = Math.floor(Date.now() / 1000) + 30;
      const results = await Promise.all(
        Array.from({ length: 20 }, () => state.consumeTokenNonce('nonce', expiry))
      );
      assert.equal(results.filter(Boolean).length, 1);
      assert.equal(await state.consumeTokenNonce('nonce', expiry), false);
      const { rows } = await pool.query(
        "SELECT extract(epoch FROM expires_at)::bigint AS expiry FROM used_token_nonces WHERE nonce = 'nonce'"
      );
      assert.equal(Number(rows[0].expiry), expiry + 60);
    });

    await t.test('increments page views atomically', async () => {
      await Promise.all(Array.from({ length: 20 }, () => state.incrementPageView('test')));
      const { rows } = await pool.query("SELECT views FROM page_views WHERE slug = 'test'");
      assert.equal(Number(rows[0].views), 20);
    });
  } finally {
    if (pool) await pool.end();
    if (created) await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
