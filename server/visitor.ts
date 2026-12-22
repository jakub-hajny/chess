/**
 * Who a request comes from, for limits on what one visitor can do: their
 * network address, which Cloudflare puts in this header. Only the first half
 * of an IPv6 address counts, as one home or phone has every address that
 * starts with it.
 */
export function visitorOf(req: Request): string {
  const ip = (req.headers.get('CF-Connecting-IP') ?? '').toLowerCase()
  if (!ip.includes(':') || isLocal(ip)) return ip
  const [head, tail] = ip.split('::').map(part => part.split(':').filter(Boolean))
  const groups = tail ? [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head
  return groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':') + '::'
}

/** This computer: `npm run dev` and the tests, which the limits shouldn't get in the way of. */
export const isLocal = (visitor: string) => /^(::1|(::ffff:)?127(\.\d+){3})$/.test(visitor)
