-- AI Observability events table (tracks latency, token usage, schema validation & fallbacks)
CREATE TABLE IF NOT EXISTS ai_events (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  request_id         CHAR(36)        NOT NULL,
  user_id            INT UNSIGNED    NULL,
  feature            VARCHAR(64)     NOT NULL,
  provider           VARCHAR(64)     NULL,
  model              VARCHAR(128)    NULL,
  latency_ms         INT UNSIGNED    NOT NULL DEFAULT 0,
  prompt_tokens      INT UNSIGNED    NULL,
  completion_tokens  INT UNSIGNED    NULL,
  schema_valid       TINYINT(1)      NOT NULL DEFAULT 1,
  fallback_triggered TINYINT(1)      NOT NULL DEFAULT 0,
  error_reason       VARCHAR(128)    NULL,
  created_at         TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ai_events_req (request_id),
  KEY idx_ai_events_feature_time (feature, created_at),
  CONSTRAINT fk_ai_events_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
);
