import type { CoinbaseConnection } from '@/types/vault'
import { isMappedCoinbaseType } from '@/utils/cryptoTransactions'
import type { CoinbaseTransactionRecord } from '@/utils/cryptoTransactions'
import { ExchangeApiError, errorMessage, sleep } from '@/utils/exchangeProxy'
import type { ProxyContext } from '@/utils/exchangeProxy'

export const COINBASE_HOST = 'api.coinbase.com'
const TOKEN_LIFETIME_SECONDS = 120
const PAGE_LIMIT = 100
const CASH_PATH = '/api/v3/brokerage/accounts'
const CASH_PAGE_LIMIT = 250

// ── Signing ───────────────────────────────────────────────────────────────────

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function textToBase64Url(text: string): string {
  return bytesToBase64Url(new TextEncoder().encode(text))
}

function derLength(length: number): number[] {
  if (length < 0x80) return [length]
  if (length < 0x100) return [0x81, length]
  return [0x82, length >> 8, length & 0xff]
}

function der(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0)
  const header = [tag, ...derLength(size)]
  const out = new Uint8Array(header.length + size)
  out.set(header)
  let offset = header.length
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

// OIDs of id-ecPublicKey and prime256v1.
const EC_ALGORITHM = der(
  0x30,
  Uint8Array.of(0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01),
  Uint8Array.of(0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07),
)

/** Wrap a SEC1 `EC PRIVATE KEY` in the PKCS8 envelope that Web Crypto reads. */
export function sec1ToPkcs8(sec1: Uint8Array): Uint8Array {
  return der(0x30, Uint8Array.of(0x02, 0x01, 0x00), EC_ALGORITHM, der(0x04, sec1))
}

/** The key bytes (PKCS8) of a PEM private key. It accepts `EC PRIVATE KEY` (SEC1) and `PRIVATE KEY` (PKCS8). */
export function pemToPkcs8(pem: string): Uint8Array {
  // A key copied out of a JSON file keeps its newlines as the two characters `\n`.
  const text = pem.replace(/\\n/g, '\n')
  const match = /-----BEGIN ([A-Z ]+)-----([\s\S]+?)-----END \1-----/.exec(text)
  if (!match) throw new Error('The private key is not a PEM key (it should start with -----BEGIN EC PRIVATE KEY-----).')
  const label = match[1]
  const body = base64ToBytes(match[2]!.replace(/\s+/g, ''))
  if (label === 'EC PRIVATE KEY') return sec1ToPkcs8(body)
  if (label === 'PRIVATE KEY') return body
  throw new Error(`Unsupported key type "${label}". Use a Coinbase CDP key made with the ECDSA option.`)
}

export interface SignInput {
  keyName: string
  privateKey: string
  method: string
  host: string
  path: string
  /** Unix seconds. */
  nowSec: number
}

