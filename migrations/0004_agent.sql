CREATE TABLE IF NOT EXISTS agent_runs(id TEXT NOT NULL, biz TEXT NOT NULL, member TEXT, channel TEXT NOT NULL, thread TEXT, conv TEXT, q TEXT NOT NULL, answer TEXT, status TEXT NOT NULL, reads TEXT, tin INTEGER NOT NULL DEFAULT 0, tout INTEGER NOT NULL DEFAULT 0, err TEXT, ms INTEGER, at TEXT NOT NULL, PRIMARY KEY(biz, id));
CREATE INDEX IF NOT EXISTS agent_runs_at ON agent_runs(biz, at);
CREATE INDEX IF NOT EXISTS agent_runs_thread ON agent_runs(biz, thread, at);
CREATE TABLE IF NOT EXISTS chat(id TEXT PRIMARY KEY, biz TEXT NOT NULL, thread TEXT NOT NULL, dir TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, tpl TEXT, by TEXT, state TEXT NOT NULL, err TEXT, ref TEXT, claim TEXT, at TEXT NOT NULL, upd TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS chat_ref ON chat(biz, ref);
CREATE INDEX IF NOT EXISTS chat_thread ON chat(biz, thread, at);
CREATE INDEX IF NOT EXISTS chat_at ON chat(biz, at);
CREATE INDEX IF NOT EXISTS chat_state ON chat(biz, state);
CREATE TABLE IF NOT EXISTS wa_codes(code TEXT PRIMARY KEY, biz TEXT NOT NULL, member TEXT NOT NULL, until TEXT NOT NULL);
