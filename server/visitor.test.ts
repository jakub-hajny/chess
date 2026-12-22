import { describe, expect, it } from 'vitest'
import { isLocal, visitorOf } from './visitor.ts'

const from = (ip?: string) => visitorOf(new Request('https://example.com', { headers: ip ? { 'CF-Connecting-IP': ip } : {} }))

describe('who a request comes from', () => {
  it('is the whole address for IPv4', () => {
    expect(from('203.0.113.7')).toBe('203.0.113.7')
    expect(from('203.0.113.7')).not.toBe(from('203.0.113.8'))
  })

  it('is the first half of the address for IPv6, however it’s written', () => {
    const home = from('2001:db8:12:34:aaaa:bbbb:cccc:dddd')
    expect(home).toBe('2001:db8:12:34::')
    expect(from('2001:0DB8:0012:0034::1')).toBe(home)
    expect(from('2001:db8:12:34:1:2:3:4')).toBe(home)
    expect(from('2001:db8:12:35::1')).not.toBe(home)
    // Zeros left out in the first half, the middle and at the end.
    expect(from('2001:db8::1')).toBe('2001:db8:0:0::')
    expect(from('2001:db8::7:0:0:1')).toBe('2001:db8:0:0::')
    expect(from('2001:db8:1::')).toBe('2001:db8:1:0::')
    expect(from('::5:6:7:8:9')).toBe('0:0:0:5::')
  })

  it('knows this computer', () => {
    for (const ip of ['::1', '127.0.0.1', '::ffff:127.0.0.1']) expect(isLocal(from(ip))).toBe(true)
    for (const ip of ['203.0.113.7', '2001:db8::1', '10.0.0.1', '::ffff:203.0.113.7', '127.example']) expect(isLocal(from(ip))).toBe(false)
    expect(isLocal(from())).toBe(false)
  })
})
