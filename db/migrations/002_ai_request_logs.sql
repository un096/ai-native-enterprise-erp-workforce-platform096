-- Observability for every LLM call made by the AI features.
-- The raw user message is NOT stored (it can contain health details);
-- only its length is kept.

CREATE TABLE IF NOT EXISTS ai_request_logs (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  request_id        CHAR(36)        NOT NULL,
  user_id           INT UNSIGNED    NULL,
  feature           VARCHAR(64)     NOT NULL,
  provider          VARCHAR(64)     NULL,
  model             VARCHAR(128)    NULL,
  -- success  = valid structured output was produced
  -- fallback = the LLM failed and the user got the manual-form fallback
  status            ENUM('success','fallback') NOT NULL,
  -- timeout | network_error | http_error | rate_limited | empty_response |
  -- invalid_json | schema_validation | not_understood | config_missing
  fallback_reason   VARCHAR(64)     NULL,
  http_status       SMALLINT        NULL,
  latency_ms        INT UNSIGNED    NOT NULL,
  prompt_tokens     INT UNSIGNED    NULL,
  completion_tokens INT UNSIGNED    NULL,
  total_tokens      INT UNSIGNED    NULL,
  validation_errors JSON            NULL,
  input_chars       INT UNSIGNED    NOT NULL DEFAULT 0,
  created_at        TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ai_logs_request (request_id),
  KEY idx_ai_logs_feature_time (feature, created_at),
  KEY idx_ai_logs_status_time (status, created_at),
  CONSTRAINT fk_ai_logs_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
);