function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** An ES256 JWT for one request, as Coinbase CDP expects it. The `uri` claim holds the method, host and path (no query). */
export async function signCoinbaseJwt(input: SignInput): Promise<string> {
  const header = { alg: 'ES256', kid: input.keyName, nonce: randomNonce(), typ: 'JWT' }
  const claims = {
    sub: input.keyName,
    iss: 'cdp',
    nbf: input.nowSec,
    exp: input.nowSec + TOKEN_LIFETIME_SECONDS,
    uri: `${input.method.toUpperCase()} ${input.host}${input.path}`,
  }
  const signingInput = `${textToBase64Url(JSON.stringify(header))}.${textToBase64Url(JSON.stringify(claims))}`
  const key = await crypto.subtle.importKey('pkcs8', pemToPkcs8(input.privateKey) as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  // Web Crypto returns the raw r||s form that a JWT uses.
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(signingInput))
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(signature))}`
}

// ── Requests ──────────────────────────────────────────────────────────────────

interface Page<T> {
  data: T[]
  pagination?: { next_starting_after?: string | null }
}

interface CoinbaseAccountRecord {
  id: string
  type?: string
  currency?: { code?: string; type?: string } | string | null
}

interface BrokerageMoney {
  value?: unknown
  currency?: unknown
}

interface BrokerageAccountRecord {
  uuid?: unknown
  type?: unknown
  currency?: unknown
  available_balance?: BrokerageMoney | null
  hold?: BrokerageMoney | null
}

interface BrokeragePage {
  accounts: BrokerageAccountRecord[]
  has_next?: unknown
  cursor?: unknown
}

function isFiatAccount(account: CoinbaseAccountRecord): boolean {
  return account.type === 'fiat' || (account.currency !== null && typeof account.currency === 'object' && account.currency.type === 'fiat')
}

const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/

function usdAmount(money: BrokerageMoney | null | undefined): number {
  const amount = typeof money?.value === 'string' && PLAIN_NUMBER.test(money.value) ? Number(money.value) : NaN
  if (money?.currency !== 'USD' || !Number.isFinite(amount)) throw new Error('The USD amount is not usable.')
  return amount
}

function usdWalletsOf(accounts: readonly BrokerageAccountRecord[]): ReadonlyMap<string, number> {
  const wallets = new Map<string, number>()
  for (const { uuid, type, currency, available_balance: available, hold } of accounts) {
    if (type !== 'ACCOUNT_TYPE_FIAT' && currency !== 'USD') continue
    const isForeign = typeof currency === 'string' && currency !== 'USD'
    if (isForeign && [available, hold].every((money) => (money?.currency ?? currency) === currency)) continue
    if (currency !== 'USD' || typeof uuid !== 'string' || uuid === '') throw new Error('The USD account is not usable.')
    wallets.set(uuid, usdAmount(available) + usdAmount(hold))
  }
  return wallets
}

export interface CoinbaseFetchResult {
  records: CoinbaseTransactionRecord[]
  accounts: number
  requests: number
  fiatAccountsSkipped: number
  accountIds: string[]
  usdWallets: ReadonlyMap<string, number> | null
}

export interface CoinbaseFetchOptions {
  /** Read every page of every account, also pages of records already in the file. */
  fullRead?: boolean
}

async function getAnswer<T>(connection: CoinbaseConnection, ctx: ProxyContext, path: string, query: Record<string, string>): Promise<T> {
  const fetchImpl = ctx.fetchImpl ?? fetch
  const token = await signCoinbaseJwt({
    keyName: connection.keyName,
    privateKey: connection.privateKey,
    method: 'GET',
    host: COINBASE_HOST,
    path,
    nowSec: Math.floor(Date.now() / 1000),
  })
  const res = await fetchImpl(`${ctx.workerBase}/api/proxy/coinbase`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ path, query }),
  })
  if (!res.ok) throw new ExchangeApiError(await errorMessage(res, 'Coinbase'), res.status)
  return (await res.json()) as T
}

async function getAll<T>(
  connection: CoinbaseConnection,
  ctx: ProxyContext,
  path: string,
  stopWhen?: (page: T[]) => boolean,
): Promise<{ items: T[]; requests: number }> {
  const items: T[] = []
  let cursor: string | null = null
  let requests = 0
  do {
    const query: Record<string, string> = { limit: String(PAGE_LIMIT) }
    if (cursor) query.starting_after = cursor
    const page: Page<T> = await getAnswer<Page<T>>(connection, ctx, path, query)
    requests++
    items.push(...page.data)
    cursor = page.pagination?.next_starting_after ?? null
    if (cursor && stopWhen?.(page.data)) break
    if (cursor) await sleep(ctx.delayMs ?? 250)
  } while (cursor)
  return { items, requests }
}

async function readUsdWallets(
  connection: CoinbaseConnection,
  ctx: ProxyContext,
): Promise<{ usdWallets: ReadonlyMap<string, number> | null; requests: number }> {
  const accounts: BrokerageAccountRecord[] = []
  const usedCursors = new Set<string>()
  let requests = 0
  try {
    for (let cursor = ''; ; await sleep(ctx.delayMs ?? 250)) {
      requests++
      const page = await getAnswer<BrokeragePage>(connection, ctx, CASH_PATH, { limit: String(CASH_PAGE_LIMIT), ...(cursor ? { cursor } : {}) })
      accounts.push(...page.accounts)
      if (page.has_next === false) break
      if (page.has_next !== true || typeof page.cursor !== 'string' || page.cursor === '' || usedCursors.has(page.cursor)) return { usdWallets: null, requests }
      cursor = page.cursor
      usedCursors.add(cursor)
    }
    const usdWallets = usdWalletsOf(accounts)
    return { usdWallets: usdWallets.size > 0 ? usdWallets : null, requests }
  } catch {
    return { usdWallets: null, requests }
  }
}

export async function fetchCoinbaseRecords(
  connection: CoinbaseConnection,
  ctx: ProxyContext,
  knownExternalIds: ReadonlySet<string>,
  options: CoinbaseFetchOptions = {},
): Promise<CoinbaseFetchResult> {
  const accounts = await getAll<CoinbaseAccountRecord>(connection, ctx, '/v2/accounts')
  let requests = accounts.requests
  const records: CoinbaseTransactionRecord[] = []
  const coinAccounts = accounts.items.filter((account) => !isFiatAccount(account))
  const isDone = (page: CoinbaseTransactionRecord[]): boolean =>
    page.length > 0 && page.every((r) => knownExternalIds.has(`coinbase:${r.id}`) || !isMappedCoinbaseType(r.type))

  for (const account of coinAccounts) {
    const result = await getAll<CoinbaseTransactionRecord>(connection, ctx, `/v2/accounts/${account.id}/transactions`, options.fullRead ? undefined : isDone)
    requests += result.requests
    records.push(...result.items)
    await sleep(ctx.delayMs ?? 250)
  }
  const cash = await readUsdWallets(connection, ctx)
  return {
    records,
    accounts: coinAccounts.length,
    requests: requests + cash.requests,
    fiatAccountsSkipped: accounts.items.length - coinAccounts.length,
    accountIds: accounts.items.map((account) => account.id),
    usdWallets: cash.usdWallets,
  }
}
