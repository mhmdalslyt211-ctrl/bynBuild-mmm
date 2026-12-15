CREATE TABLE IF NOT EXISTS users(
 id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, phone TEXT UNIQUE NOT NULL, country TEXT NOT NULL DEFAULT '',
 pass_hash TEXT NOT NULL, email_verified BOOLEAN NOT NULL DEFAULT false, phone_verified BOOLEAN NOT NULL DEFAULT false,
 wa_consent BOOLEAN NOT NULL DEFAULT false, role TEXT NOT NULL DEFAULT 'user' CHECK(role IN('user','staff','admin')),
 perms TEXT[] NOT NULL DEFAULT '{}', currency TEXT NOT NULL DEFAULT 'USD' CHECK(currency IN('SAR','YER','USD')), balance NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK(balance>=0),
 blocked BOOLEAN NOT NULL DEFAULT false, failed_logins INT NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ,
 pending_email TEXT, pending_phone TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS otps(
 id BIGSERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, channel TEXT NOT NULL,
 purpose TEXT NOT NULL, target TEXT NOT NULL, code_hash TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
 attempts INT NOT NULL DEFAULT 0, used BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS otps_u ON otps(user_id,channel,id);

CREATE TABLE IF NOT EXISTS message_log(
 id BIGSERIAL PRIMARY KEY, user_id INT, channel TEXT, target TEXT, status TEXT, error TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS sessions(
 jti TEXT PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 revoked BOOLEAN NOT NULL DEFAULT false, expires_at TIMESTAMPTZ NOT NULL);

CREATE TABLE IF NOT EXISTS games(
 id SERIAL PRIMARY KEY, name TEXT NOT NULL, image_url TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '',
 description TEXT NOT NULL DEFAULT '', sort INT NOT NULL DEFAULT 0, active BOOLEAN NOT NULL DEFAULT true);

CREATE TABLE IF NOT EXISTS suppliers(
 id SERIAL PRIMARY KEY, name TEXT NOT NULL, base_url TEXT NOT NULL, api_key_enc TEXT NOT NULL DEFAULT '',
 active BOOLEAN NOT NULL DEFAULT true);

CREATE TABLE IF NOT EXISTS products(
 id SERIAL PRIMARY KEY, game_id INT NOT NULL REFERENCES games(id), name TEXT NOT NULL,
 cost_price NUMERIC(14,2) NOT NULL DEFAULT 0, sell_price NUMERIC(14,2) NOT NULL CHECK(sell_price>0),
 fee_percent NUMERIC(6,2) NOT NULL DEFAULT 0, supplier_id INT REFERENCES suppliers(id),
 supplier_sku TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT true);

CREATE TABLE IF NOT EXISTS country_prices(
 product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE, country TEXT NOT NULL,
 price NUMERIC(14,2) NOT NULL CHECK(price>0), PRIMARY KEY(product_id,country));

CREATE TABLE IF NOT EXISTS orders(
 id BIGSERIAL PRIMARY KEY, ref TEXT UNIQUE NOT NULL, user_id INT NOT NULL REFERENCES users(id),
 product_id INT NOT NULL REFERENCES products(id), player_id TEXT NOT NULL,
 price NUMERIC(14,2) NOT NULL, cost NUMERIC(14,2) NOT NULL, fee NUMERIC(14,2) NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','processing','completed','failed')),
 currency TEXT NOT NULL DEFAULT 'USD' CHECK(currency IN('SAR','YER','USD')), supplier_id INT REFERENCES suppliers(id), idem_key TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(user_id,idem_key));

CREATE TABLE IF NOT EXISTS payment_methods(
 id SERIAL PRIMARY KEY, name TEXT NOT NULL, details TEXT NOT NULL DEFAULT '',
 fee_percent NUMERIC(6,2) NOT NULL DEFAULT 0, country TEXT NOT NULL DEFAULT 'SA' CHECK(country IN('SA','YE')), currency TEXT NOT NULL DEFAULT 'SAR' CHECK(currency IN('SAR','YER')), active BOOLEAN NOT NULL DEFAULT true);

CREATE TABLE IF NOT EXISTS deposits(
 id BIGSERIAL PRIMARY KEY, ref TEXT UNIQUE NOT NULL, user_id INT NOT NULL REFERENCES users(id),
 method_id INT NOT NULL REFERENCES payment_methods(id), amount NUMERIC(14,2) NOT NULL CHECK(amount>0),
 fee NUMERIC(14,2) NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'USD' CHECK(currency IN('SAR','YER','USD')), reference_no TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected')),
 admin_id INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(method_id,reference_no));

CREATE TABLE IF NOT EXISTS wallets(
 user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, currency TEXT NOT NULL CHECK(currency IN('SAR','YER','USD')),
 balance NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK(balance>=0), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,currency));

CREATE TABLE IF NOT EXISTS ledger(
 id BIGSERIAL PRIMARY KEY, ref TEXT UNIQUE NOT NULL, user_id INT NOT NULL REFERENCES users(id),
 type TEXT NOT NULL CHECK(type IN('deposit','purchase','refund','adjust')),
 amount NUMERIC(14,2) NOT NULL, balance_after NUMERIC(14,2) NOT NULL, currency TEXT NOT NULL DEFAULT 'USD' CHECK(currency IN('SAR','YER','USD')),
 order_id BIGINT, deposit_id BIGINT, note TEXT NOT NULL DEFAULT '', idem_key TEXT UNIQUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS ledger_u ON ledger(user_id,id);

CREATE OR REPLACE FUNCTION ledger_lock() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'ledger is append-only'; END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS ledger_immutable ON ledger;
CREATE TRIGGER ledger_immutable BEFORE UPDATE OR DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION ledger_lock();

CREATE TABLE IF NOT EXISTS tickets(
 id SERIAL PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id), subject TEXT NOT NULL, message TEXT NOT NULL,
 reply TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', created_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS notifications(
 id BIGSERIAL PRIMARY KEY, user_id INT REFERENCES users(id), title TEXT NOT NULL, body TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS audit(
 id BIGSERIAL PRIMARY KEY, admin_id INT, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
 created_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
