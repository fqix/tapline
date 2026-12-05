import { expect, it } from 'vitest'
import { detectJunkKind, junkContent, junkFragment, randomParamName } from './junk'

it('generates varied junk content at requested size', () => {
    expect(junkContent(128)).toHaveLength(128)
    expect(junkContent(0)).toBe('')
})

it('generates param names', () => {
    expect(randomParamName()).toMatch(/^[a-z]+_[a-z0-9_-]+$/)
})

it('detects content kinds', () => {
    expect(detectJunkKind('application/x-www-form-urlencoded')).toBe('urlencoded')
    expect(detectJunkKind('application/json; charset=utf-8')).toBe('json')
    expect(detectJunkKind('application/xml')).toBe('xml')
    expect(detectJunkKind('multipart/form-data; boundary=x')).toBe('multipart')
    expect(detectJunkKind('text/plain')).toBe('text')
})

it('builds shaped fragments', () => {
    expect(junkFragment('json', 64)).toMatch(/^"[a-z]+_[a-z0-9_-]+":".*",$/)
    expect(junkFragment('urlencoded', 64)).toMatch(/^[a-z]+_[a-z0-9_-]+=.*&$/)
    expect(junkFragment('xml', 64)).toMatch(/^<!--.*-->$/)
    expect(junkFragment('multipart', 96)).toContain('Content-Disposition: form-data; name="')
})
