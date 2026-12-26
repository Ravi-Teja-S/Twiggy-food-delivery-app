CREATE TABLE google_routes_usage (
  billing_month date PRIMARY KEY,
  requests integer NOT NULL CHECK (requests > 0)
);
