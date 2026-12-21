const headers = { 'Content-Type': 'application/json', 'X-Signing-Intent': 'staff' }

export async function staff(action, body, options = {}) {
  const response = await fetch('/api/signatures/' + action, {
    method: 'POST',
    headers,
    cache: 'no-store',
    body: JSON.stringify(body),
    ...options,
  })
  if (!response.ok) {
    const result = await response.json().catch(() => null)
    const fallback = action === 'agreement' || action === 'agreement-email'
      ? 'Customer signing is unavailable. Check the signing service.'
      : 'Remote signing is unavailable. Try Sign on Device.'
    throw new Error(result?.error || fallback)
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
        if (await onEvent(JSON.parse(line))) return
      }
    }
    if (!signal.aborted)
      throw new Error('Signing connection closed. Generate a fresh link.')
  } finally {
    await reader.cancel().catch(() => {})
  }
}
