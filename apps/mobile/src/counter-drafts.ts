import type {Estimate, EstimateLine} from './dealer-estimates';
import {inr} from './india';

export type CounterDraft = {
  id: number; items: EstimateLine[]; customer: string; mobile: string;
  discount: string; rate: string; mode: Estimate['gst_type'];
  saved?: Estimate; dirty: boolean; total: string;
};

export function hasCounterDetails(draft: Pick<CounterDraft, 'items' | 'customer' | 'mobile'>) {
  return Boolean(draft.items.length || draft.customer.trim() || draft.mobile);
}

export function counterDraftLabel(draft: CounterDraft) {
  const count = draft.items.length;
  const name = draft.customer.trim();
  if (name) return `${name.length > 28 ? name.slice(0, 27) + '…' : name} · ${count}`;
  if (!hasCounterDetails(draft)) return 'New cart';
  return `Draft ${draft.id} · ${count} ${count === 1 ? 'item' : 'items'} · ${inr(draft.total)}`;
}
