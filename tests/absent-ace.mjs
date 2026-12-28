// Only preloaded for the fake Tela bridge tests. Keep the developer's
// personal ACE process entirely outside this isolated server.
process.env.SHOTWEAVE_ACEMUSIC = 'disabled-for-fixture'
const request = globalThis.fetch
globalThis.fetch = async (url, options) => {
  const target = new URL(url instanceof Request ? url.url : url)
  if (target.origin === 'http://127.0.0.1:23765') {
    if (target.pathname !== '/api/identity') throw Error('Unexpected ACE request in a bridge-only test')
    throw new TypeError('Unavailable in fixture', { cause: { code: 'ECONNREFUSED' } })
  }
  return request(url, options)
}
