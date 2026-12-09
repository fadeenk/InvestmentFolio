import type { CoinbaseTransactionRecord } from '~/utils/cryptoTransactions'

/** A completed Coinbase record dated 2024-03-10 unless `partial` says otherwise. */
export function coinbaseRecord(
  partial: Partial<CoinbaseTransactionRecord> & Pick<CoinbaseTransactionRecord, 'id' | 'type'>,
  coin: string,
  amount: string,
  usd: string,
): CoinbaseTransactionRecord {
  return {
    status: 'completed',
    amount: { amount, currency: coin },
    native_amount: { amount: usd, currency: 'USD' },
    created_at: '2024-03-10T12:00:00Z',
    ...partial,
  }
}

/** The three real Coinbase migrations: dates and amounts as Coinbase listed them, USD values made up. */
export const MIGRATIONS = {
  maticToPol: [
    coinbaseRecord({ id: 'mig-matic', type: 'asset_migration', created_at: '2025-10-15T14:00:00Z' }, 'MATIC', '-94.73824968', '-18.95'),
    coinbaseRecord({ id: 'mig-pol', type: 'asset_migration', created_at: '2025-10-15T14:00:02Z' }, 'POL', '94.738249686', '18.95'),
  ],
  daiToUsds: [
    coinbaseRecord({ id: 'mig-dai', type: 'asset_migration', created_at: '2026-05-06T09:30:00Z' }, 'DAI', '-0.00000489', '-0.00'),
    coinbaseRecord({ id: 'mig-usds', type: 'asset_migration', created_at: '2026-05-06T09:30:01Z' }, 'USDS', '0.00000489', '0.00'),
  ],
  mkrToSky: [
    coinbaseRecord({ id: 'mig-mkr', type: 'asset_migration', created_at: '2026-01-14T18:00:00Z' }, 'MKR', '-0.00000098', '-0.00'),
    coinbaseRecord({ id: 'mig-sky', type: 'asset_migration', created_at: '2026-01-14T18:00:01Z' }, 'SKY', '0.02352', '0.00'),
  ],
} satisfies Record<string, CoinbaseTransactionRecord[]>
