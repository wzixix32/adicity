// Shares in-flight work for identical keys and removes the entry once the task settles.
export function runInFlight<T>(map: Map<string, Promise<T>>, key: string, task: () => Promise<T>): Promise<T> {
  const existing = map.get(key);
  if (existing) return existing;
  const promise = task();
  map.set(key, promise);
  const cleanup = () => {
    if (map.get(key) === promise) map.delete(key);
  };
  void promise.then(cleanup, cleanup);
  return promise;
}
