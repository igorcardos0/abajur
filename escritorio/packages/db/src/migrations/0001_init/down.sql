-- 0001_init (down): removes everything created by up.sql, children before parents (indexes go with their tables).
-- Destroys the stored history. Copy the database file before rolling back (docs/dados/modelo.md, backup).
DROP TABLE waves;
DROP TABLE tasks;
DROP TABLE agent_files;
DROP TABLE agent_model_tokens;
DROP TABLE agent_tool_stats;
DROP TABLE agent_metrics;
DROP TABLE session_aggregates;
DROP TABLE replay_snapshots;
DROP TABLE user_actions;
DROP TABLE event_payloads;
DROP TABLE events;
DROP TABLE agents;
DROP TABLE sessions;
DROP TABLE projects;
DROP TABLE redact_versions;
