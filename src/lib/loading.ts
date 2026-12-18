type LoadingListener = () => void

let activeRequests = 0
const listeners = new Set<LoadingListener>()

function notify(): void {
  listeners.forEach((listener) => listener())
}

export function getActiveRequests(): number {
  return activeRequests
}

export function subscribeToLoading(listener: LoadingListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function beginLoadingRequest(): () => void {
  activeRequests += 1
  notify()

  let finished = false
  return () => {
    if (finished) return
    finished = true
    activeRequests -= 1
    notify()
  }
}
