// Pairing and chat cards must still work with the primary address known to
// the installed mini program. A second origin is opt-in at build time.
declare const __DN_WEB_ORIGINS__: readonly string[]

export function webOriginsForBuild(primary?: string, alias?: string, images?: string): string[] {
  if (alias === undefined) return []
  const valid = (value?: string): value is string =>
    !!value &&
    value.length <= 261 &&
    /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value) &&
    new URL(value).origin === value
  if (!valid(primary) || !valid(alias) || new Set([primary, alias, images]).size !== 3)
    throw new Error('请为 DN_WEB_ORIGIN、DN_WEB_ALIAS_ORIGIN 和图片源设置互不相同的 HTTPS 域名')
  return [primary, alias]
}

export function sharedWebOrigins(origin: string): readonly string[] {
  const sites = typeof __DN_WEB_ORIGINS__ === 'undefined' ? [] : __DN_WEB_ORIGINS__
  return sites.includes(origin) ? sites : [origin]
}

export function relayImages(origin?: string) {
  return !!origin && sharedWebOrigins(origin)[1] === origin
}
