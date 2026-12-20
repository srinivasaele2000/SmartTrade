import {businessLabel} from './businessCopy';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReviewRequests from "./ReviewRequests";
import Catalogue from "./Catalogue";
import CatalogueSubCategories from "./CatalogueSubCategories";
import CatalogueCategories from "./CatalogueCategories";
import PriorityItems from "./PriorityItems";
import Distributors from "./Distributors";
import CatalogueVault from "./CatalogueVault";
import DealerDirectory from "./DealerDirectory";
import SupportInbox, {useSupportUnread} from "./SupportInbox";
import DealerBanners from "./DealerBanners";
import Dealers from "./Dealers";
import Enquiries from "./Enquiries";
import Orders from "./Orders";
import AuditHistory from './AuditHistory';
import { ApiError, apiResponse, clearSession, ensureList, onSessionExpired, requestApi, restoreSession, saveSession } from "./api";
import { pages, pageFromHash } from "./navigation";

import { confirmStaffAccount, developmentAvailable, developmentOtpAvailable, otpAcknowledgementMessage, loadStaffSession, staffMobileDigits } from './auth';
import type { StaffAccount as Account, LoginResponse, OtpAcknowledgement } from './auth';
import { istDateTime } from './india';
import { apkDownloadUrl, loadApkMetadata } from './apkDownload';

const navigationGroups = [
  {label: 'Workspace', ids: ['overview']},
  {label: 'Network', ids: ['verification', 'review-requests', 'dealers', 'dealer-directory', 'distributors']},
  {label: 'Catalogue', ids: ['catalogue', 'priority-items', 'sub-categories', 'categories', 'catalogues', 'banners']},
  {label: 'Operations', ids: ['messages', 'enquiries', 'orders', 'audit']},
] as const;
type DocumentItem = {
  id: number;
  document_type: string;
  original_filename: string;
  content_type: string;
  size_bytes: number;
  uploaded_at: string;
};
type Company = {
  id: number;
  legal_name: string;
  trading_name: string;
  registration_number: string;
  tax_registration_number: string;
  gstin: string;
  pan: string;
  authorized_person_name: string;
  company_email: string;
  email_verified_at: string | null;
  address_line: string;
  pin_code: string;
  area: string;
  district: string;
  state_or_region: string;
  website: string;
  verification_state: string;
  activity_state: string;
  created_at: string;
};
type VerificationCase = {
  email_verification_mode?: "provider_verified" | "development_simulated" | "unverified";
  id: number;
  company_id: number;
  legal_name: string;
  company_email: string;
  status: string;
  submitted_at: string;
  assigned_reviewer_account_id: number | null;
  document_types: string[];
  company: Company;
  documents: DocumentItem[];
};

const API_BASE = (import.meta.env.VITE_API_BASE_URL?.trim()
  || (import.meta.env.DEV ? "/api/v1" : "https://admin.smarttradepro.tech/api/v1")).replace(/\/+$/, "");

const apiRequest = <T,>(path: string, token?: string, init: RequestInit = {}) => requestApi<T>(API_BASE, path, token, init);

function formatDate(value: string) {
  return istDateTime(value);
}

