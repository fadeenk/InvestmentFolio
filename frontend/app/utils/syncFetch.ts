/**
 * A `fetch` for the requests of one Sync. A request ends when the Sync stops or after `timeoutMs`,
 * so a service that takes a request and never answers cannot keep the Sync open.
 */
export function createSyncFetch(fetchImpl: typeof fetch, stop: AbortSignal, timeoutMs: number): typeof fetch {
  return (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const request = new AbortController()
      const end = (message: string): void => {
        const reason = new Error(message)
        request.abort(reason)
        reject(reason)
      }
      if (stop.aborted) {
        end('The Sync stopped.')
        return
      }
      // Both stay active after the headers arrive: the body can stop half way too.
      const onStop = (): void => end('The Sync stopped.')
      setTimeout(() => {
        stop.removeEventListener('abort', onStop)
        end('The service did not answer in time.')
      }, timeoutMs)
      stop.addEventListener('abort', onStop, { once: true })
      fetchImpl(input, { ...init, signal: request.signal }).then(resolve, reject)
    })
}
