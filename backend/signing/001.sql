CREATE TABLE IF NOT EXISTS service_signature_requests (
  id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
  ticketId VARCHAR(100) COLLATE utf8mb4_unicode_ci,
  version INT UNSIGNED NOT NULL,
  tokenHash BINARY(32) NOT NULL UNIQUE,
  snapshot JSON NOT NULL,
  snapshotHash BINARY(32) NOT NULL,
  originalPdf MEDIUMBLOB NOT NULL,
  pdfHash BINARY(32) NOT NULL,
  anchor JSON NOT NULL,
  createdBy VARCHAR(64) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  viewedAt DATETIME(3),
  revokedAt DATETIME(3),
  correctionAt DATETIME(3),
  reason TEXT,
  signedAt DATETIME(3),
  UNIQUE KEY signature_version (ticketId, version),
  FOREIGN KEY (ticketId) REFERENCES service_reports(ticketId) ON UPDATE CASCADE ON DELETE SET NULL,
  INDEX signature_expiration (expiresAt),
  CHECK (expiresAt > createdAt),
  CHECK ((signedAt IS NOT NULL) + (revokedAt IS NOT NULL) + (correctionAt IS NOT NULL) <= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='itech.signing.v1';

CREATE TABLE IF NOT EXISTS service_signatures (
  requestId CHAR(36) CHARACTER SET ascii PRIMARY KEY,
  customerName VARCHAR(120) NOT NULL,
  remarks TEXT NOT NULL,
  strokes JSON NOT NULL,
  consent TEXT NOT NULL,
  consentVersion INT UNSIGNED NOT NULL,
  consentAt DATETIME(3) NOT NULL,
  signedPdf MEDIUMBLOB NOT NULL,
  signedHash BINARY(32) NOT NULL,
  FOREIGN KEY (requestId) REFERENCES service_signature_requests(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='itech.signing.v1';

CREATE TABLE IF NOT EXISTS service_signature_events (
  eventId BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  requestId CHAR(36) CHARACTER SET ascii NOT NULL,
  eventType ENUM('Generated','Viewed','Signed','Correction Requested','Revoked','Superseded','Email accepted') NOT NULL,
  occurredAt DATETIME(3) NOT NULL,
  actor VARCHAR(64) NOT NULL,
  INDEX signature_events (requestId, eventId),
  FOREIGN KEY (requestId) REFERENCES service_signature_requests(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='itech.signing.v1';
