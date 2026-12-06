import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';
import { AppState, Platform } from 'react-native';
import { ApiClient, SessionRejected } from './api';
import { account as loadAccount, type Account, type Tokens } from './auth';

type ExpectedAccount = {role: Account['account_type']; mobile: string};
type Session = { token: string | null; account: Account | null; restoring: boolean; offline: boolean; requiresSignIn: boolean; message: string; establishSession: (issued: Tokens, expected?: ExpectedAccount) => Promise<Account>; clearSession: () => void; revalidateSession: () => void; signOut: () => Promise<void> };
const Context = createContext<Session | null>(null);
const SESSION_KEY = 'smarttrade.session.v1';
type PersistedSession = { tokens: Tokens; account: Account };
function validPersisted(value: unknown): value is PersistedSession {
  if (!value || typeof value !== 'object') return false;
  const item = value as { tokens?: Partial<Tokens>; account?: Partial<Account> };
  return typeof item.tokens?.access === 'string' && Boolean(item.tokens.access) && typeof item.tokens?.refresh === 'string' && Boolean(item.tokens.refresh) && typeof item.tokens?.expires_in === 'number' && typeof item.account?.id === 'number' && typeof item.account?.account_type === 'string' && typeof item.account?.access_state === 'string';
}
async function persist(tokens: Tokens, account: Account) {
  const value = JSON.stringify({ tokens, account });
  if (Platform.OS === 'web') {
    try { window.localStorage.setItem(SESSION_KEY, value); window.sessionStorage.removeItem(SESSION_KEY); } catch { /* Keep the current session in memory. */ }
  } else await SecureStore.setItemAsync(SESSION_KEY, value);
}
async function deleteSavedSession() {
  if (Platform.OS === 'web') {
    try { window.localStorage.removeItem(SESSION_KEY); window.sessionStorage.removeItem(SESSION_KEY); } catch { /* Browser storage is unavailable. */ }
  } else await SecureStore.deleteItemAsync(SESSION_KEY);
}
async function readSavedSession() {
  if (Platform.OS !== 'web') return SecureStore.getItemAsync(SESSION_KEY);
  try { return window.localStorage.getItem(SESSION_KEY) ?? window.sessionStorage.getItem(SESSION_KEY); } catch { return null; }
}
export function SessionProvider({ api, children }: { api: ApiClient; children: ReactNode }) {
  const [session, setSession] = useState<Tokens | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [message, setMessage] = useState('');
  const [requiresSignIn, setRequiresSignIn] = useState(false);
  const [offline, setOffline] = useState(false);
  const revalidationRunner = useRef<() => void>(()=>{});
  const revalidateSession = useCallback(() => revalidationRunner.current(), []);
  const generation = useRef(0);
  const storageQueue = useRef(Promise.resolve());
  const enqueueStorage = useCallback((write: () => Promise<void>) => {
    const next = storageQueue.current.then(write);
    storageQueue.current = next.catch(() => {});
    return next;
  }, []);
  const installing = useRef(false);
  const clearSession = useCallback(() => {
    generation.current++;
    api.clearSession();
    setSession(null); setAccount(null); setRestoring(false); setRequiresSignIn(true);
    return enqueueStorage(deleteSavedSession);
  }, [api, enqueueStorage]);
  const install = useCallback((tokens: Tokens, profile: Account, revision: number) => {
    let savedTokens = tokens;
    const saveProfile = async (updated = profile) => {
      profile = updated;
      await enqueueStorage(async () => {
        if (revision === generation.current) await persist(savedTokens, profile);
      });
    };
    api.manageSession(tokens, async pair => {
      savedTokens = {...savedTokens, ...pair};
      try {await saveProfile();} catch {setMessage('Your renewed session could not be saved on this device.');}
    }, () => {
      if (revision !== generation.current) return;
      void clearSession().catch(() => setMessage('Could not clear the saved session on this device.'));
      setMessage('Please sign in again to continue.');
    });
    return saveProfile;
  }, [api, clearSession, enqueueStorage]);
  const saveProfileRef = useRef<(profile: Account) => Promise<void>>(async () => {});
  useEffect(() => {
    let cancelled = false;
    const revision = generation.current;
    const current = () => !cancelled && revision === generation.current;
    void readSavedSession().then(async raw => {
      if (!raw || !current()) return;
      let saved: PersistedSession;
      try {
        const value: unknown = JSON.parse(raw);
        if (!validPersisted(value)) throw new Error('Invalid saved session.');
        saved = value;
      } catch {
        await clearSession();
        return;
      }
      const saveProfile = install(saved.tokens, saved.account, revision);
      saveProfileRef.current = saveProfile;
      try {
        const profile = await loadAccount(api, saved.tokens.access);
        if (!current()) return;
        setSession(saved.tokens); setAccount(profile); setOffline(false);
        await saveProfile(profile);
      } catch (error) {
        if (!current() || error instanceof SessionRejected) return;
        setSession(saved.tokens); setAccount(saved.account); setOffline(true);
        setMessage('Could not verify your session right now. We’ll retry when you reconnect.');
      }
    }).catch(() => { if (current()) setMessage('We couldn’t restore your sign-in. Please try again.'); })
      .finally(() => { if (current()) setRestoring(false); });
    return () => { cancelled = true; };
  }, [api, clearSession, install]);
  async function establishSession(issued: Tokens, expected?: ExpectedAccount) {
    const id = generation.current;
    const profile = await loadAccount(api, issued.access);
    if (id !== generation.current) throw new Error('Sign-in changed. Please try again.');
    if (expected && (profile.account_type !== expected.role || profile.mobile_e164 !== expected.mobile ||
      (expected.role === 'STAFF' && profile.staff_profile?.state !== 'ACTIVE'))) {
      throw new Error('The server returned a different identity. Check the demo account configuration.');
    }
    installing.current = true;
    const revision = ++generation.current;
    try {
      await enqueueStorage(() => persist(issued, profile));
      if (revision !== generation.current) throw new Error('Sign-in changed. Please try again.');
      saveProfileRef.current = install(issued, profile, revision);
      setAccount(profile); setSession(issued); setOffline(false); setMessage(''); setRequiresSignIn(false); setRestoring(false);
      return profile;
    } finally {installing.current = false;}
  }
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    let inFlight = false;
    const revalidate = async () => {
      if(inFlight || cancelled || installing.current)return;
      const revision = generation.current;
      inFlight=true;
      try {
        const profile = await loadAccount(api, session.access);
        if (!cancelled && revision === generation.current) {
          setAccount(profile); setOffline(false); setMessage('');
          await saveProfileRef.current(profile);
        }
      } catch(error) {
        if (!cancelled && revision === generation.current) {
          if (!(error instanceof SessionRejected)) {setOffline(true);setMessage('Could not verify your session right now. We’ll retry when you reconnect.');}
        }
      } finally {inFlight=false;}
    };
    const timer = setInterval(() => void revalidate(), offline ? 15000 : 60000);
    const active = AppState.addEventListener('change',state=>{if(state==='active')void revalidate();});
    const reconnect = () => void revalidate();
    const disconnect = () => {
      setOffline(true);
      setMessage('You’re offline. Saved documents are still available.');
    };
    if (Platform.OS === 'web') {
      window.addEventListener('online', reconnect);
      window.addEventListener('offline', disconnect);
      if (window.navigator?.onLine === false) disconnect();
    }
    revalidationRunner.current=()=>void revalidate();
    return () => {
      cancelled = true; clearInterval(timer); active.remove();
      if (Platform.OS === 'web') {
        window.removeEventListener('online', reconnect);
        window.removeEventListener('offline', disconnect);
      }
      revalidationRunner.current=()=>{};
    };
  }, [session, api, clearSession, offline, enqueueStorage]);
  async function signOut() {
    const access = session ? api.currentAccess(session.access) : null;
    const cleared = clearSession();
    const revision = generation.current;
    setMessage('');
    try { await cleared; }
    catch { if (revision === generation.current) setMessage('Could not clear the saved session on this device.'); }
    if (access) {
      try { await api.post('/auth/logout', {}, access); }
      catch { if (revision === generation.current) setMessage('We couldn’t confirm sign-out online.'); }
    }
  }
  return <Context.Provider value={{ token: session?.access ?? null, account, restoring, offline, requiresSignIn, message, establishSession, clearSession, revalidateSession, signOut }}>{children}</Context.Provider>;
}
export function useSession() {
  const session = useContext(Context);
  if (!session) throw new Error('Missing session provider.');
  return session;
}