function App() {
  const [page, setPage] = useState(() => pageFromHash(window.location.hash, window.location.pathname));
  const currentPage = pages.find(item => item.id === page)!;
  const [sessionMessage, setSessionMessage] = useState("");
  const [mobile, setMobile] = useState("");
  const [apkMetadata, setApkMetadata] = useState<Awaited<ReturnType<typeof loadApkMetadata>>>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadApkMetadata(controller.signal).then(metadata => {
      if (!controller.signal.aborted) setApkMetadata(metadata);
    }).catch(() => { /* The download is optional when the release is unavailable. */ });
    return () => controller.abort();
  }, []);
  const [otp, setOtp] = useState("");
  const [otpRequested, setOtpRequested] = useState(false);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [devAuthEnabled, setDevAuthEnabled] = useState(false);
  const [devOtpEnabled, setDevOtpEnabled] = useState(false);
  const [restoreAttempt, retryRestore] = useState(0);
  const [restoring, setRestoring] = useState(true);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);

  const [loginMessage, setLoginMessage] = useState("");
  const [apiStatus, setApiStatus] = useState<"checking" | "connected" | "unavailable">("checking");
  const [healthAttempt, setHealthAttempt] = useState(0);
  const queueLoadId = useRef(0);
  const [cases, setCases] = useState<VerificationCase[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [queueState, setQueueState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [queueError, setQueueError] = useState("");
  const [actionMessage, setActionMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [claimBusy, setClaimBusy] = useState(false);
  const [documentBusy, setDocumentBusy] = useState<number | null>(null);
  const [decision, setDecision] = useState<"APPROVE" | "REJECT" | null>(null);
  const [reason, setReason] = useState("");
  const [decisionBusy, setDecisionBusy] = useState(false);

  const selectedCase = useMemo(() => cases.find((item) => item.company_id === selectedId) ?? null, [cases, selectedId]);

  useEffect(() => {
    const navigate = () => { setPage(pageFromHash(window.location.hash, window.location.pathname)); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  useEffect(() => onSessionExpired(token => {
    if (token !== accessToken) return;
    setAccessToken(null); setAccount(null); setCases([]); setSelectedId(null);
    setNeedsSignIn(true);
    setOtpRequested(false); setOtp('');
    setSessionMessage('Your session expired. Sign in again to continue.');
  }), [accessToken]);

  useEffect(() => {
    let cancelled = false;
    setApiStatus('checking');
    apiRequest<{ status: string }>("/health")
      .then(() => { if (!cancelled) setApiStatus("connected"); })
      .catch(() => { if (!cancelled) setApiStatus("unavailable"); });
    return () => { cancelled = true; };
  }, [healthAttempt]);

  useEffect(() => {
    let cancelled = false;
    developmentAvailable(API_BASE, import.meta.env.DEV, window.location.hostname)
      .then(value => { if (!cancelled) setDevAuthEnabled(value); })
      .catch(() => { if (!cancelled) setDevAuthEnabled(false); });
    developmentOtpAvailable(API_BASE, import.meta.env.DEV, window.location.hostname)
      .then(value => { if (!cancelled) setDevOtpEnabled(value); });
    return () => { cancelled = true; };
  }, [healthAttempt]);

  useEffect(() => {
    const handle = restoreSession(API_BASE);
    if (!handle) { setRestoring(false); return; }
    const controller = new AbortController();
    setRestoring(true);
    setRestoreFailed(false);
    setSessionMessage('');
    void confirmStaffAccount(API_BASE, handle, controller.signal).then(profile => {
      if (controller.signal.aborted) return;
      setAccount(profile);
      setAccessToken(handle);
    }).catch(error => {
      if (controller.signal.aborted) return;
      const hasSavedSession = Boolean(restoreSession(API_BASE));
      setRestoreFailed(hasSavedSession);
      setNeedsSignIn(!hasSavedSession);
      setSessionMessage(error instanceof Error ? error.message : 'Could not check your session. Try again.');
    }).finally(() => {
      if (!controller.signal.aborted) setRestoring(false);
    });
    return () => controller.abort();
  }, [restoreAttempt]);

  async function acceptLogin(payload: LoginResponse) {
    const session = await loadStaffSession(API_BASE, payload);
    saveSession(API_BASE, session);
    setAccount(session.account); setAccessToken(session.access);
    setRestoreFailed(false); setNeedsSignIn(false);
    setSessionMessage(''); setOtp('');
  }

  async function developmentLogin() {
    if (!import.meta.env.DEV) return;
    setLoginBusy(true); setLoginMessage('');
    try {
      await acceptLogin(await apiRequest<LoginResponse>("/auth/dev-login", undefined, { method: 'POST', body: '{}' }));
    } catch (error) {
      setLoginMessage(error instanceof ApiError && error.status === 404 ? 'Development authentication is disabled or this request is not local.' : error instanceof Error ? error.message : 'Development login failed.');
    } finally { setLoginBusy(false); }
  }

  const loadQueue = useCallback(async (token: string) => {
    const id = ++queueLoadId.current;
    setQueueState("loading");
    setQueueError("");
    try {
      const payload = await apiRequest<{ results: VerificationCase[] }>("/staff/companies/verification-queue", token);
      ensureList(payload);
      if (id !== queueLoadId.current) return;
      setCases(payload.results);
      setSelectedId((current) => current && payload.results.some((item) => item.company_id === current) ? current : null);
      setQueueState("ready");
    } catch (error) {
      if (id !== queueLoadId.current) return;
      setQueueError(error instanceof Error ? error.message : "Could not load the verification queue.");
      setQueueState("error");
    }
  }, []);

  useEffect(() => {
    if (accessToken && page === 'verification') void loadQueue(accessToken);
    return () => { queueLoadId.current++; };
  }, [accessToken, loadQueue, page]);

  async function requestOtp(event: FormEvent) {
    event.preventDefault();
    setLoginBusy(true);
    setLoginMessage("");
    try {
      const response = await apiRequest<OtpAcknowledgement>("/auth/otp/request", undefined, {
        method: "POST", body: JSON.stringify({ mobile_e164: `+91${mobile}` }),
      });
      setOtpRequested(true);
      setLoginMessage(otpAcknowledgementMessage(response));
    } catch (error) {
      setLoginMessage(error instanceof Error ? error.message : "Could not request a verification code.");
    } finally {
      setLoginBusy(false);
    }
  }

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setLoginBusy(true);
    setLoginMessage("");
    try {
      const payload = await apiRequest<LoginResponse>("/auth/login", undefined, {
        method: "POST", body: JSON.stringify({ mobile_e164: `+91${mobile}`, code: otp.trim() }),
      });
      await acceptLogin(payload);
    } catch (error) {
      setLoginMessage(error instanceof Error ? error.message : "Staff sign-in failed.");
    } finally {
      setLoginBusy(false);
    }
  }

  async function signOut() {
    const token = clearSession(API_BASE) ?? accessToken;
    setAccessToken(null);
    setAccount(null);
    setCases([]);
    setSelectedId(null);
    setActionMessage(null); setOtp(""); setOtpRequested(false); setSessionMessage("");
    if (token) {
      try { await apiRequest<void>("/auth/logout", token, { method: "POST" }); }
      catch { setSessionMessage('Browser credentials were cleared, but server logout could not be confirmed. Existing server tokens may remain valid until expiry or revocation.'); }
    }
  }

  async function claimReview(item: VerificationCase) {
    if (!accessToken) return;
    setClaimBusy(true);
    setActionMessage(null);
    try {
      await apiRequest(`/staff/companies/${item.company_id}/claim`, accessToken, { method: "POST", body: JSON.stringify({}) });
      setActionMessage({ kind: "success", text: `Review claimed for ${item.legal_name}.` });
      await loadQueue(accessToken);
      setSelectedId(item.company_id);
    } catch (error) {
      setActionMessage({ kind: "error", text: error instanceof Error ? error.message : "Could not claim this review." });
    } finally {
      setClaimBusy(false);
    }
  }

  async function downloadDocument(item: VerificationCase, documentItem: DocumentItem) {
    if (!accessToken || !API_BASE) return;
    setDocumentBusy(documentItem.id);
    setActionMessage(null);
    try {
      const response = await apiResponse(API_BASE, `/staff/companies/${item.company_id}/documents/${documentItem.id}`, accessToken);
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = documentItem.original_filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setActionMessage({ kind: "success", text: `Downloaded ${documentItem.document_type}.` });
    } catch (error) {
      const message = error instanceof ApiError && error.status === 403
        ? "Your staff role cannot view this private document, or this case is not assigned to you."
        : error instanceof Error ? error.message : "Could not access this private document.";
      setActionMessage({ kind: "error", text: message });
    } finally {
      setDocumentBusy(null);
    }
  }

  async function submitDecision(event: FormEvent) {
    event.preventDefault();
    if (!accessToken || !selectedCase || !decision || !reason.trim()) return;
    setDecisionBusy(true);
    setActionMessage(null);
    try {
      await apiRequest(`/staff/companies/${selectedCase.company_id}/verification-decision`, accessToken, {
        method: "POST", body: JSON.stringify({ decision, reason: reason.trim() }),
      });
      setActionMessage({ kind: "success", text: `${selectedCase.legal_name} was ${decision === "APPROVE" ? "approved" : "rejected"}.` });
      setDecision(null);
      setReason("");
      await loadQueue(accessToken);
    } catch (error) {
      setActionMessage({ kind: "error", text: error instanceof Error ? error.message : "Could not save the review decision." });
    } finally {
      setDecisionBusy(false);
    }
  }

  const apiConfigured = Boolean(API_BASE);
  const canMessage = account?.staff_profile?.permissions?.includes('REVIEW_BUSINESS');
  const supportUnread = useSupportUnread(API_BASE, canMessage ? accessToken : null);
  const signInView = apiConfigured && !accessToken && (page !== 'overview' || needsSignIn);

  return (
    <div className={`shell${signInView ? ' shell-sign-in' : ''}`}>
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">ST</div>
          <div><div className="brand-name">SmartTrade</div><div className="brand-caption">Admin Console</div></div>
        </div>
        <nav aria-label="Admin navigation">
          {navigationGroups.map(group => <div className="nav-group" key={group.label}>
            <span className="nav-caption">{group.label}</span>
            {group.ids.map(id => {
              const item = pages.find(candidate => candidate.id === id)!;
              if (['messages', 'banners'].includes(id) && !canMessage) return null;
              return <a key={id} href={`#${id}`} className={page === id ? 'active' : undefined} aria-current={page === id ? 'page' : undefined}>{item.label}{id === 'messages' && supportUnread > 0 && <span className="support-badge">{supportUnread}</span>}</a>;
            })}
          </div>)}
        </nav>
        
      </aside>

      <main className="main-content" id="page-content">
        <header className="topbar">
          <div className="topbar-title">
            <span className="brand-mark" aria-hidden="true">ST</span>
            <div><p className="eyebrow">SmartTrade Admin</p>{signInView && <h1>{currentPage.title}</h1>}</div>
          </div>
          <div className="topbar-actions">
            {apkMetadata && <div className="apk-download">
              <a className="action-link-btn" href={apkDownloadUrl} download>Download Android App (.apk)</a>
              <small>v{apkMetadata.version} · Updated {istDateTime(apkMetadata.updatedAt)}</small>
            </div>}
            <span className={`connection-badge ${apiStatus}`} role="status">{apiStatus === "checking" ? "Checking connection…" : apiStatus === "connected" ? "Connected" : "Connection unavailable"}</span>
            {apiStatus === 'unavailable' && <button className="button button-quiet" onClick={() => setHealthAttempt(value => value + 1)}>Retry connection</button>}
            {account && <span className="environment-badge">Signed in as staff · {account.id}</span>}
            {accessToken && <button className="btn-ghost" onClick={() => void signOut()}>Sign out</button>}
          </div>
        </header>

        {!signInView && <section className="welcome-panel" aria-labelledby="welcome-title">
          <div>
            <h1 id="welcome-title">{currentPage.title}</h1>
            <p>{currentPage.description}</p>
          </div>
        </section>}

        {sessionMessage && <p className="action-message error" role="status">{sessionMessage}</p>}
        {restoreFailed && <button className="btn-secondary" disabled={restoring || loginBusy}
          onClick={() => retryRestore(value => value + 1)}>Retry saved session</button>}
        {page === 'overview' && !signInView ? <section id="overview" className="queue-section overview">
          <div className="overview-metrics" aria-label="Workspace status">
            <div><span>Service connection</span><strong>{apiStatus === 'checking' ? 'Checking…' : apiStatus === 'connected' ? 'Connected' : 'Unavailable'}</strong></div>
            <div><span>Staff session</span><strong>{accessToken ? 'Signed in' : 'Signed out'}</strong></div>
            {canMessage && <div><span>Unread support messages</span><strong>{supportUnread}</strong></div>}
          </div>
          <h2>Administration workflows</h2>
          
          <div className="cards">{pages.filter(item => item.id !== 'overview').map(item => <a className="queue-card" key={item.id} href={`#${item.id}`}><strong>{item.label}</strong><p>{item.description}</p><span>{accessToken ? 'Open workflow · backend permissions apply' : 'Staff sign-in required'}</span></a>)}</div>
        </section> : !apiConfigured ? (
          <section className="state-panel error-panel" aria-live="polite">
            <h2>Connection setup required</h2>
            <p>Ask your administrator to set up the service connection, then reload the page.</p>
          </section>
        ) : restoring ? (
          <p role="status">Checking your saved session…</p>
        ) : !accessToken ? (
          <section className="auth-panel" aria-labelledby="signin-title">
            <div className="auth-intro">
              <span className="brand-mark" aria-hidden="true">ST</span>
              <p className="eyebrow">STAFF ACCESS</p>
              <h2 id="signin-title">Sign in to access {currentPage.label}</h2>
              <p>Use the mobile number linked to your staff profile.</p>
              {import.meta.env.DEV && devOtpEnabled ? <p role="status">Test sign-in is enabled. Enter any code to continue. You won’t receive an SMS.</p> : null}
            </div>
            <div className="auth-fields">
            {import.meta.env.DEV && devAuthEnabled && <div className="state-panel"><h3>Test sign-in</h3><p>Use the staff profile set up for local testing.</p><button className="button button-quiet" type="button" disabled={loginBusy} onClick={() => void developmentLogin()}>Sign in for testing</button></div>}
            <form className="signin-form" onSubmit={otpRequested ? signIn : requestOtp}>
              <label htmlFor="staff-mobile">Staff mobile number (+91)</label>
              <div className="staff-mobile-field">
                <span aria-hidden="true">+91</span>
                <input id="staff-mobile" type="tel" inputMode="numeric" autoComplete="tel-national"
                  pattern="[6-9][0-9]{9}" maxLength={10} title="Enter a valid 10-digit Indian mobile number."
                  placeholder="9876543210" value={mobile} onChange={event => setMobile(staffMobileDigits(event.target.value))}
                  onPaste={event => {
                    event.preventDefault();
                    const pasted = staffMobileDigits(event.clipboardData.getData('text'));
                    if (!pasted) return;
                    const {selectionStart, selectionEnd} = event.currentTarget;
                    setMobile(pasted.length === 10 ? pasted :
                      staffMobileDigits(mobile.slice(0, selectionStart ?? mobile.length) + pasted +
                        mobile.slice(selectionEnd ?? mobile.length)));
                  }} required />
              </div>
              {otpRequested && <>
                <label htmlFor="staff-otp">Verification code</label>
                <input id="staff-otp" autoComplete="one-time-code" value={otp} onChange={(event) => setOtp(event.target.value)} required />
              </>}
              <button className="button button-primary btn-primary" disabled={loginBusy} type="submit">
                {loginBusy ? "Please wait…" : otpRequested ? "Verify and sign in" : "Send OTP"}
              </button>
              {otpRequested && <button className="text-button" type="button" disabled={loginBusy} onClick={() => { setOtpRequested(false); setOtp(""); setLoginMessage(""); }}>Use a different number</button>}
              {loginMessage && <p className="inline-message" role="status">{loginMessage}</p>}
            </form>
            </div>
          </section>
        ) : page === 'verification' ? (
          <section id="verification" className="verification-layout" aria-labelledby="queue-title">
            <div className="queue-column">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">WORK QUEUE</p>
                  <h2 id="queue-title">Company reviews</h2>
                </div>
                <button className="button button-quiet" disabled={claimBusy || decisionBusy} onClick={() => void loadQueue(accessToken)}>Refresh</button>
              </div>
              {queueState === "loading" && <div className="state-panel"><span className="spinner" />Loading company reviews…</div>}
              {queueState === "error" && <div className="state-panel error-panel" role="alert"><h3>Verification queue unavailable</h3><p>{queueError}</p><button className="button button-quiet" onClick={() => void loadQueue(accessToken)}>Try again</button></div>}
              {queueState === "ready" && cases.length === 0 && <div className="state-panel"><h3>No pending company reviews</h3><p>New company applications will appear here.</p></div>}
              {queueState === "ready" && cases.length > 0 && <div className="case-list">
                {cases.map((item) => <button className={`case-row${selectedId === item.company_id ? " selected" : ""}`} disabled={claimBusy || decisionBusy} key={item.id} onClick={() => { setSelectedId(item.company_id); setActionMessage(null); setDecision(null); }}>
                  <span className="case-row-main"><strong>{item.legal_name}</strong><span>{item.company_email}</span><small>Submitted {formatDate(item.submitted_at)}</small></span>
                  <span className="case-row-meta"><span className="status-pill" data-status={item.status}>{businessLabel(item.status)}</span><small>{item.documents.length} document{item.documents.length === 1 ? "" : "s"}</small></span>
                </button>)}
              </div>}
            </div>

            <div className="review-column">
              {!selectedCase ? <div className="state-panel detail-placeholder"><h3>Select a company review</h3><p>Choose an application to see its details and review options.</p></div> : <>
                <div className="detail-heading">
                  <div><p className="eyebrow">COMPANY {selectedCase.company.id}</p><h2>{selectedCase.company.legal_name}</h2></div>
                  <span className="status-pill" data-status={selectedCase.company.verification_state}>{businessLabel(selectedCase.company.verification_state)}</span>
                </div>
                <div className="detail-card">
                  <h3>Registration details</h3>
                  <dl className="detail-grid">
                    <dt>Trading name</dt><dd>{selectedCase.company.trading_name || "Not provided"}</dd>
                    <dt>Registration number</dt><dd>{selectedCase.company.registration_number || "Not provided"}</dd>
                    <dt>GSTIN</dt><dd>{selectedCase.company.gstin || "Not provided"}</dd>
                    <dt>PAN</dt><dd>{selectedCase.company.pan || "Not provided"}</dd>
                    <dt>Legacy tax registration reference</dt><dd>{selectedCase.company.tax_registration_number || "Not provided"}</dd>
                    <dt>Authorized person</dt><dd>{selectedCase.company.authorized_person_name || "Not provided"}</dd>
                    <dt>Company email</dt><dd>{selectedCase.company.company_email}</dd>
                    <dt>Email verified</dt><dd>{selectedCase.company.email_verified_at ? formatDate(selectedCase.company.email_verified_at) : selectedCase.email_verification_mode === "development_simulated" ? "Verified for testing only" : "Not verified"}</dd>
                    <dt>Address</dt><dd>{[selectedCase.company.address_line, selectedCase.company.area, selectedCase.company.district, selectedCase.company.pin_code, selectedCase.company.state_or_region].filter(Boolean).join(", ") || "Not provided"}</dd>
                    <dt>Website</dt><dd>{selectedCase.company.website ? <a className="action-link-btn" href={selectedCase.company.website} target="_blank" rel="noreferrer">{selectedCase.company.website}</a> : "Not provided"}</dd>
                    <dt>Activity</dt><dd>{selectedCase.company.activity_state}</dd>
                  </dl>
                </div>
                <div className="detail-card">
                  <div className="section-heading compact-heading"><div><h3>Verification documents</h3><p>Claim the review to download its documents.</p></div></div>
                  {selectedCase.documents.length === 0 ? <p className="muted">No documents were submitted with this application.</p> : <ul className="document-list">
                    {selectedCase.documents.map((item) => <li key={item.id}><span><strong>{businessLabel(item.document_type)}</strong><small>{item.original_filename} · {(item.size_bytes / 1024).toFixed(0)} KB</small></span><button className="button button-quiet" disabled={documentBusy === item.id || selectedCase.assigned_reviewer_account_id !== account?.id} onClick={() => void downloadDocument(selectedCase, item)}>{documentBusy === item.id ? "Loading…" : "Download document"}</button></li>)}
                  </ul>}
                  <p className="permission-hint">Document downloads require this case to be assigned to you and the <code>VIEW_PRIVATE_DOCUMENTS</code> staff permission. Phase 8 device-local files never appear here; only files previously received by the backend are reviewable.</p>
                </div>
                <div className="detail-card review-actions">
                  <div className="section-heading compact-heading"><div><h3>Review decision</h3><p>Add a reason before you approve or reject this application.</p></div></div>
                  {selectedCase.assigned_reviewer_account_id === account?.id ? <>
                    {!decision ? <div className="decision-buttons"><button className="button button-primary" onClick={() => setDecision("APPROVE")}>Approve company</button><button className="button button-danger" onClick={() => setDecision("REJECT")}>Reject company</button></div> : <form onSubmit={(event) => void submitDecision(event)}>
                      <p>{decision === "APPROVE" ? "The company will be marked as verified." : "The application will be marked as rejected. Your reason will be saved with the decision."}</p>
                      <label htmlFor="decision-reason">Reason for {decision === "APPROVE" ? "approval" : "rejection"}</label>
                      <textarea id="decision-reason" rows={4} maxLength={4000} disabled={decisionBusy} value={reason} onChange={(event) => setReason(event.target.value)} required />
                      <div className="decision-buttons"><button className={`button ${decision === "APPROVE" ? "button-primary" : "button-danger"}`} disabled={decisionBusy || !reason.trim()} type="submit">{decisionBusy ? "Saving…" : decision === "APPROVE" ? "Confirm approval" : "Confirm rejection"}</button><button className="button button-quiet" type="button" disabled={decisionBusy} onClick={() => { setDecision(null); setReason(""); }}>Cancel</button></div>
                    </form>}
                  </> : <button className="button button-primary" disabled={claimBusy || Boolean(selectedCase.assigned_reviewer_account_id)} onClick={() => void claimReview(selectedCase)}>{claimBusy ? "Assigning…" : selectedCase.assigned_reviewer_account_id ? `Assigned to reviewer ${selectedCase.assigned_reviewer_account_id}` : "Take this review"}</button>}
                </div>
              </>}
            </div>
          </section>
        ) : null}

        {page === 'verification' && actionMessage && <p className={`action-message ${actionMessage.kind}`} role="status">{actionMessage.text}</p>}
        {accessToken && page === 'review-requests' && <ReviewRequests baseUrl={API_BASE} token={accessToken} canRestore={Boolean(account?.staff_profile?.permissions.includes("RESTORE_COMPANY"))} />}
        {accessToken && page === 'catalogue' && <Catalogue baseUrl={API_BASE} token={accessToken} permissions={account?.staff_profile?.permissions ?? []} />}
        {accessToken && page === 'priority-items' && <PriorityItems baseUrl={API_BASE} token={accessToken} allowed={Boolean(account?.staff_profile?.permissions.includes('MODERATE_PRODUCTS'))} />}
        {accessToken && page === 'sub-categories' && <CatalogueSubCategories baseUrl={API_BASE} token={accessToken} allowed={Boolean(account?.staff_profile?.permissions.includes('MODERATE_PRODUCTS'))} />}
        {accessToken && page === 'categories' && <CatalogueCategories baseUrl={API_BASE} token={accessToken} allowed={Boolean(account?.staff_profile?.permissions.includes('MANAGE_TAXONOMY'))} />}
        {accessToken && page === 'catalogues' && <CatalogueVault baseUrl={API_BASE} token={accessToken} allowed={Boolean(account?.staff_profile?.permissions.includes('MODERATE_PRODUCTS'))} />}
        {accessToken && page === 'dealer-directory' && <DealerDirectory baseUrl={API_BASE} token={accessToken} permissions={account?.staff_profile?.permissions ?? []} />}
        {accessToken && page === 'distributors' && <Distributors baseUrl={API_BASE} token={accessToken} allowed={Boolean(account?.staff_profile?.permissions.includes('MODERATE_PRODUCTS'))} />}
        {accessToken && canMessage && page === 'messages' && <SupportInbox base={API_BASE} token={accessToken} />}
        {accessToken && canMessage && page === 'banners' && <DealerBanners base={API_BASE} token={accessToken} />}
        {accessToken && page === 'dealers' && <Dealers baseUrl={API_BASE} token={accessToken} permissions={account?.staff_profile?.permissions ?? []} />}
        {accessToken && page === 'enquiries' && <Enquiries baseUrl={API_BASE} token={accessToken} permissions={account?.staff_profile?.permissions ?? []} />}
        {accessToken && page === 'audit' && <AuditHistory baseUrl={API_BASE} token={accessToken} permissions={account?.staff_profile?.permissions ?? []} />}
        {accessToken && page === 'orders' && <Orders baseUrl={API_BASE} token={accessToken} permissions={account?.staff_profile?.permissions ?? []} />}
        <footer>Company verification and private-document access are authorized by the backend for each request.</footer>
      </main>
    </div>
  );
}

export default App;
