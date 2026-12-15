-- Run once against an existing installation after taking a verified backup.
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE deposits ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE ledger ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE payment_methods ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'SA';
ALTER TABLE payment_methods ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'SAR';
CREATE TABLE IF NOT EXISTS wallets (
 user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 currency TEXT NOT NULL CHECK(currency IN ('SAR','YER','USD')),
 balance NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK(balance>=0),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(user_id,currency));
-- Only recognized dialing codes are converted. Unknown countries retain USD and are not silently reassigned.
UPDATE users SET country=CASE WHEN country IN ('966','+966') THEN 'SA' WHEN country IN ('967','+967') THEN 'YE' ELSE country END;
UPDATE users SET currency=CASE WHEN country='SA' THEN 'SAR' WHEN country='YE' THEN 'YER' ELSE 'USD' END;
INSERT INTO wallets(user_id,currency,balance) SELECT id,currency,balance FROM users ON CONFLICT(user_id,currency) DO NOTHING;
UPDATE ledger l SET currency=u.currency FROM users u WHERE u.id=l.user_id;
-- Convert legacy country-price keys from dialing codes to ISO market codes.
INSERT INTO country_prices(product_id,country,price) SELECT product_id,'SA',price FROM country_prices WHERE country IN ('966','+966') ON CONFLICT(product_id,country) DO UPDATE SET price=EXCLUDED.price;
DELETE FROM country_prices WHERE country IN ('966','+966');
INSERT INTO country_prices(product_id,country,price) SELECT product_id,'YE',price FROM country_prices WHERE country IN ('967','+967') ON CONFLICT(product_id,country) DO UPDATE SET price=EXCLUDED.price;
DELETE FROM country_prices WHERE country IN ('967','+967');
-- Existing payment methods must be re-reviewed and re-created per market/currency.
UPDATE payment_methods SET active=false;
UPDATE orders o SET currency=u.currency FROM users u WHERE u.id=o.user_id;
UPDATE deposits d SET currency=u.currency FROM users u WHERE u.id=d.user_id;
COMMIT;
