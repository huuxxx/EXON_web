-- Request logging table
CREATE TABLE IF NOT EXISTS request_logs (
    id SERIAL PRIMARY KEY,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ip_address VARCHAR(45) NOT NULL,
    steam_id VARCHAR(255),
    level_name VARCHAR(100),
    difficulty VARCHAR(20),
    score INTEGER,
    rate_limited BOOLEAN NOT NULL DEFAULT FALSE,
    success BOOLEAN NOT NULL DEFAULT FALSE,
    request_result VARCHAR(255)
);

-- Indexes for fast queries
CREATE INDEX IF NOT EXISTS idx_request_logs_timestamp ON request_logs(timestamp);
CREATE INDEX IF NOT EXISTS idx_request_logs_ip ON request_logs(ip_address);
CREATE INDEX IF NOT EXISTS idx_request_logs_steam_id ON request_logs(steam_id);
CREATE INDEX IF NOT EXISTS idx_request_logs_rate_limited ON request_logs(rate_limited);
CREATE INDEX IF NOT EXISTS idx_request_logs_request_result ON request_logs(request_result);
CREATE INDEX IF NOT EXISTS idx_request_logs_difficulty ON request_logs(difficulty);
CREATE INDEX IF NOT EXISTS idx_request_logs_level_name ON request_logs(level_name);

-- Banned Steam IDs table
CREATE TABLE IF NOT EXISTS banned_steam_ids (
    id SERIAL PRIMARY KEY,
    steam_id VARCHAR(255) UNIQUE NOT NULL,
    reason TEXT,
    banned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for fast ban lookups
CREATE INDEX IF NOT EXISTS idx_banned_steam_ids_steam_id ON banned_steam_ids(steam_id);

-- Optional: Add a composite index for common queries
CREATE INDEX IF NOT EXISTS idx_request_logs_steam_rate ON request_logs(steam_id, rate_limited);

-- Fixed-window counters for token and score requests
CREATE TABLE IF NOT EXISTS rate_limit_windows (
    key_hash CHAR(64) NOT NULL,
    bucket BIGINT NOT NULL,
    request_count INTEGER NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (key_hash, bucket)
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_windows_expires_at ON rate_limit_windows(expires_at);

-- Consumed nonces are retained until after the signed token expires
CREATE TABLE IF NOT EXISTS used_token_nonces (
    nonce TEXT PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_used_token_nonces_expires_at ON used_token_nonces(expires_at);

CREATE TABLE IF NOT EXISTS page_views (
    slug TEXT PRIMARY KEY,
    views BIGINT NOT NULL DEFAULT 0
);
