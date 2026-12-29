import { describe, expect, it, vi } from 'vitest'
import { base64url, fromBase64url } from './hash.ts'
import type { Env } from './index.ts'
import { encrypt, isPushSub, push, sign, signerFrom } from './push.ts'

// The worked example in RFC 8291, section 5.
const TEXT = 'When I grow up, I want to be a watermelon'
const SUB = {
  endpoint: 'https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV',
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
}
const SENDER = {
  private: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  public: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
}
const SALT = 'DGv6ra1nlYgDCS1FRnbzlw'
const SEALED =
  'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
  'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'

/** A private key in the form WebCrypto takes, from its number and its public point. */
function jwkOf({ private: d, public: point }: typeof SENDER): JsonWebKey {
  const p = fromBase64url(point)
  return { kty: 'EC', crv: 'P-256', d, x: base64url(p.slice(1, 33)), y: base64url(p.slice(33)) }
}

describe('push notifications', () => {
  it('encrypts as in the standard’s own example', async () => {
    const curve = { name: 'ECDH', namedCurve: 'P-256' }
    const jwk = jwkOf(SENDER)
    const pair = {
      privateKey: await crypto.subtle.importKey('jwk', jwk, curve, false, ['deriveBits']),
      publicKey: await crypto.subtle.importKey('jwk', { ...jwk, d: undefined }, curve, true, []),
    }
    expect(base64url(await encrypt(TEXT, SUB, fromBase64url(SALT), pair))).toBe(SEALED)
  })

  it('encrypts the same text differently each time', async () => {
    const [a, b] = [await encrypt(TEXT, SUB), await encrypt(TEXT, SUB)]
    expect(a.length).toBe(b.length)
    expect(base64url(a)).not.toBe(base64url(b))
  })

  it('signs requests with a token that the public key it names can check', async () => {
    const signer = await signerFrom(jwkOf(SENDER))
    expect(signer.publicKey).toBe(SENDER.public)
    const header = await sign(signer, 'https://fcm.googleapis.com/fcm/send/abc', 'https://example.com')
    const [, token, k] = /^vapid t=([^,]+), k=(\S+)$/.exec(header)!
    expect(k).toBe(SENDER.public)
    const [head, claims, signature] = token.split('.')
    const read = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64url(part))) as Record<string, unknown>
    expect(read(head)).toEqual({ typ: 'JWT', alg: 'ES256' })
    expect(read(claims)).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: 'https://example.com' })
    const left = (read(claims).exp as number) - Date.now() / 1000
    expect(left).toBeGreaterThan(3600)
    expect(left).toBeLessThan(24 * 3600)
    const key = await crypto.subtle.importKey('raw', fromBase64url(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const signed = new TextEncoder().encode(`${head}.${claims}`)
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64url(signature), signed)).toBe(true)
  })

  it('says it failed while it can’t get at the server’s key, so that it’s tried again', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const env = { ALLOWED_ORIGINS: 'https://example.com', DB: { prepare: () => { throw new Error('down') } } } as unknown as Env
    expect(await push(env, SUB, { title: 'Your move', body: '', url: '/' }, { ttl: 60, topic: 'a' })).toBe('failed')
    expect(log).toHaveBeenCalledOnce()
    log.mockRestore()
  })

  it('sends only to the push services browsers use', () => {
    const ok = (endpoint: string, more: object = {}) => isPushSub({}, { ...SUB, endpoint, ...more })
    for (const good of [
      'https://fcm.googleapis.com/fcm/send/abc:def', 'https://jmt17.google.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/abc', 'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ]) expect(ok(good), good).toBe(true)
    for (const bad of [
      'http://fcm.googleapis.com/a', 'https://example.com/a', 'https://localhost/a', 'https://127.0.0.1/a', 'https://fcm.googleapis.com:8443/a',
      'https://fcm.googleapis.com.example.com/a', 'https://example.com/fcm.googleapis.com', 'https://user@fcm.googleapis.com/a',
      'https://evilpush.apple.com/a', 'https://notify.windows.com.example.com/a', 'fcm.googleapis.com', '', 'https://fcm.googleapis.com/' + 'a'.repeat(1024),
    ]) expect(ok(bad), bad).toBe(false)
    const url = 'https://fcm.googleapis.com/a'
    expect(ok(url, { p256dh: 'short' })).toBe(false)
    expect(ok(url, { auth: undefined })).toBe(false)
    for (const junk of [null, undefined, 7, 'x', {}]) expect(isPushSub({}, junk)).toBe(false)
    // The browser tests' stand-in, where one is set, and nothing else near it.
    expect(isPushSub({ PUSH_TEST: 'http://localhost:8793' }, { ...SUB, endpoint: 'http://localhost:8793/a' })).toBe(true)
    expect(isPushSub({ PUSH_TEST: 'http://localhost:8793' }, { ...SUB, endpoint: 'http://localhost:8794/a' })).toBe(false)
    expect(ok('http://localhost:8793/a')).toBe(false)
  })
})
