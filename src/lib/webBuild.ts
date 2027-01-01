const buildId = /^[a-f0-9]{16}$/

export function currentBuild() {
  const value = document.querySelector<HTMLMetaElement>('meta[name="dn-build"]')?.content
  return value && buildId.test(value) ? value : ''
}

// Read the public manifest without disclosing the session or the current URL.
// A redirect, HTML fallback or malformed response is not a release.
export async function fetchBuild(probe: AbortController) {
  const timeout = setTimeout(() => probe.abort(), 5000)
  try {
    const response = await fetch('/version.json', {
      signal: probe.signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
    if (response.status >= 500) throw Error('Version check failed')
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return ''
    const value: unknown = (await response.json())?.version
    return typeof value === 'string' && buildId.test(value) ? value : ''
  } finally {
    clearTimeout(timeout)
  }
}
