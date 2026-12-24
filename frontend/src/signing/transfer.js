const headers = { 'Content-Type': 'application/json', 'X-Signing-Intent': 'staff' }

export async function staff(action, body, options = {}) {
  const sending = action === 'email' || action === 'agreement-email'
  const response = await fetch('/api/signatures/' + action, {
    method: 'POST',
    headers,
    cache: 'no-store',
    body: JSON.stringify(body),
    ...options,
  }).catch(error => {
    if (!sending || options.signal?.aborted) throw error
    throw new Error('Email acceptance is unknown. Check with the customer and wait a minute before resending.')
  })
  if (!response.ok) {
    const result = await response.json().catch(() => null)
    const fallback = action === 'agreement' || action === 'agreement-email'
      ? 'Customer signing is unavailable. Check the signing service.'
      : 'Remote signing is unavailable. Try Sign on Device.'
    if (sending && response.status >= 500 && !response.headers.has('X-Mail-Attempt')) {
      throw new Error('Email acceptance is unknown. Check with the customer and wait a minute before resending.')
    }
    throw Object.assign(new Error(result?.error || fallback), { retryable: response.status >= 500 })
  }
  return response
}

// A single open POST receives the handoff. Blank lines keep the connection
// alive through proxies. Network chunks need not align with JSON messages.
export async function receive(ticketId, signal, onEvent) {
  return receiveStream('generate', { ticketId }, signal, onEvent)
}

export async function receiveStream(action, body, signal, onEvent) {
  const response = await staff(action, body, { signal })
  if (!response.headers.get('content-type')?.startsWith('application/x-ndjson')) {
    throw new Error('The temporary signing service is unavailable.')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read()
      if (done) break
      pending += decoder.decode(value, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop()
      for (const line of lines) {
        if (!line || signal.aborted) continue
        const event = JSON.parse(line)
        if (event.type === 'restart') {
          throw new Error('Signing service restarted. Check ticket history and request a new signature if needed.')
        }
        if (await onEvent(event)) return
      }
    }
    if (!signal.aborted) {
      throw Object.assign(new Error('Signing connection closed. Generate a fresh link.'), { retryable: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

// Only emailed New Ticket drafts opt in. A returning tab may have a stale
// connection, so reattach with the staff-only key, never resend the draft.
export async function receiveAgreement(body, signal, onEvent) {
  if (!body.draft || body.device || body.saveOnEmail) return receiveStream('agreement', body, signal, onEvent)
  let resume
  let approved = false
  let delay = 500
  while (!signal.aborted) {
    const connection = new AbortController()
    const stop = () => connection.abort()
    function reconnect() {
      // Avoid replacing an approval proof while the ticket may be saving.
      if (resume && !approved && !document.hidden) stop()
    }
    signal.addEventListener('abort', stop)
    document.addEventListener('visibilitychange', reconnect)
    window.addEventListener('online', reconnect)
    try {
      await receiveStream('agreement', resume ?? { ...body, resumable: true }, connection.signal, event => {
        if (event.type === 'ready' && event.resume) resume = { id: event.id, resume: event.resume }
        if (event.type === 'approved') approved = true
        return onEvent(event)
      })
      if (!connection.signal.aborted) return
    } catch (error) {
      if (signal.aborted) return
      const interrupted = error.retryable || error instanceof TypeError ||
        error.name === 'AbortError' || error.name === 'NetworkError'
      if (!connection.signal.aborted && (!resume || !interrupted)) throw error
    } finally {
      signal.removeEventListener('abort', stop)
      document.removeEventListener('visibilitychange', reconnect)
      window.removeEventListener('online', reconnect)
    }
    if (signal.aborted || !resume) return
    if (!connection.signal.aborted) {
      await waitForConnection(signal, delay)
      delay = Math.min(15000, delay * 2)
    } else delay = 500
  }
}

function waitForConnection(signal, delay) {
  return new Promise(resolve => {
    const timer = setTimeout(done, delay)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      window.removeEventListener('online', done)
      document.removeEventListener('visibilitychange', done)
      resolve()
    }
    signal.addEventListener('abort', done)
    window.addEventListener('online', done)
    document.addEventListener('visibilitychange', done)
  })
}
