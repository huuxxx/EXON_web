# Database Setup for Score Submission Logging

This guide covers PostgreSQL tables for request state, logging, and Steam ID banning.

## 1. Create the database tables

Run the SQL schema to create tables and indexes before deploying the application. It is
safe to run against an existing database; existing tables and rows are retained:

```bash
psql -h "$POSTGRES_HOST" -p "$POSTGRES_PORT" -U "$POSTGRES_USER" -d "$POSTGRES_DATABASE" -f db/schema.sql
```

Or manually execute the contents of `db/schema.sql` in your Postgres client.

## 2. Environment variables

Configure these variables for the application in:

- `.env` (local development)
- Netlify environment variables (production)

`POSTGRES_HOST`, `POSTGRES_PORT` (defaults to `5432`), `POSTGRES_DATABASE`,
`POSTGRES_USER`, and `POSTGRES_PASSWORD`. The application connects with SSL.
For `psql`, supply the password interactively or via its standard `PGPASSWORD`
environment variable.

## 3. How it works

### Request flow:

1. **Ban check** — Queries `banned_steam_ids` table for the Steam ID
2. **Rate limit check** — PostgreSQL enforces 3 requests per fixed 10-minute window,
   separately for IPs and Steam IDs and for token requests and score submissions
3. **Logging** — All requests are logged to `request_logs` (async, non-blocking)
4. **Steam API call** — If allowed, submits score to Steam

The score endpoint atomically records each used token nonce until 60 seconds after
the token expires. A database failure in rate limiting or nonce consumption returns
HTTP 503 rather than allowing an unprotected request. The page-view endpoint also
stores its counters in PostgreSQL and runs in the Node.js runtime.

### Tables:

#### `request_logs`

Stores all submission attempts with:

- `timestamp`, `ip_address`, `steam_id`, `score`
- `rate_limited` (boolean) — was this request blocked by rate limiter?
- `success` (boolean) — did Steam API accept the submission?

#### `banned_steam_ids`

Stores banned Steam IDs with:

- `steam_id` (unique), `reason`, `banned_at`

#### Request state

- `rate_limit_windows`: hashed limiter keys, fixed-window counters, and expiry.
- `used_token_nonces`: consumed nonces and expiry.
- `page_views`: persistent page-view counters by slug.

Existing Redis page-view totals are not copied automatically. Export and import them
before removing Upstash if historical totals are needed. Rate-limit counters start
empty after deployment; tokens consumed before deployment will not be in PostgreSQL.
To avoid accepting an already-used token during cutover, pause token issuance and
score submissions, drain in-flight requests, and wait at least 31 seconds after the
last token was issued before switching all traffic.

## 4. Finding and banning attackers

Use the example queries in `db/queries.sql`:

```sql
-- Find Steam IDs hitting rate limits repeatedly
SELECT steam_id, COUNT(*) as violations
FROM request_logs
WHERE rate_limited = true AND steam_id IS NOT NULL
GROUP BY steam_id
HAVING COUNT(*) >= 10
ORDER BY violations DESC;
```

**To ban a Steam ID:**

```sql
INSERT INTO banned_steam_ids (steam_id, reason)
VALUES ('76561198012345678', 'Repeated rate-limit violations');
```

**To unban:**

```sql
DELETE FROM banned_steam_ids WHERE steam_id = '76561198012345678';
```

## 5. Maintenance

### Clean up expired request state (required)

Set up a scheduled database job or external scheduled task to run these statements
regularly (for example, hourly). Expired rows are not deleted automatically:

```sql
DELETE FROM rate_limit_windows WHERE expires_at < NOW();
DELETE FROM used_token_nonces WHERE expires_at < NOW();
```

Keep the expiry indexes and monitor table size and database connections as traffic grows.

### Test request state

Run `node --test tests/request-state.test.cjs`. To include the PostgreSQL concurrency
tests, set `TEST_POSTGRES_URL` to a disposable test database whose user can create
and drop schemas; the tests create and remove an isolated schema.

### Clean up old logs (optional)

To save DB space, periodically delete logs older than 90 days:

```sql
DELETE FROM request_logs WHERE timestamp < NOW() - INTERVAL '90 days';
```

Or set up a cron job / scheduled task.

### Monitor performance

- Add additional indexes if queries are slow
- Consider partitioning `request_logs` by timestamp for large datasets
- Monitor connection pool usage in serverless logs

## 6. IP banning (via Netlify)

For persistent attackers, ban their IP at the Netlify level:

1. Go to Netlify dashboard → Site settings → Build & deploy → Post processing
2. Add IP blocking rules or use Netlify Edge Functions

Steam ID bans are handled in the app (Postgres table), IP bans should be done at the edge/CDN layer.
