CREATE TABLE IF NOT EXISTS ticket_email_links (
  ticketId VARCHAR(100) PRIMARY KEY,
  tokenHash BINARY(32) NOT NULL UNIQUE,
  ticketVersion CHAR(32) CHARACTER SET ascii NOT NULL,
  ticketGeneration CHAR(64) CHARACTER SET ascii NOT NULL,
  reviewHash BINARY(32) NOT NULL,
  deadline BIGINT UNSIGNED NOT NULL,
  viewed BOOLEAN NOT NULL DEFAULT FALSE,
  INDEX ix_ticket_link_expiry (deadline),
  FOREIGN KEY (ticketId) REFERENCES tickets(id) ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='itech.ticket-email-links.v1';
