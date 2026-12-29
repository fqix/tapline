import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import React from 'react'
import { payloadsOf, Wordlists } from './Wordlists'

vi.mock('../lib/vscode', () => ({ vscode: { postMessage() {} } }))

afterEach(() => vi.unstubAllGlobals())

const strings = {
    title: 'Wordlists',
    builtin: 'Built-in wordlists',
    custom: 'Custom wordlists',
    payloads: '{0} payloads',
    modified: 'Modified',
    select: 'Select a wordlist to view or edit its payloads',
    loading: 'Loading payloads…',
    saved: 'Saved.',
    save: 'Save',
    newCustom: 'New Custom Wordlist',
    reset: 'Reset to Defaults',
    resetAll: 'Reset All to Defaults',
    delete: 'Delete'
}

function render() {
    vi.stubGlobal('window', { __strings: strings })
    return renderToString(React.createElement(Wordlists, { onClose() {} }))
}

describe('payloadsOf', () => {
    it('splits on newlines and trims only trailing empty lines', () => {
        expect(payloadsOf('a\nb\nc')).toEqual(['a', 'b', 'c'])
        expect(payloadsOf('a\nb\n\n')).toEqual(['a', 'b'])
        expect(payloadsOf('a\n\nb')).toEqual(['a', '', 'b'])
        expect(payloadsOf('')).toEqual([])
        expect(payloadsOf('\n\n')).toEqual([])
        expect(payloadsOf('x\n')).toEqual(['x'])
    })
})

describe('Wordlists editor', () => {
    it('renders the empty-state prompt without crashing', () => {
        const html = render()
        expect(html).toContain('Select a wordlist to view or edit its payloads')
        expect(html).not.toContain('[object Object]')
    })
})
