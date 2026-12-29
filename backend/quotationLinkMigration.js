import { readFileSync } from 'node:fs'
import { hasEarlierRecords, unmodified } from './quotationLinks.js'

// Never edit issued quotation JSON, timestamps, search text, signatures or revisions.
// A null key records an unmatched or unlinked document, so reusing a number and
// rerunning setup cannot silently associate it with a future ticket.
export async function migrateQuotationLinks(db) {
  const schema = readFileSync(new URL('./quotationLinks.sql', import.meta.url), 'utf8')
  for (const sql of schema.split(';')) if (sql.trim()) await db.query(sql)
  await db.beginTransaction()
  try {
    await db.query(`INSERT INTO ticket_identities (ticketId)
      SELECT t.id FROM tickets t LEFT JOIN ticket_identities i ON i.ticketId=t.id
      WHERE i.ticketKey IS NULL`)
    const earlier = await hasEarlierRecords(db)
    const sources = `SELECT id,
        JSON_UNQUOTE(JSON_EXTRACT(details,'$.name')) AS name,
        JSON_UNQUOTE(JSON_EXTRACT(details,'$.ticketCustomer')) AS customer,
        JSON_UNQUOTE(JSON_EXTRACT(details,'$.ticketDate')) AS ticketDate,
        JSON_EXTRACT(details,'$.ticketId') IS NOT NULL AS explicitLink,
        COALESCE(JSON_UNQUOTE(JSON_EXTRACT(details,'$.ticketId')),
                 JSON_UNQUOTE(JSON_EXTRACT(details,'$.reference'))) AS number
      FROM quotation_records WHERE revision>0` +
      (earlier ? ` UNION ALL SELECT CONCAT('legacy-',id), name, NULL, NULL, 0, reference
        FROM quotations WHERE ${unmodified}` : '')
    await db.query(`INSERT INTO quotation_ticket_links
        (quoteId, ticketKey, issuedId, ticketDate, customer, matchName)
      SELECT q.id, i.ticketKey, IF(CHAR_LENGTH(q.number)<=100,q.number,NULL),
             CASE WHEN q.explicitLink AND q.ticketDate REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
               THEN q.ticketDate ELSE DATE(t.date + INTERVAL 330 MINUTE) END,
             t.customer, IF(t.customer='',t.name,NULL)
        FROM (${sources}) q
        LEFT JOIN quotation_ticket_links l ON l.quoteId=q.id
        LEFT JOIN tickets t ON t.id=q.number AND BINARY t.id=BINARY q.number AND q.number<>''
          AND ((q.explicitLink=1 AND BINARY t.customer=BINARY q.customer AND
                 (t.customer<>'' OR (t.name<>'' AND BINARY t.name=BINARY q.name)))
            OR (q.explicitLink=0 AND t.name<>'' AND BINARY t.name=BINARY q.name))
        LEFT JOIN ticket_identities i ON i.ticketId=t.id
        WHERE l.quoteId IS NULL`)
    await db.commit()
  } catch (error) {
    await db.rollback()
    throw error
  }
}

export async function grantQuotationLinks(db, database, user) {
  await db.query("GRANT SELECT, INSERT ON ??.ticket_identities TO ?@'127.0.0.1'", [database, user])
  await db.query("GRANT SELECT, INSERT, UPDATE ON ??.quotation_ticket_links TO ?@'127.0.0.1'", [database, user])
}
