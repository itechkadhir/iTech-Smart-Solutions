CREATE TABLE IF NOT EXISTS ticket_identities (
  ticketKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY DEFAULT (UUID()),
  ticketId VARCHAR(100) NOT NULL UNIQUE,
  FOREIGN KEY (ticketId) REFERENCES tickets(id) ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS quotation_ticket_links (
  quoteId CHAR(36) CHARACTER SET ascii PRIMARY KEY,
  ticketKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
  issuedId VARCHAR(100),
  ticketDate DATE,
  customer VARCHAR(255),
  matchName VARCHAR(255),
  INDEX ticket_quotes (ticketKey),
  FOREIGN KEY (ticketKey) REFERENCES ticket_identities(ticketKey) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
