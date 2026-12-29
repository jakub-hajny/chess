// A stand-in for the push services of Google, Apple and the others, with
// browsers subscribed to it: playwright.config.ts runs it beside the game
// server. It opens each notification the way a browser does, so a test sees
// what the player would. Tests go through `device` in helpers.ts.
import { createServer } from 'node:http'
import type { PushSub } from '../src/protocol.ts'

const [port, gameServer] = process.argv.slice(2)

const base64url = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as Uint8Array).toString('base64url')
const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'))
const utf8 = (s: string) => new TextEncoder().encode(s)
const ECDH = { name: 'ECDH', namedCurve: 'P-256' }

async function hkdf(salt: Uint8Array<ArrayBuffer>, secret: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8))
}

export interface Got {
  title: string
  body: string
  url: string
  ttl: number
  topic: string
}

interface Subscriber {
  keys: CryptoKeyPair
  sub: PushSub
  /** Everything it has got so far, and what was wrong with any that it couldn't open. */
  got: Got[]
  wrong: string[]
  /** Answers to give first, before it works: a service can have a bad moment. */
  hiccups: number[]
  /** It no longer takes notifications, and the game server hasn't been told. */
  gone: boolean
}

/** Opens a message as the browser it's for: RFC 8291, the other way round. */
async function unseal(body: Uint8Array, { keys, sub }: Subscriber): Promise<string> {
  const salt = body.slice(0, 16)
  const end = 21 + body[20]
  const theirs = body.slice(21, end)
  const from = await crypto.subtle.importKey('raw', theirs, ECDH, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: from }, keys.privateKey, 256))
  const info = new Uint8Array([...utf8('WebPush: info\0'), ...bytes(sub.p256dh), ...theirs])
  const secret = await hkdf(bytes(sub.auth), shared, info, 32)
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, utf8('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt'])
  const iv = await hkdf(salt, secret, utf8('Content-Encoding: nonce\0'), 12)
  const text = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, body.slice(end)))
  if (text.at(-1) !== 2) throw new Error('not marked as the last record')
  return new TextDecoder().decode(text.slice(0, -1))
}

/** Checks that a request is signed by the game server, for this service. */
async function check(header: string, serverKey: string) {
  const [, token, k] = /^vapid t=([^,]+), k=(\S+)$/.exec(header)!
  if (k !== serverKey) throw new Error('signed with another key')
  const [head, claims, signature] = token.split('.')
  const key = await crypto.subtle.importKey('raw', bytes(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(signature), utf8(`${head}.${claims}`)))) throw new Error('bad signature')
  const { aud, exp, sub } = JSON.parse(Buffer.from(claims, 'base64url').toString()) as { aud: string; exp: number; sub: string }
  if (aud !== `http://localhost:${port}` || exp * 1000 < Date.now() || !sub.startsWith('https://')) throw new Error('bad claims')
}

const browsers = new Map<string, Subscriber>()
let serverKey: string | null = null

async function subscribe() {
  const id = crypto.randomUUID()
  const keys = await crypto.subtle.generateKey(ECDH, true, ['deriveBits'])
  const sub = {
    endpoint: `http://localhost:${port}/push/${id}`, p256dh: base64url(await crypto.subtle.exportKey('raw', keys.publicKey)),
    auth: base64url(crypto.getRandomValues(new Uint8Array(16))),
  }
  browsers.set(id, { keys, sub, got: [], wrong: [], hiccups: [], gone: false })
  return { id, sub }
}

/** Takes a notification from the game server. Returns the answer's status. */
async function receive(to: Subscriber | undefined, headers: NodeJS.Dict<string | string[]>, body: Uint8Array): Promise<number> {
  const hiccup = to?.hiccups.shift()
  if (hiccup) return hiccup
  if (!to || to.gone) return 410
  try {
    serverKey ??= ((await (await fetch(`${gameServer}/push/key`)).json()) as { key: string }).key
    await check(String(headers.authorization), serverKey)
    if (headers['content-encoding'] !== 'aes128gcm' || headers.urgency !== 'high') throw new Error('bad headers')
    const note = JSON.parse(await unseal(body, to)) as Pick<Got, 'title' | 'body' | 'url'>
    to.got.push({ ...note, ttl: Number(headers.ttl), topic: String(headers.topic) })
    return 201
  } catch (e) {
    to.wrong.push(String(e))
    return 400
  }
}

// POST /push/ID is the service itself. The rest is for the tests: POST /browsers makes one, GET /browsers/ID tells what
// it has got, and POST /browsers/ID changes how it behaves.
createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', async () => {
    const body = Buffer.concat(chunks)
    const [, what, id] = req.url!.split('/')
    const browser = browsers.get(id)
    if (what === 'push') return void res.writeHead(await receive(browser, req.headers, new Uint8Array(body))).end()
    if (req.method === 'POST' && browser) Object.assign(browser, JSON.parse(body.toString()))
    const answer = req.method === 'POST' && !browser ? await subscribe() : browser && { got: browser.got, wrong: browser.wrong, hiccups: browser.hiccups }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer ?? null))
  })
}).listen(Number(port))
