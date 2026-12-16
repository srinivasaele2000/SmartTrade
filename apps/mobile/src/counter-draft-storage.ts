import * as FileSystem from 'expo-file-system/legacy';
import type {CounterDraft} from './counter-drafts';

function path(accountId: number) {
  if (!FileSystem.documentDirectory) throw new Error('Draft storage is unavailable.');
  return `${FileSystem.documentDirectory}counter-drafts-${accountId}.json`;
}

export async function readCounterDrafts(accountId: number): Promise<CounterDraft[]> {
  const uri = path(accountId);
  if (!(await FileSystem.getInfoAsync(uri)).exists) return [];
  return JSON.parse(await FileSystem.readAsStringAsync(uri));
}

export async function writeCounterDrafts(accountId: number, drafts: CounterDraft[]) {
  const uri = path(accountId);
  await FileSystem.writeAsStringAsync(uri, JSON.stringify(drafts));
}
