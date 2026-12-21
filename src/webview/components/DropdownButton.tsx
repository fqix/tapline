import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface MenuItem {
    value: string
    label: string
    icon?: string
}

interface DropdownButtonProps {
    label: string
    icon?: string
    active?: boolean
    title?: string
    items: MenuItem[]
    selected: ReadonlySet<string>
    onSelect(value: string): void
}

/** Toggle button that opens a floating, portal-rendered menu positioned above it. */
export function DropdownButton({
    label,
    icon,
    active = false,
    title,
    items,
    selected,
    onSelect
}: DropdownButtonProps) {
    const [open, setOpen] = useState(false)
    const [highlighted, setHighlighted] = useState(-1)
    const anchor = useRef<HTMLButtonElement>(null)
    const menu = useRef<HTMLDivElement>(null)

    const close = () => {
        setOpen(false)
        setHighlighted(-1)
    }

    useEffect(() => {
        if (!open) return
        const onDown = (event: MouseEvent) => {
            if (anchor.current && !anchor.current.contains(event.target as Node)) {
                const m = menu.current
                if (!m || !m.contains(event.target as Node)) close()
            }
        }
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') close()
        }
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey, true)
        return () => {
            document.removeEventListener('mousedown', onDown, true)
            document.removeEventListener('keydown', onKey, true)
        }
    }, [open])

    // Position the menu above the anchor, falling back below when there is no room.
    useLayoutEffect(() => {
        if (!open || !anchor.current || !menu.current) return
        const a = anchor.current.getBoundingClientRect()
        const m = menu.current.getBoundingClientRect()
        const gap = 6
        let top = a.top - m.height - gap
        let left = a.left
        if (top < 4) {
            top = a.bottom + gap
        }
        if (left + m.width > window.innerWidth - 4) {
            left = window.innerWidth - m.width - 4
        }
        if (left < 4) left = 4
        menu.current.style.left = `${Math.max(4, left)}px`
        menu.current.style.top = `${Math.max(4, top)}px`
    }, [open])

    const move = (delta: number) => {
        setHighlighted((h) => (h + delta + items.length) % items.length)
    }

    const onKey = useCallback(
        (e: React.KeyboardEvent) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault()
                move(1)
            } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                move(-1)
            } else if (e.key === 'Enter') {
                e.preventDefault()
                const item = items[highlighted]
                if (item) {
                    onSelect(item.value)
                    close()
                } else {
                    // No item highlighted: open the menu instead of adding an empty filter.
                    setOpen(true)
                }
            } else if (e.key === 'Escape') {
                close()
            }
        },
        [highlighted, items, onSelect]
    )

    return (
        <>
            <button
                ref={anchor}
                type="button"
                className={`dropdown-button ${active ? 'active' : ''}`}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={title ?? label}
                title={title ?? label}
                onClick={(event) => {
                    event.stopPropagation()
                    setOpen((o) => !o)
                }}
                onKeyDown={onKey}
            >
                {icon && <span className={`codicon codicon-${icon}`} aria-hidden="true" />}
                {label}
                <span className="codicon codicon-chevron-down" aria-hidden="true" />
            </button>
            {open &&
                createPortal(
                    <div
                        ref={menu}
                        className="dropdown-menu"
                        role="menu"
                        style={{ left: 0, top: 0 }}
                    >
                        {items.map((item, i) => (
                            <button
                                key={item.value}
                                role="menuitem"
                                type="button"
                                aria-checked={selected.has(item.value)}
                                className={`dropdown-item ${
                                    selected.has(item.value) ? 'selected' : ''
                                } ${i === highlighted ? 'highlighted' : ''}`}
                                onClick={() => {
                                    onSelect(item.value)
                                }}
                            >
                                {item.icon && (
                                    <span
                                        className={`codicon codicon-${item.icon}`}
                                        aria-hidden="true"
                                    />
                                )}
                                {item.label}
                                {selected.has(item.value) && (
                                    <span className="check" aria-hidden="true">
                                        ✓
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>,
                    document.body
                )}
        </>
    )
}
