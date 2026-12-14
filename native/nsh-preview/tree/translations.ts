export async function fetchTreeTranslation(path: string) {
  if (!path.endsWith('.csv')) return fetch(path)
  const response = await fetch(path + '.gz')
  if (!response.ok || !response.body) throw new Error('Translation unavailable')
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip')))
}
