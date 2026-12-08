import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api, type DemoPersona, type HealthInfo, setAuthToken } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { ThemeToggle } from '../lib/theme';
import type {
  JoinRequestStatusView,
  PublicCollegeSummary,
  PublicUser,
} from '../shared/types';
import {
  isValidEmail,
  validateInstitutionCodeFormat,
  validatePasswordStrength,
} from '../shared/validation';
import { CampusPulseLogo } from './CampusPulseLogo';
import { useToast } from './ToastProvider';
import { formatDateTime, formatRole, InlineAlert } from './UiPrimitives';

interface AuthGatewayProps {
  initialTab?: 'login' | 'register' | 'demo';
  onBackToHome: () => void;
  onAuthenticated: (user: PublicUser & { isDemoAccount: boolean }) => void;
}

const REMEMBER_EMAIL_KEY = 'campuspulse-remembered-email';

export function AuthGateway({
  initialTab = 'login',
  onBackToHome,
  onAuthenticated,
}: AuthGatewayProps) {
  const { pushToast } = useToast();
  const demoSectionRef = useRef<HTMLElement | null>(null);

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [personas, setPersonas] = useState<DemoPersona[]>([]);
  const [tab, setTab] = useState<'login' | 'register' | 'bootstrap'>(
    initialTab === 'register' ? 'register' : 'login'
  );
  const [regMode, setRegMode] = useState<'code' | 'request' | 'onboard'>('code');
  const [demoHighlighted, setDemoHighlighted] = useState(initialTab === 'demo');

  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [serverOffline, setServerOffline] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);

  // Login form
  const [loginEmail, setLoginEmail] = useState(() => {
    try {
      return localStorage.getItem(REMEMBER_EMAIL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPwd, setShowLoginPwd] = useState(false);
  const [rememberEmail, setRememberEmail] = useState(() => Boolean(loginEmail));

  // Public college directory & live institution code validation
  const [collegeSearch, setCollegeSearch] = useState('');
  const [publicColleges, setPublicColleges] = useState<PublicCollegeSummary[]>([]);
  const [searchingColleges, setSearchingColleges] = useState(false);
  const [selectedCollege, setSelectedCollege] = useState<PublicCollegeSummary | null>(null);

  // Instant register (by Institution Code)
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPwd, setShowRegPwd] = useState(false);
  const [showRegConfirmPwd, setShowRegConfirmPwd] = useState(false);
  const [regCode, setRegCode] = useState('');
  const [regRole, setRegRole] = useState<'STUDENT' | 'FACULTY'>('STUDENT');
  const [regDepartmentId, setRegDepartmentId] = useState('');
  const [regAcceptTerms, setRegAcceptTerms] = useState(false);
  const [validatingCode, setValidatingCode] = useState(false);
  const [codeValidation, setCodeValidation] = useState<{
    status: 'idle' | 'valid' | 'invalid';
    message: string;
    college?: PublicCollegeSummary;
  }>({ status: 'idle', message: '' });

  // College Join Request (Admin approval required — Student / Faculty / Maintenance)
  const [jrName, setJrName] = useState('');
  const [jrEmail, setJrEmail] = useState('');
  const [jrPassword, setJrPassword] = useState('');
  const [jrConfirmPassword, setJrConfirmPassword] = useState('');
  const [showJrPwd, setShowJrPwd] = useState(false);
  const [showJrConfirmPwd, setShowJrConfirmPwd] = useState(false);
  const [jrRole, setJrRole] = useState<'STUDENT' | 'FACULTY' | 'MAINTENANCE'>('STUDENT');
  const [jrDepartmentId, setJrDepartmentId] = useState('');
  const [jrNotes, setJrNotes] = useState('');
  const [jrAcceptTerms, setJrAcceptTerms] = useState(false);

  // Check Join Request Status
  const [statusEmail, setStatusEmail] = useState('');
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusResults, setStatusResults] = useState<JoinRequestStatusView[] | null>(null);

  // Institution Onboarding Request (requires Super Admin approval)
  const [onbCollegeName, setOnbCollegeName] = useState('');
  const [onbCode, setOnbCode] = useState('');
  const [onbAdminName, setOnbAdminName] = useState('');
  const [onbAdminEmail, setOnbAdminEmail] = useState('');
  const [onbAdminPassword, setOnbAdminPassword] = useState('');
  const [onbAdminConfirm, setOnbAdminConfirm] = useState('');
  const [showOnbPwd, setShowOnbPwd] = useState(false);
  const [showOnbConfirmPwd, setShowOnbConfirmPwd] = useState(false);
  const [onbNotes, setOnbNotes] = useState('');
  const [onbAcceptTerms, setOnbAcceptTerms] = useState(false);

  // Bootstrap super admin form
  const [bootName, setBootName] = useState('');
  const [bootEmail, setBootEmail] = useState('');
  const [bootPassword, setBootPassword] = useState('');
  const [bootConfirmPassword, setBootConfirmPassword] = useState('');
  const [showBootPwd, setShowBootPwd] = useState(false);
  const [showBootConfirmPwd, setShowBootConfirmPwd] = useState(false);
  const [bootSecret, setBootSecret] = useState('');

  useEffect(() => {
    if (initialTab === 'register') {
      setTab('register');
      setDemoHighlighted(false);
    } else if (initialTab === 'demo') {
      setTab('login');
      setDemoHighlighted(true);
      const timer = window.setTimeout(() => {
        demoSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
      return () => window.clearTimeout(timer);
    } else {
      setTab('login');
      setDemoHighlighted(false);
    }
  }, [initialTab]);

  function loadGatewayBootstrap() {
    setServerOffline(false);
    Promise.all([api.health(), api.getDemoPersonas()])
      .then(([h, d]) => {
        setHealth(h);
        setPersonas(d.personas);
        setServerOffline(false);
      })
      .catch(() => {
        setServerOffline(true);
        setError('Unable to reach CampusPulse backend server. Check your connection and retry.');
      });
  }

  useEffect(() => {
    loadGatewayBootstrap();
  }, []);

  useEffect(() => {
    if (!forgotOpen && !termsOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setForgotOpen(false);
        setTermsOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [forgotOpen, termsOpen]);

  // Load real institutional directory whenever Register tab is opened or search changes
  useEffect(() => {
    if (tab !== 'register') return;
    let cancelled = false;
    setSearchingColleges(true);
    const timer = setTimeout(() => {
      api
        .searchPublicColleges(collegeSearch)
        .then((res) => {
          if (cancelled) return;
          setPublicColleges(res.colleges);
          // Auto-select the default active college on initial open so registration works smoothly
          if (!collegeSearch.trim() && !selectedCollege && !regCode.trim()) {
            const firstActive = res.colleges.find((c) => c.status === 'ACTIVE');
            if (firstActive) {
              setSelectedCollege(firstActive);
              setRegCode(firstActive.institutionCode);
              setCodeValidation({
                status: 'valid',
                message: `Selected: ${firstActive.name} (${firstActive.institutionCode})`,
                college: firstActive,
              });
            }
          }
        })
        .catch(() => {
          if (!cancelled) setPublicColleges([]);
        })
        .finally(() => {
          if (!cancelled) setSearchingColleges(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tab, collegeSearch]);

  async function handleValidateCode(explicitCode?: string) {
    const code = (explicitCode ?? regCode).trim();
    if (!code) {
      setCodeValidation({
        status: 'invalid',
        message: 'Enter an institution code or select a college from the list above.',
      });
      return;
    }
    if (!validateInstitutionCodeFormat(code)) {
      setCodeValidation({
        status: 'invalid',
        message: 'Institution code may only contain letters, numbers, hyphens, or underscores.',
      });
      return;
    }
    setValidatingCode(true);
    try {
      const res = await api.validateInstitutionCode(code);
      setCodeValidation({
        status: 'valid',
        message: `Verified: ${res.college.name} (${res.college.institutionCode})`,
        college: res.college,
      });
      setSelectedCollege(res.college);
      setRegDepartmentId('');
    } catch (err: unknown) {
      setCodeValidation({
        status: 'invalid',
        message: getErrorMessage(err, 'Institution code could not be verified.'),
      });
    } finally {
      setValidatingCode(false);
    }
  }

  function selectCollegeFromDirectory(college: PublicCollegeSummary) {
    if (college.status !== 'ACTIVE') {
      setError(`${college.name} is currently suspended and cannot accept new members.`);
      return;
    }
    setError(null);
    setSelectedCollege(college);
    setRegCode(college.institutionCode);
    setRegDepartmentId('');
    setJrDepartmentId('');
    setCodeValidation({
      status: 'valid',
      message: `Selected: ${college.name} (${college.institutionCode})`,
      college,
    });
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!isValidEmail(loginEmail)) {
      setError('Please enter a valid institutional email address.');
      return;
    }
    if (!loginPassword) {
      setError('Please enter your password.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.login({ email: loginEmail.trim(), password: loginPassword });
      try {
        if (rememberEmail) localStorage.setItem(REMEMBER_EMAIL_KEY, loginEmail.trim());
        else localStorage.removeItem(REMEMBER_EMAIL_KEY);
      } catch {
        // ignore storage errors
      }
      setAuthToken(res.token);
      pushToast(`Signed in as ${res.user.name}.`, 'success');
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Sign in failed.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (regName.trim().length < 2) {
      setError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!isValidEmail(regEmail)) {
      setError('Please enter a valid institutional email address.');
      return;
    }
    if (!validateInstitutionCodeFormat(regCode)) {
      setError('Enter a valid institution code (letters, numbers, hyphens, or underscores).');
      return;
    }
    const pwdCheck = validatePasswordStrength(regPassword);
    if (!pwdCheck.valid) {
      setError(pwdCheck.message);
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setError('Passwords do not match. Please re-enter your confirmation password.');
      return;
    }
    if (!regAcceptTerms) {
      setError('Please accept the CampusPulse Terms of Service and Institutional Policy to register.');
      return;
    }

    setBusy(true);
    try {
      const res = await api.register({
        name: regName.trim(),
        email: regEmail.trim(),
        password: regPassword,
        institutionCode: regCode.trim(),
        role: regRole,
        departmentId: regDepartmentId || null,
      });
      setAuthToken(res.token);
      pushToast(`Welcome to CampusPulse, ${res.user.name}.`, 'success');
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Registration failed.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitJoinRequest(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!selectedCollege) {
      setError('Please search and select your college from the directory above.');
      return;
    }
    if (selectedCollege.status !== 'ACTIVE') {
      setError(`${selectedCollege.name} is currently suspended and cannot accept join requests.`);
      return;
    }
    if (jrName.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (!isValidEmail(jrEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    const pwdCheck = validatePasswordStrength(jrPassword);
    if (!pwdCheck.valid) {
      setError(pwdCheck.message);
      return;
    }
    if (jrPassword !== jrConfirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!jrAcceptTerms) {
      setError('Please accept the Terms of Service to submit your join request.');
      return;
    }

    setBusy(true);
    try {
      const res = await api.submitJoinRequest({
        collegeId: selectedCollege.collegeId,
        name: jrName.trim(),
        email: jrEmail.trim(),
        password: jrPassword,
        requestedRole: jrRole,
        departmentId: jrDepartmentId || null,
        notes: jrNotes.trim(),
      });
      setSuccessMsg(res.message);
      setStatusEmail(jrEmail.trim());
      setStatusResults([res.request]);
      setJrName('');
      setJrEmail('');
      setJrPassword('');
      setJrConfirmPassword('');
      setJrNotes('');
      setJrAcceptTerms(false);
      pushToast('College join request submitted for administrator review.', 'success');
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to submit join request.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckJoinStatus(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!isValidEmail(statusEmail)) {
      setError('Enter a valid email address to check your join request status.');
      return;
    }
    setCheckingStatus(true);
    try {
      const res = await api.checkJoinRequestStatus(statusEmail);
      setStatusResults(res.requests);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to look up join request status.'));
    } finally {
      setCheckingStatus(false);
    }
  }

  async function handleSubmitOnboarding(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (onbCollegeName.trim().length < 3) {
      setError('Institution name must be at least 3 characters.');
      return;
    }
    if (!validateInstitutionCodeFormat(onbCode)) {
      setError('Institution code must be 2–32 characters using letters, numbers, hyphens, or underscores.');
      return;
    }
    if (onbAdminName.trim().length < 2) {
      setError('Please enter the primary administrator full name.');
      return;
    }
    if (!isValidEmail(onbAdminEmail)) {
      setError('Please enter a valid institutional administrator email.');
      return;
    }
    const pwdCheck = validatePasswordStrength(onbAdminPassword);
    if (!pwdCheck.valid) {
      setError(pwdCheck.message);
      return;
    }
    if (onbAdminPassword !== onbAdminConfirm) {
      setError('Administrator passwords do not match.');
      return;
    }
    if (!onbAcceptTerms) {
      setError('Please accept the Terms of Service and confirm your authorization to request institutional onboarding.');
      return;
    }

    setBusy(true);
    try {
      const res = await api.submitInstitutionOnboarding({
        collegeName: onbCollegeName.trim(),
        institutionCode: onbCode.trim().toUpperCase(),
        adminName: onbAdminName.trim(),
        adminEmail: onbAdminEmail.trim(),
        adminPassword: onbAdminPassword,
        notes: onbNotes.trim(),
      });
      setSuccessMsg(res.message);
      setOnbCollegeName('');
      setOnbCode('');
      setOnbAdminName('');
      setOnbAdminEmail('');
      setOnbAdminPassword('');
      setOnbAdminConfirm('');
      setOnbNotes('');
      setOnbAcceptTerms(false);
      pushToast('Institution onboarding request submitted for Platform Super Admin review.', 'success');
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to submit onboarding request.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (bootName.trim().length < 2) {
      setError('Administrator name must be at least 2 characters.');
      return;
    }
    if (!isValidEmail(bootEmail)) {
      setError('Please enter a valid administrator email.');
      return;
    }
    const pwdCheck = validatePasswordStrength(bootPassword);
    if (!pwdCheck.valid) {
      setError(pwdCheck.message);
      return;
    }
    if (bootPassword !== bootConfirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.bootstrapSuperAdmin({
        name: bootName.trim(),
        email: bootEmail.trim(),
        password: bootPassword,
        bootstrapSecret: bootSecret || undefined,
      });
      setAuthToken(res.token);
      pushToast('Production Platform Super Admin initialized.', 'success');
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Platform Super Admin initialization failed.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleEnterDemo(userId: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await api.switchDemoPersona(userId);
      setAuthToken(res.token);
      pushToast(`Entered Demo Sandbox as ${res.user.name}.`, 'info');
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to start demo session.'));
    } finally {
      setBusy(false);
    }
  }

  const alphaPersonas = personas.filter((p) => p.collegeId === 'col-demo-alpha');
  const betaPersonas = personas.filter((p) => p.collegeId === 'col-demo-beta');
  const superPersona = personas.find((p) => p.role === 'SUPER_ADMIN');

  const regPwdStrength = regPassword ? validatePasswordStrength(regPassword) : null;
  const jrPwdStrength = jrPassword ? validatePasswordStrength(jrPassword) : null;
  const onbPwdStrength = onbAdminPassword ? validatePasswordStrength(onbAdminPassword) : null;
  const bootPwdStrength = bootPassword ? validatePasswordStrength(bootPassword) : null;

  const activeRegCollege = codeValidation.college || selectedCollege;

  const inputClass =
    'w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] placeholder:text-[#718078] dark:placeholder:text-[#73857C] transition-colors';

  return (
    <div className="min-h-screen bg-[#F7F9F8] dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] flex flex-col">
      <header className="bg-white dark:bg-[#141D19] border-b border-[#DDE5E0] dark:border-[#24322B] px-4 sm:px-6 h-16 flex items-center">
        <div className="max-w-6xl w-full mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onBackToHome}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4B5B53] dark:text-[#9EB0A6] hover:text-[#087B50] dark:hover:text-emerald-400 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Homepage</span>
            </button>
            <span className="text-[#DDE5E0] dark:text-[#26352E]" aria-hidden="true">|</span>
            <button type="button" onClick={onBackToHome} className="text-left">
              <CampusPulseLogo variant="horizontal" size="sm" />
            </button>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden md:inline text-xs text-[#718078] dark:text-[#9EB0A6]">
              Smart Campus. Connected Community.
            </span>
            <ThemeToggle variant="icon" />
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 lg:py-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left column: Institutional Auth & College Onboarding */}
          <section className="lg:col-span-6 bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-2xl p-6 sm:p-7 shadow-2xs cp-enter">
            <div className="mb-5">
              <h1 className="text-2xl font-bold text-[#17231D] dark:text-[#F0F5F2]">
                {tab === 'login'
                  ? 'Sign in to CampusPulse'
                  : tab === 'register'
                  ? 'Join or Onboard Your College'
                  : 'First-Run Platform Setup'}
              </h1>
              <p className="mt-1 text-sm text-[#718078] dark:text-[#9EB0A6]">
                {tab === 'login'
                  ? 'Access your campus portal with your institutional credentials.'
                  : tab === 'register'
                  ? 'Register with an institution code, request college membership, or apply to onboard a new college.'
                  : 'Initialize the production Platform Super Admin account.'}
              </p>
            </div>

            <div
              className="flex items-center gap-1 p-1 bg-[#EDF2EF] dark:bg-[#101815] rounded-xl mb-5"
              role="tablist"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'login'}
                onClick={() => {
                  setTab('login');
                  setError(null);
                  setSuccessMsg(null);
                  setDemoHighlighted(false);
                }}
                className={`flex-1 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  tab === 'login'
                    ? 'bg-white dark:bg-[#1F2D27] text-[#17231D] dark:text-[#F0F5F2] shadow-2xs'
                    : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'register'}
                onClick={() => {
                  setTab('register');
                  setError(null);
                  setSuccessMsg(null);
                  setDemoHighlighted(false);
                }}
                className={`flex-1 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  tab === 'register'
                    ? 'bg-white dark:bg-[#1F2D27] text-[#17231D] dark:text-[#F0F5F2] shadow-2xs'
                    : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
                }`}
              >
                Register / Join
              </button>
              {health?.needsSuperAdminBootstrap && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'bootstrap'}
                  onClick={() => {
                    setTab('bootstrap');
                    setError(null);
                    setSuccessMsg(null);
                    setDemoHighlighted(false);
                  }}
                  className={`flex-1 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    tab === 'bootstrap'
                      ? 'bg-white dark:bg-[#1F2D27] text-[#17231D] dark:text-[#F0F5F2] shadow-2xs'
                      : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
                  }`}
                >
                  First-Run Setup
                </button>
              )}
            </div>

            {error && (
              <div className="mb-4 space-y-2">
                <InlineAlert tone="error" message={error} onDismiss={() => setError(null)} />
                {serverOffline && (
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      loadGatewayBootstrap();
                    }}
                    className="text-xs font-semibold text-[#087B50] dark:text-emerald-400 hover:underline"
                  >
                    Retry server connection →
                  </button>
                )}
                {error.includes('Demo Sandbox') && (
                  <button
                    type="button"
                    onClick={() => {
                      setDemoHighlighted(true);
                      demoSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className="text-xs font-semibold text-[#087B50] dark:text-emerald-400 hover:underline"
                  >
                    Jump to Demo Sandbox personas →
                  </button>
                )}
              </div>
            )}
            {successMsg && (
              <div className="mb-4">
                <InlineAlert tone="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />
              </div>
            )}

            {/* ==================== SIGN IN ==================== */}
            {tab === 'login' && (
              <form onSubmit={handleLogin} className="space-y-4" noValidate>
                <div>
                  <label htmlFor="login-email" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1.5">
                    Institutional Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="name@college.edu"
                    className={inputClass}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="login-password" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC]">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => setForgotOpen(true)}
                      className="text-xs font-medium text-[#087B50] dark:text-emerald-400 hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showLoginPwd ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter your password"
                      className={`${inputClass} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPwd((v) => !v)}
                      aria-label={showLoginPwd ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718078] hover:text-[#17231D] dark:hover:text-[#F0F5F2]"
                    >
                      {showLoginPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-[#4B5B53] dark:text-[#A8B9B0] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberEmail}
                    onChange={(e) => setRememberEmail(e.target.checked)}
                    className="rounded border-[#CBD6D0] text-[#087B50]"
                  />
                  <span>Remember my email on this device</span>
                </label>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 px-4 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-all active:scale-[0.99] inline-flex items-center justify-center gap-2"
                >
                  {busy ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Lock className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{busy ? 'Signing in...' : 'Sign In'}</span>
                </button>

                <p className="text-xs text-center text-[#718078] dark:text-[#9EB0A6]">
                  New to CampusPulse?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setTab('register');
                      setError(null);
                    }}
                    className="font-semibold text-[#087B50] dark:text-emerald-400 hover:underline"
                  >
                    Join your college or onboard an institution
                  </button>
                </p>
              </form>
            )}

            {/* ==================== REGISTER / JOIN / ONBOARD ==================== */}
            {tab === 'register' && (
              <div className="space-y-4">
                <div
                  className="grid grid-cols-3 gap-1 border-b border-[#DDE5E0] dark:border-[#26352E] pb-2"
                  role="tablist"
                  aria-label="Registration options"
                >
                  {(
                    [
                      { id: 'code', label: 'Join with Code' },
                      { id: 'request', label: 'Join Request' },
                      { id: 'onboard', label: 'New Institution' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="tab"
                      aria-selected={regMode === m.id}
                      onClick={() => {
                        setRegMode(m.id);
                        setError(null);
                        setSuccessMsg(null);
                      }}
                      className={`px-2 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                        regMode === m.id
                          ? 'bg-[#E8F5EE] dark:bg-[#087B50]/20 text-[#064E3B] dark:text-emerald-300'
                          : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {/* Live College Directory Search (shown for Join with Code and Join Request) */}
                {(regMode === 'code' || regMode === 'request') && (
                  <div className="p-3.5 rounded-xl bg-[#F7F9F8] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="college-dir-search" className="text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                        Search Registered Colleges
                      </label>
                      {searchingColleges && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#087B50]" aria-hidden="true" />
                      )}
                    </div>
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#718078] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        id="college-dir-search"
                        type="text"
                        value={collegeSearch}
                        onChange={(e) => setCollegeSearch(e.target.value)}
                        placeholder="Search by college name or institution code..."
                        className={`${inputClass} pl-8 py-2 text-xs`}
                      />
                    </div>
                    {publicColleges.length > 0 ? (
                      <div className="max-h-32 overflow-y-auto divide-y divide-[#DDE5E0] dark:divide-[#26352E] border border-[#DDE5E0] dark:border-[#26352E] rounded-lg bg-white dark:bg-[#18221D]">
                        {publicColleges.map((c) => {
                          const isSelected = selectedCollege?.collegeId === c.collegeId;
                          const isSuspended = c.status !== 'ACTIVE';
                          return (
                            <button
                              key={c.collegeId}
                              type="button"
                              onClick={() => selectCollegeFromDirectory(c)}
                              className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 transition-colors ${
                                isSelected
                                  ? 'bg-[#E8F5EE] dark:bg-[#087B50]/20 text-[#064E3B] dark:text-emerald-300'
                                  : 'hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27]'
                              }`}
                            >
                              <div className="min-w-0">
                                <span className="font-semibold block truncate">{c.name}</span>
                                <span className="text-[11px] font-mono text-[#718078] dark:text-[#9EB0A6]">
                                  {c.institutionCode}
                                  {c.departments.length > 0 ? ` · ${c.departments.length} dept(s)` : ''}
                                </span>
                              </div>
                              {isSuspended ? (
                                <span className="text-[11px] font-semibold text-red-700 dark:text-red-400 shrink-0">
                                  Suspended
                                </span>
                              ) : isSelected ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#087B50] dark:text-emerald-400 shrink-0" aria-hidden="true" />
                              ) : (
                                <span className="text-[11px] font-medium text-[#087B50] dark:text-emerald-400 shrink-0">
                                  Select
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                        {collegeSearch.trim()
                          ? 'No registered institutions match that search.'
                          : 'No production institutions are registered yet. Submit a New Institution request or explore the Demo Sandbox.'}
                      </p>
                    )}
                  </div>
                )}

                {/* Sub-mode 1: Instant Registration with Institution Code */}
                {regMode === 'code' && (
                  <form onSubmit={handleRegister} className="space-y-3.5" noValidate>
                    <div>
                      <label htmlFor="reg-code" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                        Institution Code
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="reg-code"
                          type="text"
                          required
                          value={regCode}
                          onChange={(e) => {
                            setRegCode(e.target.value);
                            setCodeValidation({ status: 'idle', message: '' });
                          }}
                          placeholder="e.g. NORTH-01"
                          className={`${inputClass} font-mono`}
                        />
                        <button
                          type="button"
                          disabled={validatingCode}
                          onClick={() => handleValidateCode()}
                          className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-[#F7F9F8] dark:bg-[#101815] hover:border-[#087B50] text-[#17231D] dark:text-[#F0F5F2] disabled:opacity-50 whitespace-nowrap"
                        >
                          {validatingCode ? 'Checking...' : 'Validate'}
                        </button>
                      </div>
                      {codeValidation.status === 'valid' && (
                        <p className="mt-1 text-xs text-[#087B50] dark:text-emerald-400 font-medium">
                          {codeValidation.message}
                        </p>
                      )}
                      {codeValidation.status === 'invalid' && (
                        <p className="mt-1 text-xs text-red-700 dark:text-red-400">
                          {codeValidation.message}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="reg-name" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Full Name
                        </label>
                        <input
                          id="reg-name"
                          type="text"
                          required
                          value={regName}
                          onChange={(e) => setRegName(e.target.value)}
                          placeholder="Jordan Taylor"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="reg-role" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Role
                        </label>
                        <select
                          id="reg-role"
                          value={regRole}
                          onChange={(e) => setRegRole(e.target.value as 'STUDENT' | 'FACULTY')}
                          className={inputClass}
                        >
                          <option value="STUDENT">Student</option>
                          <option value="FACULTY">Faculty</option>
                        </select>
                      </div>
                    </div>

                    {activeRegCollege && activeRegCollege.departments.length > 0 && (
                      <div>
                        <label htmlFor="reg-dept" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Department (optional)
                        </label>
                        <select
                          id="reg-dept"
                          value={regDepartmentId}
                          onChange={(e) => setRegDepartmentId(e.target.value)}
                          className={inputClass}
                        >
                          <option value="">No specific department</option>
                          {activeRegCollege.departments.map((d) => (
                            <option key={d.departmentId} value={d.departmentId}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div>
                      <label htmlFor="reg-email" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                        College Email
                      </label>
                      <input
                        id="reg-email"
                        type="email"
                        required
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="jordan@college.edu"
                        className={inputClass}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="reg-password" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Password
                        </label>
                        <div className="relative">
                          <input
                            id="reg-password"
                            type={showRegPwd ? 'text' : 'password'}
                            required
                            minLength={8}
                            value={regPassword}
                            onChange={(e) => setRegPassword(e.target.value)}
                            placeholder="8+ chars, letter & number"
                            className={`${inputClass} pr-10`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowRegPwd((v) => !v)}
                            aria-label={showRegPwd ? 'Hide password' : 'Show password'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718078]"
                          >
                            {showRegPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label htmlFor="reg-confirm-password" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Confirm Password
                        </label>
                        <div className="relative">
                          <input
                            id="reg-confirm-password"
                            type={showRegConfirmPwd ? 'text' : 'password'}
                            required
                            value={regConfirmPassword}
                            onChange={(e) => setRegConfirmPassword(e.target.value)}
                            placeholder="Re-enter password"
                            className={`${inputClass} pr-10`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowRegConfirmPwd((v) => !v)}
                            aria-label={showRegConfirmPwd ? 'Hide confirmation password' : 'Show confirmation password'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718078] hover:text-[#17231D] dark:hover:text-[#F0F5F2]"
                          >
                            {showRegConfirmPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>

                    {regPwdStrength && (
                      <p
                        className={`text-xs ${
                          regPwdStrength.valid
                            ? 'text-[#087B50] dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        Password strength ({regPwdStrength.strength}): {regPwdStrength.message}
                      </p>
                    )}

                    {regConfirmPassword && regPassword !== regConfirmPassword && (
                      <p className="text-xs text-red-700 dark:text-red-400">
                        Passwords do not match.
                      </p>
                    )}

                    <label className="flex items-start gap-2 text-xs text-[#4B5B53] dark:text-[#A8B9B0] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={regAcceptTerms}
                        onChange={(e) => setRegAcceptTerms(e.target.checked)}
                        className="mt-0.5 rounded border-[#CBD6D0] text-[#087B50]"
                      />
                      <span>
                        I agree to the{' '}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            setTermsOpen(true);
                          }}
                          className="font-semibold text-[#087B50] dark:text-emerald-400 underline"
                        >
                          CampusPulse Terms of Service
                        </button>{' '}
                        and acknowledge that administrator roles cannot be self-assigned.
                      </span>
                    </label>

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full py-2.5 px-4 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-all active:scale-[0.99] inline-flex items-center justify-center gap-2"
                    >
                      {busy ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <UserPlus className="w-4 h-4" aria-hidden="true" />
                      )}
                      <span>{busy ? 'Creating Account...' : 'Create Institutional Account'}</span>
                    </button>
                  </form>
                )}

                {/* Sub-mode 2: College Join Request (Admin Approval) + Status Check */}
                {regMode === 'request' && (
                  <div className="space-y-5">
                    <form onSubmit={handleSubmitJoinRequest} className="space-y-3.5" noValidate>
                      <p className="text-xs text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                        Need Maintenance Staff access or don't have a self-join code? Select your college above and submit a membership request for College Admin approval.
                      </p>

                      {selectedCollege && (
                        <div className="px-3 py-2 rounded-lg bg-[#E8F5EE] dark:bg-[#087B50]/15 text-xs text-[#064E3B] dark:text-emerald-300 font-medium">
                          Target College: {selectedCollege.name} ({selectedCollege.institutionCode})
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="jr-name" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                            Full Name
                          </label>
                          <input
                            id="jr-name"
                            type="text"
                            required
                            value={jrName}
                            onChange={(e) => setJrName(e.target.value)}
                            className={inputClass}
                          />
                        </div>
                        <div>
                          <label htmlFor="jr-role" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                            Requested Role
                          </label>
                          <select
                            id="jr-role"
                            value={jrRole}
                            onChange={(e) =>
                              setJrRole(e.target.value as 'STUDENT' | 'FACULTY' | 'MAINTENANCE')
                            }
                            className={inputClass}
                          >
                            <option value="STUDENT">Student</option>
                            <option value="FACULTY">Faculty</option>
                            <option value="MAINTENANCE">Maintenance Staff</option>
                          </select>
                        </div>
                      </div>

                      {selectedCollege && selectedCollege.departments.length > 0 && (
                        <div>
                          <label htmlFor="jr-dept" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                            Department (optional)
                          </label>
                          <select
                            id="jr-dept"
                            value={jrDepartmentId}
                            onChange={(e) => setJrDepartmentId(e.target.value)}
                            className={inputClass}
                          >
                            <option value="">Select department...</option>
                            {selectedCollege.departments.map((d) => (
                              <option key={d.departmentId} value={d.departmentId}>
                                {d.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div>
                        <label htmlFor="jr-email" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Institutional Email
                        </label>
                        <input
                          id="jr-email"
                          type="email"
                          required
                          value={jrEmail}
                          onChange={(e) => setJrEmail(e.target.value)}
                          placeholder="staff@college.edu"
                          className={inputClass}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="jr-password" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                            Password
                          </label>
                          <div className="relative">
                            <input
                              id="jr-password"
                              type={showJrPwd ? 'text' : 'password'}
                              required
                              value={jrPassword}
                              onChange={(e) => setJrPassword(e.target.value)}
                              className={`${inputClass} pr-10`}
                            />
                            <button
                              type="button"
                              onClick={() => setShowJrPwd((v) => !v)}
                              aria-label={showJrPwd ? 'Hide password' : 'Show password'}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718078]"
                            >
                              {showJrPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                        <div>
                          <label htmlFor="jr-confirm" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                            Confirm Password
                          </label>
                          <div className="relative">
                            <input
                              id="jr-confirm"
                              type={showJrConfirmPwd ? 'text' : 'password'}
                              required
                              value={jrConfirmPassword}
                              onChange={(e) => setJrConfirmPassword(e.target.value)}
                              className={`${inputClass} pr-10`}
                            />
                            <button
                              type="button"
                              onClick={() => setShowJrConfirmPwd((v) => !v)}
                              aria-label={showJrConfirmPwd ? 'Hide confirmation password' : 'Show confirmation password'}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718078] hover:text-[#17231D] dark:hover:text-[#F0F5F2]"
                            >
                              {showJrConfirmPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                      </div>

                      {jrPwdStrength && (
                        <p
                          className={`text-xs ${
                            jrPwdStrength.valid
                              ? 'text-[#087B50] dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          Password strength ({jrPwdStrength.strength}): {jrPwdStrength.message}
                        </p>
                      )}

                      {jrConfirmPassword && jrPassword !== jrConfirmPassword && (
                        <p className="text-xs text-red-700 dark:text-red-400">
                          Passwords do not match.
                        </p>
                      )}

                      <div>
                        <label htmlFor="jr-notes" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Verification Note (ID number, role details — optional)
                        </label>
                        <input
                          id="jr-notes"
                          type="text"
                          value={jrNotes}
                          onChange={(e) => setJrNotes(e.target.value)}
                          placeholder="e.g. Facilities HVAC Technician, Badge #412"
                          className={inputClass}
                        />
                      </div>

                      <label className="flex items-start gap-2 text-xs text-[#4B5B53] dark:text-[#A8B9B0] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={jrAcceptTerms}
                          onChange={(e) => setJrAcceptTerms(e.target.checked)}
                          className="mt-0.5 rounded border-[#CBD6D0] text-[#087B50]"
                        />
                        <span>
                          I agree to the{' '}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              setTermsOpen(true);
                            }}
                            className="font-semibold text-[#087B50] dark:text-emerald-400 underline"
                          >
                            CampusPulse Terms of Service
                          </button>{' '}
                          and await College Admin approval.
                        </span>
                      </label>

                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full py-2.5 px-4 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-all inline-flex items-center justify-center gap-2"
                      >
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <UserPlus className="w-4 h-4" aria-hidden="true" />}
                        <span>{busy ? 'Submitting...' : 'Submit College Join Request'}</span>
                      </button>
                    </form>

                    {/* Join Request Status Tracker */}
                    <div className="pt-4 border-t border-[#DDE5E0] dark:border-[#26352E] space-y-2.5">
                      <h3 className="text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                        Check Join Request Status
                      </h3>
                      <form onSubmit={handleCheckJoinStatus} className="flex gap-2">
                        <input
                          type="email"
                          value={statusEmail}
                          onChange={(e) => setStatusEmail(e.target.value)}
                          placeholder="Enter email used in request"
                          className={`${inputClass} py-2 text-xs`}
                        />
                        <button
                          type="submit"
                          disabled={checkingStatus}
                          className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-[#F7F9F8] dark:bg-[#101815] hover:border-[#087B50] whitespace-nowrap"
                        >
                          {checkingStatus ? 'Checking...' : 'Check Status'}
                        </button>
                      </form>
                      {statusResults !== null && (
                        statusResults.length === 0 ? (
                          <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                            No join requests found for that email address.
                          </p>
                        ) : (
                          <div className="divide-y divide-[#DDE5E0] dark:divide-[#26352E] border border-[#DDE5E0] dark:border-[#26352E] rounded-lg">
                            {statusResults.map((req) => (
                              <div key={req.requestId} className="p-2.5 text-xs space-y-0.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                                    {req.collegeName} ({req.institutionCode})
                                  </span>
                                  <span
                                    className={`font-semibold ${
                                      req.status === 'APPROVED'
                                        ? 'text-[#087B50] dark:text-emerald-400'
                                        : req.status === 'REJECTED'
                                        ? 'text-red-700 dark:text-red-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                    }`}
                                  >
                                    {req.status}
                                  </span>
                                </div>
                                <p className="text-[#718078] dark:text-[#9EB0A6]">
                                  Role: {formatRole(req.requestedRole)} · Submitted {formatDateTime(req.createdAt)}
                                </p>
                                {req.reviewNote && (
                                  <p className="text-[#4B5B53] dark:text-[#B4C4BC]">Note: {req.reviewNote}</p>
                                )}
                              </div>
                            ))}
                          </div>
                        )
                      )}
                    </div>
                  </div>
                )}

                {/* Sub-mode 3: New Institution Onboarding Request */}
                {regMode === 'onboard' && (
                  <form onSubmit={handleSubmitOnboarding} className="space-y-3.5" noValidate>
                    <div className="p-3 rounded-lg bg-[#F7F9F8] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E] text-xs text-[#4B5B53] dark:text-[#A8B9B0] flex items-start gap-2">
                      <Clock className="w-4 h-4 text-[#087B50] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        New institutions require verification and approval by a Platform Super Admin before the college tenant and College Administrator account are activated.
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="onb-name" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          College / University Name
                        </label>
                        <input
                          id="onb-name"
                          type="text"
                          required
                          value={onbCollegeName}
                          onChange={(e) => setOnbCollegeName(e.target.value)}
                          placeholder="Northgate Institute of Technology"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="onb-code" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Desired Institution Code
                        </label>
                        <input
                          id="onb-code"
                          type="text"
                          required
                          value={onbCode}
                          onChange={(e) => setOnbCode(e.target.value.toUpperCase())}
                          placeholder="NORTHGATE-01"
                          className={`${inputClass} font-mono`}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="onb-admin-name" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Primary Administrator Name
                        </label>
                        <input
                          id="onb-admin-name"
                          type="text"
                          required
                          value={onbAdminName}
                          onChange={(e) => setOnbAdminName(e.target.value)}
                          placeholder="Dr. Elena Brooks"
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label htmlFor="onb-admin-email" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Administrator Email
                        </label>
                        <input
                          id="onb-admin-email"
                          type="email"
                          required
                          value={onbAdminEmail}
                          onChange={(e) => setOnbAdminEmail(e.target.value)}
                          placeholder="admin@northgate.edu"
                          className={inputClass}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="onb-pwd" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Administrator Password
                        </label>
                        <div className="relative">
                          <input
                            id="onb-pwd"
                            type={showOnbPwd ? 'text' : 'password'}
                            required
                            value={onbAdminPassword}
                            onChange={(e) => setOnbAdminPassword(e.target.value)}
                            className={`${inputClass} pr-10`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowOnbPwd((v) => !v)}
                            aria-label={showOnbPwd ? 'Hide password' : 'Show password'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718078]"
                          >
                            {showOnbPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label htmlFor="onb-confirm" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                          Confirm Password
                        </label>
                        <div className="relative">
                          <input
                            id="onb-confirm"
                            type={showOnbConfirmPwd ? 'text' : 'password'}
                            required
                            value={onbAdminConfirm}
                            onChange={(e) => setOnbAdminConfirm(e.target.value)}
                            className={`${inputClass} pr-10`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowOnbConfirmPwd((v) => !v)}
                            aria-label={showOnbConfirmPwd ? 'Hide confirmation password' : 'Show confirmation password'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718078] hover:text-[#17231D] dark:hover:text-[#F0F5F2]"
                          >
                            {showOnbConfirmPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>

                    {onbPwdStrength && (
                      <p
                        className={`text-xs ${
                          onbPwdStrength.valid
                            ? 'text-[#087B50] dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        Password strength ({onbPwdStrength.strength}): {onbPwdStrength.message}
                      </p>
                    )}

                    {onbAdminConfirm && onbAdminPassword !== onbAdminConfirm && (
                      <p className="text-xs text-red-700 dark:text-red-400">
                        Administrator passwords do not match.
                      </p>
                    )}

                    <div>
                      <label htmlFor="onb-notes" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                        Institutional Details (optional)
                      </label>
                      <textarea
                        id="onb-notes"
                        rows={2}
                        value={onbNotes}
                        onChange={(e) => setOnbNotes(e.target.value)}
                        placeholder="Campus size, official domain, or verification details..."
                        className={inputClass}
                      />
                    </div>

                    <label className="flex items-start gap-2 text-xs text-[#4B5B53] dark:text-[#A8B9B0] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={onbAcceptTerms}
                        onChange={(e) => setOnbAcceptTerms(e.target.checked)}
                        className="mt-0.5 rounded border-[#CBD6D0] text-[#087B50]"
                      />
                      <span>
                        I confirm I am authorized to request onboarding for this institution and accept the{' '}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            setTermsOpen(true);
                          }}
                          className="font-semibold text-[#087B50] dark:text-emerald-400 underline"
                        >
                          Terms of Service
                        </button>
                        .
                      </span>
                    </label>

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full py-2.5 px-4 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-all inline-flex items-center justify-center gap-2"
                    >
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Building2 className="w-4 h-4" aria-hidden="true" />}
                      <span>{busy ? 'Submitting Request...' : 'Submit Institution Onboarding Request'}</span>
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* ==================== FIRST-RUN SUPER ADMIN SETUP ==================== */}
            {tab === 'bootstrap' && health?.needsSuperAdminBootstrap && (
              <form onSubmit={handleBootstrap} className="space-y-3.5" noValidate>
                <p className="text-xs text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                  No production Platform Super Admin exists yet. Claim this one-time setup to register institutions, review onboarding requests, and provision college administrators.
                </p>
                <div>
                  <label htmlFor="boot-name" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                    Administrator Name
                  </label>
                  <input
                    id="boot-name"
                    type="text"
                    required
                    value={bootName}
                    onChange={(e) => setBootName(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="boot-email" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                    Administrator Email
                  </label>
                  <input
                    id="boot-email"
                    type="email"
                    required
                    value={bootEmail}
                    onChange={(e) => setBootEmail(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="boot-password" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="boot-password"
                        type={showBootPwd ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={bootPassword}
                        onChange={(e) => setBootPassword(e.target.value)}
                        className={`${inputClass} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowBootPwd((v) => !v)}
                        aria-label={showBootPwd ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718078]"
                      >
                        {showBootPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="boot-confirm" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                      Confirm Password
                    </label>
                    <div className="relative">
                      <input
                        id="boot-confirm"
                        type={showBootConfirmPwd ? 'text' : 'password'}
                        required
                        value={bootConfirmPassword}
                        onChange={(e) => setBootConfirmPassword(e.target.value)}
                        className={`${inputClass} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowBootConfirmPwd((v) => !v)}
                        aria-label={showBootConfirmPwd ? 'Hide confirmation password' : 'Show confirmation password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718078] hover:text-[#17231D] dark:hover:text-[#F0F5F2]"
                      >
                        {showBootConfirmPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </div>
                {bootPwdStrength && (
                  <p
                    className={`text-xs ${
                      bootPwdStrength.valid
                        ? 'text-[#087B50] dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    Password strength ({bootPwdStrength.strength}): {bootPwdStrength.message}
                  </p>
                )}
                <div>
                  <label htmlFor="boot-secret" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                    Bootstrap Secret (only if configured in environment)
                  </label>
                  <input
                    id="boot-secret"
                    type="password"
                    value={bootSecret}
                    onChange={(e) => setBootSecret(e.target.value)}
                    placeholder="Leave blank if unset"
                    className={inputClass}
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 px-4 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-all inline-flex items-center justify-center gap-2"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <ShieldCheck className="w-4 h-4" aria-hidden="true" />}
                  <span>{busy ? 'Initializing...' : 'Initialize Platform Super Admin'}</span>
                </button>
              </form>
            )}
          </section>

          {/* Right column: Isolated Demo Sandbox */}
          <section
            ref={demoSectionRef}
            className={`lg:col-span-6 bg-white dark:bg-[#18221D] border rounded-2xl p-6 sm:p-7 shadow-2xs cp-enter transition-colors ${
              demoHighlighted
                ? 'border-[#087B50] ring-2 ring-[#087B50]/20'
                : 'border-[#DDE5E0] dark:border-[#26352E]'
            }`}
          >
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#DDE5E0] dark:border-[#26352E]">
              <div>
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 mb-1">
                  DEMO DATA · Isolated Evaluation Sandbox
                </p>
                <h2 className="text-xl font-bold text-[#17231D] dark:text-[#F0F5F2]">
                  Explore Multi-College Operations by Role
                </h2>
                <p className="mt-1 text-sm text-[#718078] dark:text-[#9EB0A6]">
                  Launch any role across Demo College Alpha and Demo College Beta to test issue reporting, tenant isolation, maintenance resolution, and analytics. Demo accounts are strictly isolated from production colleges.
                </p>
              </div>
              <Users className="w-5 h-5 text-[#718078] shrink-0 mt-1" aria-hidden="true" />
            </div>

            <div className="mt-5 space-y-5">
              {superPersona && (
                <div>
                  <h3 className="text-xs font-semibold text-[#4B5B53] dark:text-[#B4C4BC] mb-2">
                    Platform Governance (Demo Colleges Only)
                  </h3>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleEnterDemo(superPersona.userId)}
                    className="w-full text-left px-4 py-3 border border-[#DDE5E0] dark:border-[#26352E] hover:border-[#087B50] dark:hover:border-emerald-500 hover:bg-[#E8F5EE]/50 dark:hover:bg-[#087B50]/10 rounded-xl transition-all flex items-center justify-between gap-4 disabled:opacity-50"
                  >
                    <div>
                      <div className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                        {superPersona.name}
                      </div>
                      <div className="text-xs text-[#718078] dark:text-[#9EB0A6] mt-0.5">
                        {formatRole(superPersona.role)} · Register demo colleges, manage demo admins, inspect aggregate health
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[#087B50] dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                      Demo College Alpha
                    </h3>
                    <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6]">
                      DEMO-ALPHA
                    </span>
                  </div>
                  <div className="divide-y divide-[#DDE5E0] dark:divide-[#26352E] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl overflow-hidden">
                    {alphaPersonas.map((p) => (
                      <button
                        key={p.userId}
                        type="button"
                        disabled={busy}
                        onClick={() => handleEnterDemo(p.userId)}
                        className="w-full text-left px-3.5 py-2.5 bg-white dark:bg-[#18221D] hover:bg-[#E8F5EE]/60 dark:hover:bg-[#1F2D27] transition-colors flex items-center justify-between gap-3 disabled:opacity-50"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#17231D] dark:text-[#F0F5F2] truncate">
                            {p.name}
                          </div>
                          <div className="text-xs text-[#718078] dark:text-[#9EB0A6] truncate">
                            {formatRole(p.role)}
                            {p.departmentName ? ` · ${p.departmentName}` : ''}
                          </div>
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-[#718078] shrink-0" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                      Demo College Beta
                    </h3>
                    <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6]">
                      DEMO-BETA
                    </span>
                  </div>
                  <div className="divide-y divide-[#DDE5E0] dark:divide-[#26352E] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl overflow-hidden">
                    {betaPersonas.map((p) => (
                      <button
                        key={p.userId}
                        type="button"
                        disabled={busy}
                        onClick={() => handleEnterDemo(p.userId)}
                        className="w-full text-left px-3.5 py-2.5 bg-white dark:bg-[#18221D] hover:bg-[#E8F5EE]/60 dark:hover:bg-[#1F2D27] transition-colors flex items-center justify-between gap-3 disabled:opacity-50"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#17231D] dark:text-[#F0F5F2] truncate">
                            {p.name}
                          </div>
                          <div className="text-xs text-[#718078] dark:text-[#9EB0A6] truncate">
                            {formatRole(p.role)}
                            {p.departmentName ? ` · ${p.departmentName}` : ''}
                          </div>
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-[#718078] shrink-0" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Honest Forgot Password Dialog */}
      {forgotOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="forgot-dialog-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setForgotOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
        >
          <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-2xl max-w-md w-full p-6 shadow-xl cp-enter space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#DDE5E0] dark:border-[#26352E]">
              <h3 id="forgot-dialog-title" className="text-base font-bold text-[#17231D] dark:text-[#F0F5F2]">
                Password Reset Assistance
              </h3>
              <button
                type="button"
                onClick={() => setForgotOpen(false)}
                aria-label="Close dialog"
                className="p-1 text-[#718078] hover:text-[#17231D] dark:hover:text-[#F0F5F2]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
              Automated email password reset is not configured in this deployment. To regain access to an institutional account, contact your College Administrator (or Platform Super Administrator for college admin accounts) to reissue access.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setForgotOpen(false)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#087B50] hover:bg-[#064E3B] text-white"
              >
                Understood
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Terms of Service Dialog */}
      {termsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="terms-dialog-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTermsOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
        >
          <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-2xl max-w-md w-full p-6 shadow-xl cp-enter space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#DDE5E0] dark:border-[#26352E]">
              <h3 id="terms-dialog-title" className="text-base font-bold text-[#17231D] dark:text-[#F0F5F2]">
                CampusPulse Terms of Service
              </h3>
              <button
                type="button"
                onClick={() => setTermsOpen(false)}
                aria-label="Close terms dialog"
                className="p-1 text-[#718078] hover:text-[#17231D] dark:hover:text-[#F0F5F2]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-sm text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed space-y-2.5">
              <p>
                CampusPulse coordinates institutional campus maintenance, IT support, and operations. Accounts are strictly scoped to their assigned college and role permissions.
              </p>
              <p>
                Self-registration grants Student or Faculty access only. Maintenance staff require College Administrator approval, and College Administrator or Platform Super Administrator roles cannot be self-assigned.
              </p>
              <p>
                For life-safety emergencies, always contact campus security or local emergency services immediately in addition to filing a report.
              </p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setTermsOpen(false)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#087B50] hover:bg-[#064E3B] text-white"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
