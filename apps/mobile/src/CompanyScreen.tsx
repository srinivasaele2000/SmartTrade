import {font, trade} from './trade-theme';
import {StickyBottomBar} from './StickyBottomBar';
import {Button as Action} from './Button';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {useScrollToTop} from './useScrollToTop';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiClient, ApiError } from './api';
import { blankProfile, emailStatus, submissionGuidance, confirmReply, fields, loadCompany, saveProfile, statusLabel, type ProfileInput, type CompanyContext } from './company';
import { useSession } from './session';
import { useResource } from './useResource';
import CompanyCatalogue from './CompanyCatalogue';
import CompanyAuthorizations from './CompanyAuthorizations';
import { indianPinDigits, INDIAN_PIN, istDateTime, PIN_HELP } from './india';
import LocalFileVault from './LocalFileVault';

type Tab = 'Dashboard' | 'Profile' | 'Documents' | 'Email' | 'Application' | 'Catalogue' | 'Dealers';

export default function CompanyScreen({ api }: { api: ApiClient }) {
  const session = useSession();
  if (session.account?.account_type !== 'COMPANY' || !session.token) return <View style={s.card}><Text style={{color: trade.ink}} accessibilityRole="alert">Sign in with an active company account to manage your company profile.</Text></View>;
  return <Workspace api={api} token={session.token} accountId={session.account.id} expired={session.revalidateSession} />;
}
function Workspace({ api, token, accountId, expired }: { api: ApiClient; token: string; accountId: number; expired: () => void }) {
  const [tab, setTab] = useState<Tab>('Dashboard');
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  useScrollToTop(tab, scroll);
  const result = useResource(useCallback(async signal => {
    try { return await loadCompany(api, token, signal); }
    catch (error) { if (error instanceof ApiError && error.status === 401) expired(); throw error; }
  }, [api, token, expired]));
  const lastContext = useRef<CompanyContext | null>(null);
  if (result.state.status === 'ready') lastContext.current = result.state.data;
  // A token refresh must not unmount the catalogue and lose unsaved forms.
  // Keep previous context only while loading; errors and sign-out remain closed.
  const context = result.state.status === 'ready' ? result.state.data : result.state.status === 'loading' ? lastContext.current : null;
  const company = context?.company, verification = context?.verification;
  const [form, setForm] = useState<ProfileInput>(blankProfile);
  const [busy, setBusy] = useState(''), [message, setMessage] = useState(''), [error, setError] = useState('');
  const [emailCode, setEmailCode] = useState(''), [reviewReason, setReviewReason] = useState('');
  useEffect(() => {
    setForm(company ? Object.fromEntries(fields.map(([key]) => [key, company[key]])) as ProfileInput : blankProfile());
  }, [company]);

  async function perform(name: string, operation: () => Promise<string>) {
    setBusy(name); setError(''); setMessage('');
    try { setMessage(await operation()); result.retry(); }
    catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) expired();
      setError(failure instanceof Error ? failure.message : 'Request failed. Please retry.');
    } finally { setBusy(''); }
  }
  const ready = result.state.status === 'ready';
  if (tab === 'Dealers' && company) return <View style={{flex:1}}><Action variant="tertiary" icon="back" title="Back to company dashboard" onPress={() => { setTab('Dashboard'); result.retry(); }} /><CompanyAuthorizations api={api} token={token} writable={company.can_publish_catalogue} expired={expired} refreshCompany={result.retry} /></View>;
  if (tab === 'Catalogue' && company) return <View style={{flex:1}}><Action variant="tertiary" icon="back" title="Back to company dashboard" onPress={() => { setTab('Dashboard'); result.retry(); }} /><CompanyCatalogue api={api} token={token} writable={company.can_publish_catalogue} expired={expired} refreshCompany={result.retry} /></View>;
  return <View style={s.screen}><ScrollView ref={scroll} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <Text style={s.kicker}>COMPANY WORKSPACE</Text><Text accessibilityRole="header" style={s.title}>{company?.trading_name || company?.legal_name || 'Your company'}</Text>
    <View style={s.tabs}>{(['Dashboard', 'Profile', 'Documents', 'Email', 'Application', 'Catalogue', 'Dealers'] as Tab[]).map(name => <Action key={name} variant="navigation" selected={tab === name} disabled={Boolean(busy)} onPress={() => setTab(name)} title={name} />)}</View>
    <Action variant="tertiary" icon="refresh" title="Refresh company status" disabled={Boolean(busy)} onPress={() => { setMessage(''); setError(''); result.retry(); }} />
    {result.state.status === 'loading' && <ActivityIndicator accessibilityLabel="Loading company status" />}
    {result.state.status === 'error' && <View style={s.card}><Text accessibilityRole="alert" style={s.error}>{result.state.message}</Text><Action variant="tertiary" icon="refresh" title="Retry company request" onPress={result.retry} /></View>}
    {message !== '' && <Text accessibilityLiveRegion="polite" style={s.notice}>{message}</Text>}
    {error !== '' && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
    {busy !== '' && <View style={s.card}><ActivityIndicator /><Text style={{color: trade.ink}} accessibilityLiveRegion="polite">Saving request…</Text></View>}
    {ready && !company && tab !== 'Profile' && <View style={s.card}><Text style={s.heading}>Register your company</Text><Text style={s.body}>This account has no company profile. One company may be linked to this account.</Text><Action variant="secondary" title="Complete company registration" onPress={() => setTab('Profile')} /></View>}
    {ready && tab === 'Profile' && <View style={s.card}><Text accessibilityRole="header" style={s.heading}>{company ? 'Company profile' : 'Company registration'}</Text>{company && !verification?.can_edit && <Text style={s.notice}>You can view these details. Editing is unavailable while your profile is in its current status.</Text>}
      {fields.map(([key, label, max]) => <View style={s.field} key={key}><Text style={s.label}>{label}{key === 'legal_name' || key === 'company_email' ? ' *' : ''}</Text><TextInput placeholderTextColor={trade.secondary} accessibilityLabel={label} style={[s.input, company && !verification?.can_edit && s.readonly]} value={form[key]} onChangeText={value => setForm(current => ({ ...current, [key]: key === 'pin_code' ? indianPinDigits(value) : value }))} maxLength={max} editable={!busy && (!company || verification?.can_edit)} autoCorrect={false} autoCapitalize={key === 'company_email' || key === 'website' ? 'none' : 'sentences'} keyboardType={key === 'company_email' ? 'email-address' : key === 'website' ? 'url' : key === 'pin_code' ? 'number-pad' : 'default'} multiline={key === 'address_line'} />{key === 'pin_code' && <Text style={form.pin_code && !INDIAN_PIN.test(form.pin_code) ? s.error : s.body}>{PIN_HELP}</Text>}</View>)}
      <Text style={s.body}>* Required. Changing company email clears its previous verification.</Text>
    </View>}
    {company && verification && tab === 'Dashboard' && <>
      <View style={s.card}><Text style={s.label}>Verification status</Text><Text style={s.heading}>{statusLabel(company)}</Text><Text style={{color: trade.ink}}>Activity: {company.activity_state}</Text><Text style={{color: trade.ink}}>Publishing: {company.can_publish_catalogue ? 'Eligible under current company status' : 'Not permitted'}</Text>{company.activity_state === 'SUSPENDED' && <Text style={s.notice}>Company activity is suspended. Your account is not automatically blocked. Status and permitted review requests remain available.</Text>}</View>
      <View style={s.card}><Text style={s.heading}>Profile summary</Text><Text style={{color: trade.ink}}>{company.legal_name}</Text><Text style={{color: trade.ink}}>{company.company_email}</Text><Text style={{color: trade.ink}}>{company.registration_number || 'Registration number not provided'}</Text><Text style={{color: trade.ink}}>GSTIN: {company.gstin || 'Not provided'} · PAN: {company.pan || 'Not provided'}</Text><Text style={{color: trade.ink}}>{[company.address_line, company.area, company.district, company.pin_code, company.state_or_region, 'India'].filter(Boolean).join(', ') || 'Address not provided'}</Text></View>
      <View style={s.card}><Text style={s.heading}>Verification checklist</Text><Text style={{color: trade.ink}}>Email: {emailStatus(context!)}</Text><Text style={{color: trade.ink}}>Documents uploaded: {verification.documents.length}</Text><Text style={{color: trade.ink}}>Document policy: {verification.document_policy.configured ? 'Configured' : 'Not configured'}</Text><Text style={{color: trade.ink}}>Application: {verification.application?.status ?? 'Not submitted'}</Text>{verification.missing_document_types.length > 0 && <Text style={{color: trade.ink}}>Missing: {verification.missing_document_types.join(', ')}</Text>}</View>
    </>}
    {tab === 'Documents' && <><LocalFileVault category="company_document" ownerKey={`account-${accountId}-company-documents`} legacyOwnerKey={company ? `company-${company.id}` : undefined} title="Company documents on this device" description={verification ? `Keep local working copies for ${verification.document_policy.required_types.join(', ') || 'company records'}. Local copies do not satisfy verification submission requirements.` : 'Company status is unavailable offline. Device-local working documents remain accessible and do not satisfy verification submission requirements.'} allowedMimeTypes={verification?.document_policy.allowed_mime_types?.length ? verification.document_policy.allowed_mime_types : ['application/pdf','image/jpeg','image/png']} maxBytes={verification?.document_policy.max_bytes ?? undefined} />{company && verification && <View style={s.card}><Text accessibilityRole="header" style={s.heading}>Documents already sent for review</Text><Text style={s.notice}>Review staff can see the documents below. Files saved only on your phone are private and are not sent for review.</Text>{verification.documents.length === 0 ? <Text style={{color: trade.ink}}>No documents have been sent for review. Saving a copy on this device does not submit it.</Text> : verification.documents.map(doc => <View key={doc.id} style={s.document}><Text style={s.label}>{doc.document_type}</Text><Text style={{color: trade.ink}}>{doc.original_filename}</Text><Text style={{color: trade.ink}}>{doc.content_type} · {doc.size_bytes} bytes</Text><Text style={{color: trade.ink}}>{doc.verification_case_id ? `Attached to application ${doc.verification_case_id}` : 'Previously uploaded; not yet submitted for verification'}</Text></View>)}</View>}</>}
    {company && verification && tab === 'Email' && <View style={s.card}><Text style={s.heading}>Company email verification</Text><Text style={{color: trade.ink}}>{company.company_email}</Text><Text style={{color: trade.ink}}>{emailStatus(context!)}</Text>
      {!verification.email_provider_configured && !company.email_verified_at && <Text style={s.error}>Company email delivery is not configured locally. Enable the guarded local email simulation for development. No external provider is required.</Text>}
      {verification.email_verification_mode === 'development_email' && <Text style={s.notice}>LOCAL SIMULATION: no email is sent. Enter any non-empty test code. This does not verify real email ownership and is disabled outside local DEBUG mode.</Text>}
      <Action variant="primary" icon="send" loading={busy === 'email'} title={verification.email_verification_mode === 'development_email' ? 'Start local email simulation' : 'Send company email code'} disabled={Boolean(busy) || !verification.email_provider_configured || !verification.can_verify_email || Boolean(verification.email_ready) || company.activity_state === 'SUSPENDED'} onPress={() => void perform('email', async () => { const response = await api.post('/companies/me/email-verification/request', {}, token) as { status: string }; confirmReply(response, { status: 'string' }); return `Email request: ${response.status}.`; })} />
      <TextInput placeholderTextColor={trade.secondary} accessibilityLabel="Company email code" style={s.input} value={emailCode} onChangeText={setEmailCode} autoCapitalize="none" autoCorrect={false} editable={!busy && company.activity_state !== 'SUSPENDED'} maxLength={256} placeholder="Code from the company email" />
      <Action variant="primary" icon="check" loading={busy === 'email'} title="Confirm company email" disabled={Boolean(busy) || !emailCode.trim() || !verification.email_provider_configured || !verification.can_verify_email || company.activity_state === 'SUSPENDED' || Boolean(verification.email_ready)} onPress={() => void perform('email', async () => { const response = await api.post('/companies/me/email-verification/confirm', { code: emailCode.trim() }, token) as { company?: { id?: number } }; confirmReply(response.company, { id: 'number' }); setEmailCode(''); return verification.email_verification_mode === 'development_email' ? 'Local email simulation recorded. Real email ownership remains unverified.' : 'Company email verification confirmed by server.'; })} />
    </View>}
    {company && verification && tab === 'Application' && <View style={s.card}><Text accessibilityRole="header" style={s.heading}>Verification application</Text><Text style={{color: trade.ink}}>Company: {statusLabel(company)}</Text>{verification.application ? <><Text style={{color: trade.ink}}>Application {verification.application.id}: {verification.application.status}</Text><Text style={{color: trade.ink}}>Submitted: {istDateTime(verification.application.submitted_at)}</Text>{verification.application.reviewed_at && <Text style={{color: trade.ink}}>Reviewed: {istDateTime(verification.application.reviewed_at)}</Text>}{verification.application.decision_reason !== '' && <Text style={{color: trade.ink}}>Decision reason: {verification.application.decision_reason}</Text>}</> : <Text style={{color: trade.ink}}>No verification application has been submitted.</Text>}
      {!verification.can_submit && <Text style={s.notice}>{submissionGuidance(context!)}</Text>}
      {verification.documents.length === 0 && <Text style={s.error}>Device-only documents cannot be submitted to staff. This workflow is intentionally blocked until future secure server document storage is approved.</Text>}
      <Action variant="primary" icon="send" loading={busy === 'submission'} title="Submit verification application" disabled={Boolean(busy) || !verification.can_submit} onPress={() => void perform('submission', async () => { const response = await api.post('/companies/me/verification-submissions', {}, token) as { case_id: number; status: string }; confirmReply(response, { case_id: 'number', status: 'string' }); return `Application ${response.case_id} submitted: ${response.status}.`; })} />
      {verification.can_request_review && <><Text style={s.heading}>Ask us to review this decision</Text><Text style={s.body}>Tell us why you’d like another review. Your access stays the same while we consider your request.</Text><TextInput placeholderTextColor={trade.secondary} accessibilityLabel="Review request reason" style={s.input} multiline value={reviewReason} onChangeText={setReviewReason} maxLength={4000} editable={!busy} /><Action variant="primary" icon="send" loading={busy === 'review'} title="Submit review request" disabled={Boolean(busy) || !reviewReason.trim()} onPress={() => void perform('review', async () => { const response = await api.post('/companies/me/review-requests', { reason: reviewReason.trim() }, token) as { id: number; state: string }; confirmReply(response, { id: 'number', state: 'string' }); setReviewReason(''); return `Review request ${response.id}: ${response.state}.`; })} /></>}
      {verification.review_requests.map(item => <View key={item.id} style={s.document}><Text style={{color: trade.ink}}>Review request {item.id}: {item.state}</Text><Text style={{color: trade.ink}}>{item.reason}</Text><Text style={{color: trade.ink}}>{istDateTime(item.submitted_at)}</Text></View>)}
    </View>}
  </ScrollView>{ready && tab === 'Profile' && <StickyBottomBar><Action variant="primary" icon="save" loading={busy === 'profile'} title={company ? 'Save company profile' : 'Register company'} disabled={Boolean(busy) || Boolean(company && !verification?.can_edit)} onPress={() => void perform('profile', async () => { await saveProfile(api, token, form, !company); return company ? 'Company profile saved.' : 'Company registered. Verification remains pending.'; })} /></StickyBottomBar>}</View>;
}
const s = StyleSheet.create({
  screen: {flex: 1},
  content: { padding: trade.gutter, gap: 8, paddingBottom: 64 }, kicker: {fontFamily: font.bold, color: trade.accent, letterSpacing: 1.5, }, title: {fontFamily: font.displayHeavy, fontSize: 17, color: trade.ink }, heading: {fontFamily: font.displayBold, fontSize: 14, color: trade.ink, }, body: {fontFamily: font.regular, color: trade.secondary, fontSize: 13, lineHeight: 19 },
  card: { backgroundColor: trade.surface, padding: trade.gutter, gap: 8, borderRadius: 16, borderWidth: 1, borderColor: trade.border }, field: { gap: 6 }, label: {fontFamily: font.bold, color: trade.heading }, input: {fontFamily: font.regular, minHeight: 48, padding: 12, borderRadius: 10, borderColor: trade.border, borderWidth: 1, color: trade.ink, fontSize: 13 }, readonly: { backgroundColor: trade.input }, tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, tab: { padding: 12, borderRadius: 9, borderColor: "rgba(148, 163, 184, 0.20)", borderWidth: 1, backgroundColor: trade.surface },     error: { color: trade.danger, lineHeight: 19 }, notice: { padding: 12, backgroundColor: trade.successTint, color: trade.heading, lineHeight: 19 }, document: { gap: 6, borderTopWidth: 1, borderColor: trade.border, paddingTop: 12 },
});
