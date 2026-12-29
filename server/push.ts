// Web Push: notifications go through the push service of whoever makes the
// player's browser: Google, Apple, Mozilla or Microsoft. The text is encrypted
// for that one browser (RFC 8291), so the service can't read it, and every
// request is signed with the server's own key (VAPID, RFC 8292), so no one
// else can send to it.
import type { PushSub } from '../src/protocol.ts'
import { base64url, fromBase64url } from './hash.ts'
import type { Env } from './index.ts'

/** A notification, as public/sw.js shows it. */
export interface Note {
  title: string
  body: string
  /** The page it opens. */
  url: string
}

/** The push services browsers use. The server sends nowhere else: otherwise a made-up subscription could have it call any address. */
const SERVICES = [
  /^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/,
]
const ENDPOINT_MAX = 1024
/** How long a request's signature is good for (s); a day is the most allowed. */
const SIGNED_FOR = 12 * 3600
const TIMEOUT_MS = 10_000
const RETRY_MS = 2000

/** A subscription in the right form, at a push service that's known. */
export function isPushSub(env: Pick<Env, 'PUSH_TEST'>, v: unknown): v is PushSub {
  const { endpoint, p256dh, auth } = (v ?? {}) as Record<string, unknown>
  if (typeof endpoint !== 'string' || endpoint.length > ENDPOINT_MAX || !URL.canParse(endpoint)) return false
  // A public key is a 4 and two 32-byte numbers; the secret is 16 bytes.
  if (typeof p256dh !== 'string' || !/^B[A-Za-z0-9_-]{86}$/.test(p256dh)) return false
  if (typeof auth !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(auth)) return false
  const url = new URL(endpoint)
  if (env.PUSH_TEST && url.origin === env.PUSH_TEST) return true
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && SERVICES.some(s => s.test(url.hostname))
}

// --- encryption ---

const utf8 = (s: string) => new TextEncoder().encode(s)

function join(...parts: (Uint8Array | number[])[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

async function hkdf(salt: Uint8Array, secret: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8))
}

const CURVE = { namedCurve: 'P-256' }

/** Encrypts a message for one browser, as the body to post to its push service. The salt and key pair are new each time; a test can pass its own. */
export async function encrypt(text: string, sub: PushSub, salt = crypto.getRandomValues(new Uint8Array(16)), pair?: CryptoKeyPair) {
  const { publicKey, privateKey } = pair ?? ((await crypto.subtle.generateKey({ name: 'ECDH', ...CURVE }, true, ['deriveBits'])) as CryptoKeyPair)
  const theirs = fromBase64url(sub.p256dh)
  const ours = new Uint8Array((await crypto.subtle.exportKey('raw', publicKey)) as ArrayBuffer)
  const to = await crypto.subtle.importKey('raw', theirs, { name: 'ECDH', ...CURVE }, false, [])
  // The Workers types call `public` by another name.
  const ecdh = { name: 'ECDH', public: to } as unknown as SubtleCryptoDeriveKeyAlgorithm
  const shared = new Uint8Array(await crypto.subtle.deriveBits(ecdh, privateKey, 256))
  const secret = await hkdf(fromBase64url(sub.auth), shared, join(utf8('WebPush: info\0'), theirs, ours), 32)
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, utf8('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt'])
  const iv = await hkdf(salt, secret, utf8('Content-Encoding: nonce\0'), 12)
  // One record, marked as the last by the 2 after the text.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(utf8(text), [2])))
  // In front of it: the salt, the record size (4096), and the public key to work it out with.
  return join(salt, [0, 0, 16, 0], [ours.length], ours, sealed)
}

// --- the server's own key ---

interface Signer {
  key: CryptoKey
  /** Its public half, which browsers subscribe with. */
  publicKey: string
}

export async function signerFrom(jwk: JsonWebKey): Promise<Signer> {
  return {
    key: await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', ...CURVE }, false, ['sign']),
    publicKey: base64url(join([4], fromBase64url(jwk.x!), fromBase64url(jwk.y!))),
  }
}

let signer: Signer | null = null

/** The server's key, from the database. It makes one itself the first time it's needed, so nobody ever has to handle it. */
async function ownSigner(env: Env): Promise<Signer> {
  if (signer) return signer
  const find = () => env.DB.prepare('SELECT value FROM keys WHERE name = ?').bind('vapid').first<{ value: string }>()
  let row = await find()
  if (!row) {
    const { privateKey } = (await crypto.subtle.generateKey({ name: 'ECDSA', ...CURVE }, true, ['sign', 'verify'])) as CryptoKeyPair
    const jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', privateKey))
    // If two requests get here at once, the first one's key is the one that stays.
    await env.DB.prepare('INSERT OR IGNORE INTO keys (name, value) VALUES (?, ?)').bind('vapid', jwk).run()
    row = (await find())!
  }
  return (signer = await signerFrom(JSON.parse(row.value) as JsonWebKey))
}

export const publicKey = async (env: Env) => (await ownSigner(env)).publicKey

/** The Authorization header that shows a push service who is sending: `contact` is this site's address. */
export async function sign({ key, publicKey }: Signer, endpoint: string, contact: string): Promise<string> {
  const part = (v: object) => base64url(utf8(JSON.stringify(v)))
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + SIGNED_FOR, sub: contact }
  const token = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(token))
  return `vapid t=${token}.${base64url(signature)}, k=${publicKey}`
}

// --- sending ---

/**
 * Sends a notification to one browser. `ttl` is how long it's worth delivering
 * (s) if the device is off; one with the same `topic` takes the place of one
 * still waiting. `gone` means the browser is no longer subscribed.
 */
export async function push(env: Env, sub: PushSub, note: Note, { ttl, topic }: { ttl: number; topic: string }): Promise<'sent' | 'gone' | 'failed'> {
  // Keys that can't be used now never will be.
  const body = await encrypt(JSON.stringify(note), sub).catch(() => null)
  if (!body) return 'gone'
  const signed = await ownSigner(env).then(key => sign(key, sub.endpoint, env.ALLOWED_ORIGINS.split(',')[0].trim())).catch(e => {
    // The key is in the database, which may be down.
    console.error('Could not sign a notification', e)
    return null
  })
  if (!signed) return 'failed'
  const headers = {
    Authorization: signed, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Topic: topic, Urgency: 'high',
  }
  for (let again = true; ; again = false) {
    let status = 0
    try {
      const res = await fetch(sub.endpoint, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
      status = res.status
      await res.body?.cancel()
    } catch {
      // Couldn't reach it, or it took too long.
    }
    if (status >= 200 && status < 300) return 'sent'
    if (status === 404 || status === 410) return 'gone'
    if (!again || (status !== 0 && status !== 429 && status < 500)) {
      console.error(`A push service (${new URL(sub.endpoint).hostname}) answered ${status || 'nothing'}`)
      return 'failed'
    }
    await new Promise(r => setTimeout(r, RETRY_MS))
  }
}
