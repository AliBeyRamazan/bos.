// The statistics normalise the same few hundred names (subjects, lesson kinds) hundreds of
// thousands of times a request; each distinct text is normalised once and remembered.
export function memoText<T>(normalize: (text: string) => T) {
  const cache = new Map<string, T>();
  return (value: unknown): T => {
    const text = typeof value === 'string' ? value : String(value ?? '');
    let result = cache.get(text);
    if (result === undefined && !cache.has(text)) {
      result = normalize(text);
      if (cache.size > 50_000) cache.clear();
      cache.set(text, result);
    }
    return result as T;
  };
}
