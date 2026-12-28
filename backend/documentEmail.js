import { randomUUID } from 'node:crypto'
import { transaction } from './recordVersions.js'
import { agreementRecipient, sendDocument } from './signing/mail.js'

// Keep the exact attachment in memory briefly. Never accept a PDF from the browser.
const lifetime = 15 * 60 * 1000
const maxBytes = 48 * 1024 * 1024

export function registerDocumentEmail(
  app,
  db,
  { check, read },
  { path, saved, pdf, filenameFor, transport, recordSent, label },
) {
  const previews = new Map()
  app.post(path + '/preview', async (req, res) => {
    const { id } = req.params
    const revision = req.body?.revision
    const document = await saved(db, id, revision)
    const content = await pdf(document)
    check(content.length <= 18 * 1024 * 1024, 'This PDF is too large to email.', 413)
    let bytes = content.length
    for (const entry of previews.values()) bytes += entry.content.length
    while (bytes > maxBytes || previews.size >= 32) {
      const oldest = previews.keys().next().value
      bytes -= previews.get(oldest).content.length
      previews.delete(oldest)
    }
    const token = randomUUID()
    const filename = filenameFor(document)
    previews.set(token, {
      id,
      revision,
      content,
      filename,
      source: document.source,
      emailedAt: document.emailedAt,
    })
    setTimeout(() => previews.delete(token), lifetime).unref()
    res.set('X-Preview-Id', token)
    res.set('X-Attachment-Name', filename)
    if (document.emailedAt) res.set('X-Last-Sent', document.emailedAt)
    res.type('application/pdf').send(content)
  })

  app.post(path, async (req, res) => {
    const { id } = req.params
    const { token, revision } = req.body ?? {}
    const preview = previews.get(token)
    check(
      preview && preview.id === id && preview.revision === revision,
      'Preview expired or already used. Reopen the email to check the latest PDF.',
      409,
    )
    const subject = read(req.body, 'subject', 255)
    const text = read(req.body, 'message', 10000)
    check(subject && !/[\r\n\0]/.test(subject) && text, 'Enter a single-line subject and a message.')
    let accepted = false
    try {
      const to = agreementRecipient(req.body.to)
      const cc = req.body.cc ? agreementRecipient(req.body.cc) : ''
      check(to.toLowerCase() !== cc.toLowerCase(), 'Use a different email address for CC.')
      const result = await transaction(db, async (connection) => {
        const document = await saved(connection, id, revision, true)
        check(
          previews.get(token) === preview && document.emailedAt === preview.emailedAt,
          'This document has already been sent. Reopen the email before resending.',
          409,
        )
        const { filename, content } = preview
        check(document.source === preview.source, 'Document changed. Reopen the preview.', 409)
        const delivery = await sendDocument(
          { to, cc, subject, text, filename, content },
          transport(),
          label,
        )
        accepted = true
        previews.delete(token)
        const emailedAt = new Date().toISOString()
        await recordSent?.(connection, id, revision, emailedAt)
        return { ...delivery, emailedAt }
      })
      res.json(result)
    } catch (error) {
      if (accepted)
        check(
          false,
          'Mail accepted, but the send time could not be saved. Check Sent mail before retrying.',
          502,
        )
      if (error.safe) check(false, error.message, error.status)
      throw error
    }
  })
}
