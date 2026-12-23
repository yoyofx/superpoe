import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'

vi.mock('electron', () => ({
  BrowserWindow: class {},
  WebContentsView: class {},
  shell: { openExternal: vi.fn() },
}))

import { MarketViewManager } from '../../electron/marketView'
import type { TradeCredentialStore } from '../../electron/tradeCredentialStore'
import type { ClientLogger } from '../../electron/clientLogger'

describe('MarketViewManager lifecycle', () => {
  it('can dispose after its owner window has already been destroyed', () => {
    const close = vi.fn()
    const owner = {
      isDestroyed: () => true,
      on: vi.fn(),
      get contentView(): never {
        throw new TypeError('Object has been destroyed')
      },
    }
    const manager = new MarketViewManager(
      owner as never,
      vi.fn(),
      {} as TradeCredentialStore,
    )
    const view = { webContents: { isDestroyed: () => false, close } }
    Object.assign(manager, {
      activeView: view,
      attached: true,
    })
    ;(manager as unknown as { views: Map<string, typeof view> }).views.set('cn', view)

    expect(() => manager.dispose()).not.toThrow()
    expect(() => manager.dispose()).not.toThrow()
    expect(close).toHaveBeenCalledOnce()
  })

  it('does not reattach a deactivated market view when the window is restored', () => {
    const listeners = new Map<string, () => void>()
    const addChildView = vi.fn()
    const removeChildView = vi.fn()
    const owner = {
      isDestroyed: () => false,
      contentView: { addChildView, removeChildView },
      on: vi.fn((event: string, listener: () => void) => listeners.set(event, listener)),
    }
    const manager = new MarketViewManager(
      owner as never,
      vi.fn(),
      {} as TradeCredentialStore,
    )
    const view = {
      setBounds: vi.fn(),
      webContents: { isDestroyed: () => false, close: vi.fn(), send: vi.fn() },
    }
    Object.assign(manager, { activeView: view, attached: true, visible: true })

    manager.deactivate()
    expect(view.webContents.send).toHaveBeenCalledWith('market-filter-picker:close')
    listeners.get('restore')?.()

    expect(removeChildView).toHaveBeenCalledWith(view)
    expect(addChildView).not.toHaveBeenCalled()
  })

  it('lets the borderless window handle Escape before closing the market view', () => {
    const handleWindowEscape = vi.fn(() => true)
    const emitEscape = vi.fn()
    const manager = new MarketViewManager(
      { isDestroyed: () => false, on: vi.fn() } as never,
      vi.fn(),
      {} as TradeCredentialStore,
      undefined,
      emitEscape,
      undefined,
      undefined,
      undefined,
      handleWindowEscape,
    )
    const contents = Object.assign(new EventEmitter(), {
      mainFrame: {},
      getURL: () => 'https://www.pathofexile.com/trade2',
    })
    ;(manager as unknown as { bindEscape: (contents: unknown) => void }).bindEscape(contents)
    const event = { preventDefault: vi.fn() }

    contents.emit('before-input-event', event, {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      alt: false,
      control: false,
      meta: false,
      shift: false,
      isAutoRepeat: false,
    })

    expect(handleWindowEscape).toHaveBeenCalledOnce()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(emitEscape).not.toHaveBeenCalled()
  })

  it('focuses the official market search controls when entering the workspace', () => {
    const executeJavaScript = vi.fn().mockResolvedValue(undefined)
    const contents = {
      id: 1,
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      getURL: () => 'https://www.pathofexile.com/trade2/search/poe2/Standard/example',
      executeJavaScript,
      close: vi.fn(),
    }
    const manager = new MarketViewManager(
      { isDestroyed: () => false, on: vi.fn() } as never,
      vi.fn(),
      {} as TradeCredentialStore,
    )
    Object.assign(manager, { activeView: { webContents: contents } })

    manager.focusMarketSearch()

    expect(executeJavaScript).toHaveBeenCalledOnce()
    expect(executeJavaScript.mock.calls[0][0]).toContain('#trade .search-bar')
  })

  it('opens the filter drawer and focuses the market view', () => {
    const focus = vi.fn()
    const send = vi.fn()
    const contents = {
      isDestroyed: () => false,
      focus,
      send,
      close: vi.fn(),
    }
    const manager = new MarketViewManager(
      { isDestroyed: () => false, on: vi.fn() } as never,
      vi.fn(),
      {} as TradeCredentialStore,
    )
    Object.assign(manager, { activeView: { webContents: contents } })

    manager.sendPageCommand('open-filter-drawer')

    expect(focus).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith('market-page:command', 'open-filter-drawer')
  })

  it('waits for queued filter mutations before sending a page search command', async () => {
    const send = vi.fn()
    const contents = {
      isDestroyed: () => false,
      send,
      close: vi.fn(),
    }
    const manager = new MarketViewManager(
      { isDestroyed: () => false, on: vi.fn() } as never,
      vi.fn(),
      {} as TradeCredentialStore,
    )
    Object.assign(manager, { activeView: { webContents: contents } })

    let releaseMutation!: () => void
    const gate = new Promise<void>((resolve) => { releaseMutation = resolve })
    const mutation = (manager as unknown as {
      enqueueFilterOperation: (operation: () => Promise<void>) => Promise<void>
    }).enqueueFilterOperation(() => gate)
    const search = manager.sendPageCommand('search')

    await Promise.resolve()
    expect(send).not.toHaveBeenCalled()
    releaseMutation()
    await Promise.all([mutation, search])
    expect(send).toHaveBeenCalledWith('market-page:command', 'search')
  })

  it('waits for the market page to finish loading before focusing search controls', () => {
    const executeJavaScript = vi.fn().mockResolvedValue(undefined)
    const contents = {
      id: 2,
      isDestroyed: () => false,
      isLoadingMainFrame: () => true,
      getURL: () => 'https://www.pathofexile.com/trade2/search/poe2/Standard/example',
      executeJavaScript,
      close: vi.fn(),
    }
    const manager = new MarketViewManager(
      { isDestroyed: () => false, on: vi.fn() } as never,
      vi.fn(),
      {} as TradeCredentialStore,
    )
    Object.assign(manager, { activeView: { webContents: contents } })

    manager.focusMarketSearch()
    expect(executeJavaScript).not.toHaveBeenCalled()

    ;(manager as unknown as { consumePendingSearchFocus(value: typeof contents): void })
      .consumePendingSearchFocus(contents)
    expect(executeJavaScript).toHaveBeenCalledOnce()
  })

  it('focuses the official market results after a search completes', () => {
    const executeJavaScript = vi.fn().mockResolvedValue(undefined)
    const contents = {
      id: 3,
      isDestroyed: () => false,
      executeJavaScript,
      close: vi.fn(),
    }
    const manager = new MarketViewManager(
      { isDestroyed: () => false, on: vi.fn() } as never,
      vi.fn(),
      {} as TradeCredentialStore,
    )
    Object.assign(manager, { activeView: { webContents: contents }, visible: true })

    manager.focusMarketResults()

    expect(executeJavaScript).toHaveBeenCalledOnce()
    expect(executeJavaScript.mock.calls[0][0]).toContain('#trade .resultset')
  })

  it('continues with the existing market session when credential restore fails', async () => {
    const cookie = { name: 'POESESSID', value: 'existing-session' }
    const restore = vi.fn().mockRejectedValue(new Error('safe storage is unavailable'))
    const save = vi.fn()
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    }
    const manager = new MarketViewManager(
      { isDestroyed: () => false, on: vi.fn() } as never,
      vi.fn(),
      { restore, save } as unknown as TradeCredentialStore,
      undefined,
      undefined,
      logger as unknown as ClientLogger,
    )
    const contents = {
      session: {
        cookies: {
          get: vi.fn().mockResolvedValue([cookie]),
        },
      },
    }

    await (manager as unknown as {
      ensureSessionRestored: (
        value: typeof contents,
        profile: { realm: 'global' },
      ) => Promise<void>
    }).ensureSessionRestored(contents, { realm: 'global' })

    expect(restore).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledWith('global', cookie)
    expect(logger.warn).toHaveBeenCalledWith('market-browser', 'session-restore-failed', expect.any(Object))
  })

  it('continues loading when credential restore does not finish', async () => {
    vi.useFakeTimers()
    const restore = vi.fn(() => new Promise<boolean>(() => {}))
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    }
    const manager = new MarketViewManager(
      { isDestroyed: () => false, on: vi.fn() } as never,
      vi.fn(),
      { restore, save: vi.fn() } as unknown as TradeCredentialStore,
      undefined,
      undefined,
      logger as unknown as ClientLogger,
    )
    const contents = {
      session: {
        cookies: {
          get: vi.fn().mockResolvedValue([]),
        },
      },
    }

    try {
      const pending = (manager as unknown as {
        ensureSessionRestored: (
          value: typeof contents,
          profile: { realm: 'global' },
        ) => Promise<void>
      }).ensureSessionRestored(contents, { realm: 'global' })
      await vi.advanceTimersByTimeAsync(5_000)
      await expect(pending).resolves.toBeUndefined()
    } finally {
      vi.useRealTimers()
    }

    expect(logger.warn).toHaveBeenCalledWith('market-browser', 'session-restore-timed-out', expect.any(Object))
  })
})
