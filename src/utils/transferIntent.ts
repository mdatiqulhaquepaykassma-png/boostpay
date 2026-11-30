import type { TransferIntent } from '../types';

/** Read the server-locked P2P quote without consulting today's display FX rate. */
export function getTransferIntent(record: any): TransferIntent | null {
  const raw = record?.transferIntent ?? record?.metadata?.transferIntent;
  if (!raw || typeof raw !== 'object') return null;

  const entryAmount = Number(raw.entryAmount);
  const currency = String(raw.currency || '').toUpperCase();
  const rate = Number(raw.rate);
  if (!Number.isFinite(entryAmount) || entryAmount <= 0 || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(rate) || rate <= 0) {
    return null;
  }

  const usdAmount = Number(raw.usdAmount ?? record?.amount);
  return {
    entryAmount,
    currency,
    rate,
    ...(Number.isFinite(usdAmount) && usdAmount >= 0 ? { usdAmount } : {}),
  };
}

/** P2P entry amounts are capped at two decimals by the transfer endpoint. */
export function formatTransferAmount(intent: TransferIntent): string {
  const amount = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(intent.entryAmount);
  return `${amount} ${intent.currency}`;
}

export function formatLockedUsdAmount(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0);
}

/** FX quote direction is always USD→entered currency (for example, 1 USD = 120 BDT). */
export function formatTransferRate(intent: TransferIntent): string {
  const rate = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 8,
  }).format(intent.rate);
  return `1 USD = ${rate} ${intent.currency}`;
}
