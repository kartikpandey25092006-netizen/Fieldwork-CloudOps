CREATE TABLE IF NOT EXISTS likes (
  cognito_sub TEXT NOT NULL REFERENCES customer_profiles(cognito_sub) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (cognito_sub, product_id)
);
