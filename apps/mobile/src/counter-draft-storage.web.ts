import type {CounterDraft} from './counter-drafts';

const key = (accountId: number) => `smarttrade.counter-drafts.${accountId}`;

export async function readCounterDrafts(accountId: number): Promise<CounterDraft[]> {
  const raw = window.localStorage.getItem(key(accountId));
  return raw ? JSON.parse(raw) : [];
}

export async function writeCounterDrafts(accountId: number, drafts: CounterDraft[]) {
  window.localStorage.setItem(key(accountId), JSON.stringify(drafts));
}
