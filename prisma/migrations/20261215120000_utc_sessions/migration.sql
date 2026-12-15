-- Every connection to this database uses UTC. Timestamps are stored as absolute instants either
-- way, but Prisma's PostgreSQL driver adapter (used on Cloudflare Workers) sends times without a
-- zone, so the database would otherwise read them in its own default zone. New connections pick
-- this up; it needs the database owner, which runs migrations.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET "TimeZone" TO %L', current_database(), 'UTC');
END
$$;
