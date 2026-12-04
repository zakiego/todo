-- Drop every table (app + auth + wrangler's migration ledger) so a following
-- `pnpm db:migrate:local` rebuilds the local D1 from scratch. Local dev only.
-- Tables that reference `user` go before it.
DROP TABLE IF EXISTS mindmaps;
DROP TABLE IF EXISTS focus_sessions;
DROP TABLE IF EXISTS reminder_sends;
DROP TABLE IF EXISTS push_subscriptions;
DROP TABLE IF EXISTS user_prefs;
DROP TABLE IF EXISTS task_links;
DROP TABLE IF EXISTS task_dependencies;
DROP TABLE IF EXISTS task_relations;
DROP TABLE IF EXISTS recurring_rules;
DROP TABLE IF EXISTS task_tags;
DROP TABLE IF EXISTS tags;
DROP TABLE IF EXISTS subtasks;
DROP TABLE IF EXISTS tasks;
DROP TABLE IF EXISTS projects;
DROP TABLE IF EXISTS mcp_tokens;
DROP TABLE IF EXISTS oauth_consent;
DROP TABLE IF EXISTS oauth_access_token;
DROP TABLE IF EXISTS oauth_refresh_token;
DROP TABLE IF EXISTS oauth_client_resource;
DROP TABLE IF EXISTS oauth_resource;
DROP TABLE IF EXISTS oauth_client_assertion;
DROP TABLE IF EXISTS oauth_client;
DROP TABLE IF EXISTS oauth_application;
DROP TABLE IF EXISTS jwks;
DROP TABLE IF EXISTS verification;
DROP TABLE IF EXISTS account;
DROP TABLE IF EXISTS session;
DROP TABLE IF EXISTS "user";
DROP TABLE IF EXISTS d1_migrations;
