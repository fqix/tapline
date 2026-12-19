import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { IconButton } from './IconButton'

describe('IconButton capture toggle', () => {
    it('applies the active state when capturing', () => {
        const html = renderToStaticMarkup(
            createElement(IconButton, { icon: 'stop', title: 'Stop capture', active: true })
        )
        expect(html).toContain('icon-button active')
    })

    it('is not active when capture is stopped', () => {
        const html = renderToStaticMarkup(
            createElement(IconButton, { icon: 'play', title: 'Start capture', active: false })
        )
        expect(html).toContain('icon-button')
        expect(html).not.toContain('icon-button active')
    })
})
