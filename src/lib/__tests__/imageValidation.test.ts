import { describe, it, expect } from 'vitest'
import { detectSafeImageFormat } from '../imageValidation'

describe('detectSafeImageFormat', () => {
  it('detecta PNG válido pelos magic bytes', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
    expect(detectSafeImageFormat(png)).toEqual({ mimeType: 'image/png', extension: '.png' })
  })

  it('detecta JPEG válido pelos magic bytes', () => {
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
    expect(detectSafeImageFormat(jpg)).toEqual({ mimeType: 'image/jpeg', extension: '.jpg' })
  })

  it('detecta WEBP válido pelos magic bytes (RIFF....WEBP)', () => {
    const webp = Buffer.from([
      0x52, 0x49, 0x46, 0x46, // RIFF
      0x24, 0x00, 0x00, 0x00, // size
      0x57, 0x45, 0x42, 0x50, // WEBP
    ])
    expect(detectSafeImageFormat(webp)).toEqual({ mimeType: 'image/webp', extension: '.webp' })
  })

  it('rejeita SVG, HTML, texto plano e buffers curtos', () => {
    expect(detectSafeImageFormat(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull()
    expect(detectSafeImageFormat(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull()
    expect(detectSafeImageFormat(Buffer.from('plain text file content'))).toBeNull()
    expect(detectSafeImageFormat(Buffer.from([0x89, 0x50, 0x4e]))).toBeNull()
    expect(detectSafeImageFormat(Buffer.alloc(0))).toBeNull()
  })
})
