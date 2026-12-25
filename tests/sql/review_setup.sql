-- Disposable database only: the slice of Supabase Auth the review autopilot reads.
CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY, email text);
