import { requestApi } from './api.ts';

export function staffMobileDigits(value: string): string {
  const digits = value.replace(/\D/g, '');
  return (/^91\d{10}$/.test(digits) ? digits.slice(2) : digits).slice(0, 10);
}

export type StaffAccount = { id: number; account_type: string; staff_profile?: { state: string; roles: string[]; permissions: string[] } | null };
export type LoginResponse = { access: string; refresh: string; expires_in: number; account: StaffAccount };

export async function developmentAvailable(base: string, developmentBuild: boolean, hostname: string): Promise<boolean> {
  if (!developmentBuild || !['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return false;
  try { return (await requestApi<{ enabled: boolean }>(base, '/auth/dev-login')).enabled === true; }
  catch { return false; }
}

export async function confirmStaffAccount(base: string, token: string, signal?: AbortSignal) {
  const {account} = await requestApi<{ account: StaffAccount }>(base, '/auth/me', token, {signal});
  if (account.account_type !== 'STAFF' || account.staff_profile?.state !== 'ACTIVE') {
    throw new Error('Sign in with an active staff profile.');
  }
  return account;
}

export async function loadStaffSession(base: string, payload: LoginResponse) {
  if (!payload.refresh || !payload.access || !Number.isFinite(payload.expires_in) || payload.expires_in <= 0) throw new Error('Could not confirm your sign-in. Try again.');
  return { ...payload, account: await confirmStaffAccount(base, payload.access) };
}

export async function developmentOtpAvailable(base: string, developmentBuild: boolean, hostname: string): Promise<boolean> {
  if (!developmentBuild || !['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return false;
  try { return (await requestApi<{ enabled: boolean }>(base, '/auth/otp/request')).enabled === true; }
  catch { return false; }
}
export type OtpAcknowledgement = { status: string; authentication_mode?: string };
export function otpAcknowledgementMessage(response: OtpAcknowledgement): string {
  return response.authentication_mode === 'development_otp'
    ? 'Test sign-in: no SMS was sent. Enter any code to continue.'
    : 'If your number is registered for staff access, you’ll receive a sign-in code.';
}
