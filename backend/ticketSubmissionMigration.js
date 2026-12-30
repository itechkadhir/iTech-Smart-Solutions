// Run after ticket_identities is installed. Historical tickets need no backfill.
export async function installTicketSubmissions(db, database, user) {
  const [[row]] = await db.query('SELECT DATABASE() AS name')
  if (row.name !== database) throw Error('Unexpected ticket submission database')
  await db.query(`CREATE TABLE IF NOT EXISTS ticket_submissions (
    submissionId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    requestHash BINARY(32) NOT NULL,
    agreementHash BINARY(32),
    ticketKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,
    FOREIGN KEY (ticketKey) REFERENCES ticket_identities(ticketKey) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
  await db.query("GRANT SELECT, INSERT, UPDATE (ticketKey) ON ??.ticket_submissions TO ?@'127.0.0.1'",
    [database, user])
}
