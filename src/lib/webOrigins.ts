// Only the shared web build opts into a second origin, in [primary, alias] order.
declare const __DN_WEB_ORIGINS__: readonly string[]

export function isWebOrigin(value?: string): value is string {
  return (
    !!value &&
    value.length <= 261 &&
    /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value) &&
    new URL(value).origin === value
  )
}

export function webOriginsForBuild(primary?: string, alias?: string, images?: string): string[] {
  if (!alias) return []
  if (!isWebOrigin(primary) || !isWebOrigin(alias) || new Set([primary, alias, images]).size !== 3)
    throw new Error('请为 DN_WEB_ORIGIN、DN_WEB_ALIAS_ORIGIN 和图片源设置互不相同的 HTTPS 域名')
  return [primary, alias]
}

function configuredSites() {
  return typeof __DN_WEB_ORIGINS__ === 'undefined' ? [] : __DN_WEB_ORIGINS__
}

// Prefer the alias for new links while accepting old links on either exact host.
export function sharedWebOrigins(origin: string): readonly string[] {
  const sites = configuredSites()
  return sites.includes(origin) ? [sites[1], sites[0]] : [origin]
}

export function relayImages(origin?: string) {
  return !!origin && configuredSites()[1] === origin
}
