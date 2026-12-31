import type { FundProfile } from '~/types/vault'
import type { CoinbaseTransactionRecord, EtherscanNormalTx, EtherscanTokenTx } from '~/utils/cryptoTransactions'
import { addDays, todayISO } from '~/utils/netWorth'

export const WORKER_URL = 'https://worker.example'

type WorkerGlobal = typeof globalThis & { __FOLIO_WORKER_URL__?: string }

export function setWorkerUrl(url: string | null): void {
  if (url === null) delete (globalThis as WorkerGlobal).__FOLIO_WORKER_URL__
  else (globalThis as WorkerGlobal).__FOLIO_WORKER_URL__ = url
}

export interface BrokerageAccount {
  uuid?: string
  type?: string
  platform?: string
  currency?: string
  available_balance?: { value?: unknown; currency?: string } | null
  hold?: { value?: unknown; currency?: string } | null
}

export interface BrokerageAnswer {
  pages: BrokerageAccount[][]
  status?: number
  text?: string
}

export function fiatAccount(currency: string, available: unknown, hold: unknown = '0', uuid = currency.toLowerCase()): BrokerageAccount {
  return {
    uuid,
    type: 'ACCOUNT_TYPE_FIAT',
    platform: 'ACCOUNT_PLATFORM_CONSUMER',
    currency,
    available_balance: { value: available, currency },
    hold: { value: hold, currency },
  }
}

function v2FiatWallets({ pages }: BrokerageAnswer) {
  return pages
    .flat()
    .filter(({ type }) => type === 'ACCOUNT_TYPE_FIAT')
    .map(({ uuid, currency, available_balance: available }) => ({
      id: uuid,
      type: 'fiat',
      currency: { code: currency, type: 'fiat' },
      balance: { amount: available?.value, currency: available?.currency },
    }))
}

function brokeragePage({ pages, status = 200, text }: BrokerageAnswer, cursor: string | undefined): Response {
  const index = cursor ? Number(cursor.replace('page-', '')) : 0
  const hasNext = index + 1 < pages.length
  const body = { accounts: pages[index] ?? [], has_next: hasNext, cursor: hasNext ? `page-${index + 1}` : '' }
  return new Response(text ?? JSON.stringify(body), { status })
}

export interface FakeServices {
  coinbase?: {
    accounts: string[]
    records: Record<string, CoinbaseTransactionRecord[]>
    status?: number
    /** Ids of fiat wallets (USD), which the fake lists as `fiat` accounts. */
    fiatAccounts?: string[]
    brokerage?: BrokerageAnswer
    /** Records of an account in pages, newest first. Replaces `records` for that account. */
    pages?: Record<string, CoinbaseTransactionRecord[][]>
  }
  etherscan?: { normal?: EtherscanNormalTx[]; tokens?: EtherscanTokenTx[] }
  /** Yahoo candles by symbol; a symbol that is missing answers 404. Only the candles inside the requested `range` come back. */
  history?: Record<string, Array<{ date: string; close: number }>>
  /** The price of now by symbol. It comes with the history. */
  price?: Record<string, number>
  /** Answer history requests with this status: all of them, or by symbol. */
  historyStatus?: number | Record<string, number>
  /** `failed` symbols come back with an error. A symbol with no profile is not listed. */
  fund?: { profiles?: FundProfile[]; missing?: string[]; failed?: string[]; status?: number }
}

const RANGE_DAYS: Record<string, number> = { '1mo': 31, '3mo': 93, '6mo': 183, '1y': 365, '2y': 730, '5y': 1825, '10y': 3650 }

/** A Worker with made-up data. Each request adds one line to `log`. */
export function fakeWorker(services: FakeServices, log: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })

    if (url.endsWith('/api/proxy/coinbase')) {
      const { path, query } = JSON.parse(String(init?.body)) as { path: string; query: Record<string, string> }
      const after = query.starting_after ?? query.cursor
      log.push(`coinbase ${path}${after ? ` after ${after}` : ''}`)
      const coinbase = services.coinbase
      if (!coinbase) return json({ error: 'no service' }, 500)
      if (coinbase.status && coinbase.status !== 200) return json({ errors: [{ message: 'Unauthorized' }] }, coinbase.status)
      const brokerage = coinbase.brokerage ?? { pages: [] }
      if (path === '/api/v3/brokerage/accounts') return brokeragePage(brokerage, query.cursor)
      if (path === '/v2/accounts') {
        const coinAccounts = coinbase.accounts.map((id) => ({ id, type: 'wallet', currency: { type: 'crypto' } }))
        const fiat = (coinbase.fiatAccounts ?? []).map((id) => ({ id, type: 'fiat', currency: { code: 'USD', type: 'fiat' } }))
        return json({ data: [...fiat, ...v2FiatWallets(brokerage), ...coinAccounts], pagination: {} })
      }
      const accountId = /accounts\/([^/]+)\/transactions/.exec(path)?.[1] ?? ''
      const pages = coinbase.pages?.[accountId]
      if (pages) {
        const index = query.starting_after ? pages.findIndex((page) => page[page.length - 1]?.id === query.starting_after) + 1 : 0
        const page = pages[index] ?? []
        const next = index + 1 < pages.length ? page[page.length - 1]?.id : null
        return json({ data: page, pagination: { next_starting_after: next } })
      }
      return json({ data: coinbase.records[accountId] ?? [], pagination: {} })
    }

    if (url.endsWith('/api/proxy/etherscan')) {
      const { action } = JSON.parse(String(init?.body)) as { action: string }
      log.push(`etherscan ${action}`)
      if (!services.etherscan) return json({ error: 'no service' }, 500)
      const result = action === 'txlist' ? (services.etherscan.normal ?? []) : action === 'tokentx' ? (services.etherscan.tokens ?? []) : []
      return json(result.length > 0 ? { status: '1', message: 'OK', result } : { status: '0', message: 'No transactions found', result: [] })
    }

    const params = new URL(url).searchParams
    if (url.includes('/api/market/history')) {
      const symbol = params.get('symbol') ?? ''
      const range = params.get('range') ?? ''
      log.push(`history ${symbol} ${range}`)
      const status = typeof services.historyStatus === 'number' ? services.historyStatus : services.historyStatus?.[symbol]
      if (status) return json({ error: 'busy' }, status)
      const candles = services.history?.[symbol]
      if (!candles) return json({ error: 'not found' }, 404)
      const from = addDays(todayISO(), -(RANGE_DAYS[range] ?? 0))
      const inRange = candles.filter((c) => c.date >= from)
      return json({ symbol, candles: inRange, price: services.price?.[symbol] ?? inRange.at(-1)?.close })
    }

    if (url.includes('/api/market/fund')) {
      const symbols = (params.get('symbols') ?? '').split(',')
      log.push(`fund ${symbols.join(',')}`)
      if (services.fund?.status) return json({ error: 'busy' }, services.fund.status)
      const found = Object.fromEntries((services.fund?.profiles ?? []).filter((p) => symbols.includes(p.symbol)).map((p) => [p.symbol, p]))
      const failed = symbols.filter((s) => services.fund?.failed?.includes(s))
      return json({
        profiles: found,
        notFound: symbols.filter((s) => !found[s] && !failed.includes(s)),
        failed: Object.fromEntries(failed.map((s) => [s, 'busy'])),
      })
    }
    return json({ error: 'unexpected' }, 404)
  }) as typeof fetch
}
