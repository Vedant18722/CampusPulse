import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  BookOpen,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  CopyCheck,
  Cpu,
  GraduationCap,
  Layers,
  Loader2,
  Menu,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { api, type HealthInfo } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { ThemeToggle } from '../lib/theme';
import { isValidEmail } from '../shared/validation';
import { CampusPulseLogo } from './CampusPulseLogo';
import { useToast } from './ToastProvider';

interface LandingPageProps {
  onOpenAuth: (initialTab?: 'login' | 'register' | 'demo') => void;
}

const NAV_LINKS = [
  { id: 'home', label: 'Home' },
  { id: 'features', label: 'Features' },
  { id: 'how-it-works', label: 'How It Works' },
  { id: 'solutions', label: 'Solutions' },
  { id: 'about', label: 'About' },
  { id: 'contact', label: 'Contact' },
];

export function LandingPage({ onOpenAuth }: LandingPageProps) {
  const { pushToast } = useToast();
  const [activeSection, setActiveSection] = useState('home');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [previewTab, setPreviewTab] = useState<'admin' | 'maintenance' | 'student'>('admin');
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);
  const [contactOpen, setContactOpen] = useState(false);

  // Contact form state
  const [cName, setCName] = useState('');
  const [cInstitution, setCInstitution] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cMessage, setCMessage] = useState('');
  const [cError, setCError] = useState<string | null>(null);
  const [cSubmitting, setCSubmitting] = useState(false);

  useEffect(() => {
    api.health().then(setHealth).catch(() => {});
  }, []);

  useEffect(() => {
    if (!contactOpen && !legalModal) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setContactOpen(false);
        setLegalModal(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [contactOpen, legalModal]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id);
          }
        }
      },
      { rootMargin: '-35% 0px -55% 0px' }
    );

    for (const item of NAV_LINKS) {
      const el = document.getElementById(item.id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);

  function scrollToSection(id: string) {
    setMobileOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setActiveSection(id);
    }
  }

  async function handleContactSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCError(null);
    if (cName.trim().length < 2) {
      setCError('Please enter your name (at least 2 characters).');
      return;
    }
    if (!isValidEmail(cEmail)) {
      setCError('Please enter a valid institutional email address.');
      return;
    }
    if (cMessage.trim().length < 10) {
      setCError('Please include a brief description of your campus inquiry (at least 10 characters).');
      return;
    }

    setCSubmitting(true);
    try {
      const res = await api.submitContactInquiry({
        name: cName.trim(),
        email: cEmail.trim(),
        institution: cInstitution.trim(),
        message: cMessage.trim(),
      });
      setContactOpen(false);
      setCName('');
      setCInstitution('');
      setCEmail('');
      setCMessage('');
      pushToast(res.message || 'Your campus inquiry has been submitted.', 'success');
    } catch (err: unknown) {
      setCError(getErrorMessage(err, 'Unable to submit your inquiry right now. Please try again.'));
    } finally {
      setCSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F7F9F8] dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] flex flex-col">
      {/* Sticky Top Navigation */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#101815]/95 backdrop-blur-sm border-b border-[#DDE5E0] dark:border-[#24322B]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <a
            href="#home"
            onClick={(e) => {
              e.preventDefault();
              scrollToSection('home');
            }}
            className="shrink-0"
          >
            <CampusPulseLogo variant="horizontal" size="md" />
          </a>

          <nav className="hidden lg:flex items-center gap-6" aria-label="Primary">
            {NAV_LINKS.map((link) => {
              const active = activeSection === link.id;
              return (
                <a
                  key={link.id}
                  href={`#${link.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToSection(link.id);
                  }}
                  className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 ${
                    active
                      ? 'text-[#087B50] dark:text-emerald-400 border-[#087B50] dark:border-emerald-400'
                      : 'text-[#4B5B53] dark:text-[#9EB0A6] border-transparent hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
                  }`}
                >
                  {link.label}
                </a>
              );
            })}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle variant="icon" />
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="hidden sm:inline-flex items-center px-3.5 py-2 text-sm font-medium text-[#17231D] dark:text-[#F0F5F2] hover:text-[#087B50] dark:hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#087B50] hover:bg-[#064E3B] text-white text-sm font-medium transition-all active:scale-[0.99] whitespace-nowrap shrink-0"
            >
              <span>Get Started</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileOpen}
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#DDE5E0] dark:border-[#26352E] text-[#17231D] dark:text-[#F0F5F2]"
            >
              {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileOpen && (
          <div className="lg:hidden border-t border-[#DDE5E0] dark:border-[#24322B] bg-white dark:bg-[#18221D] px-4 py-4 space-y-2 cp-enter">
            {NAV_LINKS.map((link) => (
              <a
                key={link.id}
                href={`#${link.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection(link.id);
                }}
                className={`block px-3 py-2 rounded-lg text-sm font-medium ${
                  activeSection === link.id
                    ? 'bg-[#E8F5EE] dark:bg-[#087B50]/20 text-[#087B50] dark:text-emerald-400'
                    : 'text-[#17231D] dark:text-[#D5E1DA] hover:bg-[#F7F9F8] dark:hover:bg-[#101815]'
                }`}
              >
                {link.label}
              </a>
            ))}
            <div className="pt-3 border-t border-[#DDE5E0] dark:border-[#26352E] grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onOpenAuth('login');
                }}
                className="py-2.5 px-3 rounded-lg border border-[#DDE5E0] dark:border-[#26352E] text-sm font-medium text-[#17231D] dark:text-[#F0F5F2]"
              >
                Login
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onOpenAuth('register');
                }}
                className="py-2.5 px-3 rounded-lg bg-[#087B50] hover:bg-[#064E3B] text-white text-sm font-medium"
              >
                Get Started
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section id="home" className="relative overflow-hidden border-b border-[#DDE5E0] dark:border-[#24322B]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-gradient-to-b from-[#E8F5EE]/75 via-[#E8F5EE]/20 to-transparent dark:from-[#087B50]/15 dark:via-transparent"
          />
          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 py-16 lg:py-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
              <div className="lg:col-span-6 space-y-6">
                <p className="text-sm font-semibold text-[#087B50] dark:text-emerald-400">
                  Smart Campus. Connected Community.
                </p>
                <h1 className="text-[clamp(2.25rem,4.2vw,3.5rem)] font-bold tracking-tight leading-[1.1] text-[#17231D] dark:text-[#F0F5F2]">
                  One Connected Campus. Infinite Possibilities.
                </h1>
                <p className="text-base sm:text-lg text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed max-w-xl">
                  CampusPulse brings students, faculty and campus teams together through intelligent issue reporting, faster resolutions and data-driven campus operations.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => onOpenAuth('register')}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#087B50] hover:bg-[#064E3B] text-white text-sm font-semibold transition-all active:scale-[0.99] shadow-xs"
                  >
                    <span>Get Started</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenAuth('demo')}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border border-[#087B50]/40 bg-[#E8F5EE] dark:bg-[#087B50]/15 hover:border-[#087B50] text-[#064E3B] dark:text-emerald-300 text-sm font-semibold transition-colors"
                  >
                    <span>Try Demo Sandbox</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollToSection('features')}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#18221D] hover:border-[#087B50] text-[#17231D] dark:text-[#F0F5F2] text-sm font-medium transition-colors"
                  >
                    <span>Explore Features</span>
                  </button>
                </div>

                <div className="pt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#718078] dark:text-[#9EB0A6]">
                  <span>Multi-college tenant isolation</span>
                  <span aria-hidden="true">·</span>
                  <span>Auditable complaint-to-closure lifecycle</span>
                  <span aria-hidden="true">·</span>
                  <span>Deterministic priority + Gemini AI</span>
                </div>
              </div>

              {/* Interactive Product Preview */}
              <div className="lg:col-span-6">
                <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-2xl shadow-sm overflow-hidden">
                  {/* Preview Top Bar */}
                  <div className="px-5 py-3.5 border-b border-[#DDE5E0] dark:border-[#26352E] bg-[#F7F9F8] dark:bg-[#131C18] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <CampusPulseLogo variant="icon" size="sm" animated />
                      <span className="text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                        Interactive Workspace Preview
                      </span>
                    </div>
                    <div
                      role="tablist"
                      aria-label="Workspace preview perspective"
                      className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#E9EFEA] dark:bg-[#101815]"
                    >
                      {(
                        [
                          { id: 'admin', label: 'Admin' },
                          { id: 'maintenance', label: 'Maintenance' },
                          { id: 'student', label: 'Student' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          role="tab"
                          aria-selected={previewTab === t.id}
                          onClick={() => setPreviewTab(t.id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                            previewTab === t.id
                              ? 'bg-white dark:bg-[#1F2D27] text-[#17231D] dark:text-[#F0F5F2] shadow-2xs'
                              : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Subtle architectural pulse waveform header */}
                  <div className="px-5 pt-4 pb-2">
                    <svg
                      viewBox="0 0 560 44"
                      className="w-full h-10 text-[#087B50] dark:text-emerald-400"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M0 24H150L168 10L184 36L200 18L216 24H370L388 12L404 34L420 20L436 24H560"
                        stroke="currentColor"
                        strokeOpacity="0.35"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="cp-pulse-animate"
                      />
                      <circle cx="168" cy="10" r="3" fill="currentColor" />
                      <circle cx="388" cy="12" r="3" fill="currentColor" />
                    </svg>
                  </div>

                  {/* Preview Body */}
                  <div className="px-5 pb-5 space-y-3.5">
                    {previewTab === 'admin' && (
                      <>
                        <div className="flex items-center justify-between text-xs text-[#718078] dark:text-[#9EB0A6]">
                          <span>College Control Center · Triage Queue</span>
                          <span className="font-mono">Live Lifecycle</span>
                        </div>
                        <div className="divide-y divide-[#DDE5E0] dark:divide-[#26352E] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl overflow-hidden text-xs">
                          <div className="p-3.5 flex items-center justify-between gap-3 bg-white dark:bg-[#18221D]">
                            <div>
                              <p className="font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                                Chemistry Lab 204 — Sparking Wall Outlet
                              </p>
                              <p className="text-[#718078] dark:text-[#9EB0A6] mt-0.5">
                                Science Hall · Safety Escalation Flagged · Under Review
                              </p>
                            </div>
                            <span className="font-semibold text-red-700 dark:text-red-400 shrink-0">
                              Critical
                            </span>
                          </div>
                          <div className="p-3.5 flex items-center justify-between gap-3 bg-white dark:bg-[#18221D]">
                            <div>
                              <p className="font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                                Lecture Theatre 101 — HVAC Cooling Failure
                              </p>
                              <p className="text-[#718078] dark:text-[#9EB0A6] mt-0.5">
                                Science Hall · Recurring Pattern · Assigned to Facilities
                              </p>
                            </div>
                            <span className="font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                              High
                            </span>
                          </div>
                          <div className="p-3.5 flex items-center justify-between gap-3 bg-white dark:bg-[#18221D]">
                            <div>
                              <p className="font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                                Seminar Room 302 — Projector HDMI Input Drop
                              </p>
                              <p className="text-[#718078] dark:text-[#9EB0A6] mt-0.5">
                                Science Hall · Impacts Teaching · In Progress
                              </p>
                            </div>
                            <span className="font-medium text-[#087B50] dark:text-emerald-400 shrink-0">
                              Medium
                            </span>
                          </div>
                        </div>
                      </>
                    )}

                    {previewTab === 'maintenance' && (
                      <>
                        <div className="flex items-center justify-between text-xs text-[#718078] dark:text-[#9EB0A6]">
                          <span>Technician Dispatch · Field Execution</span>
                          <span className="font-mono">Evidence & Audit</span>
                        </div>
                        <div className="border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4 space-y-3 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                              Task: Replace HDMI wall-plate coupler
                            </span>
                            <span className="font-medium text-[#087B50] dark:text-emerald-400">
                              In Progress
                            </span>
                          </div>
                          <p className="text-[#718078] dark:text-[#9EB0A6]">
                            Science & Engineering Hall · Floor 3, Room 302 · IT & Classroom AV
                          </p>
                          <div className="pt-2 border-t border-[#DDE5E0] dark:border-[#26352E] flex items-center justify-between text-[#4B5B53] dark:text-[#B4C4BC]">
                            <span>1. Start work → 2. Log repair notes → 3. Upload photo proof</span>
                            <Wrench className="w-3.5 h-3.5 text-[#087B50] dark:text-emerald-400 shrink-0" aria-hidden="true" />
                          </div>
                        </div>
                      </>
                    )}

                    {previewTab === 'student' && (
                      <>
                        <div className="flex items-center justify-between text-xs text-[#718078] dark:text-[#9EB0A6]">
                          <span>Reporter Verification · Transparent Timeline</span>
                          <span className="font-mono">Confirm or Reopen</span>
                        </div>
                        <div className="border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4 space-y-3 text-xs">
                          <p className="font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                            Central Library — East Wing Wi-Fi Access Point Offline
                          </p>
                          <p className="text-[#718078] dark:text-[#9EB0A6]">
                            Technician replaced failed PoE injector and verified 5 GHz coverage. Awaiting reporter confirmation before final closure.
                          </p>
                          <div className="flex items-center gap-2 pt-1">
                            <span className="font-semibold text-[#087B50] dark:text-emerald-400">
                              Confirm Resolution
                            </span>
                            <span className="text-[#718078]">·</span>
                            <span className="text-[#4B5B53] dark:text-[#B4C4BC]">
                              Reopen with Mandatory Reason
                            </span>
                          </div>
                        </div>
                      </>
                    )}

                    <div className="pt-1 flex items-center justify-between text-xs">
                      <span className="text-[#718078] dark:text-[#9EB0A6]">
                        Illustrative workflow preview — launch the live Demo Sandbox to inspect real database records.
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenAuth('demo')}
                        className="font-semibold text-[#087B50] dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0 ml-3"
                      >
                        Try Demo →
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Platform Overview / Features */}
        <section id="features" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 lg:py-24">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold text-[#087B50] dark:text-emerald-400">
              Platform Capabilities
            </p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
              Built for Complete Campus Operations
            </h2>
            <p className="mt-3 text-sm sm:text-base text-[#4B5B53] dark:text-[#A8B9B0]">
              Every module connects directly to a tenant-isolated backend so reported problems move cleanly from intake to verified repair.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[
              {
                icon: ClipboardCheck,
                title: 'Report Campus Issues',
                desc: 'Structured forms for students and faculty with building, floor, room, affected population, teaching impact, and validated photo uploads.',
              },
              {
                icon: Sparkles,
                title: 'AI-Powered Issue Classification',
                desc: 'Server-side Gemini multimodal analysis suggests category, department, severity, and next action while clearly distinguishing AI advice from verified decisions.',
              },
              {
                icon: ShieldCheck,
                title: 'Smart Priority Detection',
                desc: 'Deterministic, college-configurable rules score urgency and automatically flag safety hazards for immediate human review—even if AI is offline.',
              },
              {
                icon: Activity,
                title: 'Real-Time Issue Tracking',
                desc: 'Every transition writes an immutable audit trail with actor, timestamp, and reason, paired with persistent in-app notifications.',
              },
              {
                icon: UserCheck,
                title: 'Intelligent Maintenance Assignments',
                desc: 'College administrators route tickets to same-college departments and technicians who log work notes and upload resolution photo proof.',
              },
              {
                icon: BarChart3,
                title: 'Campus Analytics',
                desc: 'Real-data building hotspot views, recurring failure detection, SLA overdue rates, median resolution times, and CSV report exports.',
              },
            ].map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-6 hover:border-[#087B50]/50 dark:hover:border-emerald-500/40 transition-colors"
                >
                  <div className="w-10 h-10 rounded-lg bg-[#E8F5EE] dark:bg-[#087B50]/20 text-[#087B50] dark:text-emerald-400 flex items-center justify-center mb-4">
                    <Icon className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-base font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                    {feat.title}
                  </h3>
                  <p className="mt-2 text-sm text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                    {feat.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* How It Works — 4-Step Timeline */}
        <section
          id="how-it-works"
          className="bg-white dark:bg-[#141D19] border-y border-[#DDE5E0] dark:border-[#24322B]"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 lg:py-24">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold text-[#087B50] dark:text-emerald-400">
                How It Works
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
                Four Verified Steps from Report to Resolution
              </h2>
            </div>

            <ol className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {[
                {
                  step: '01',
                  title: 'Report an issue',
                  desc: 'A student or faculty member submits location details, urgency context, and an optional photo through their college portal.',
                },
                {
                  step: '02',
                  title: 'AI analyzes and prioritizes it',
                  desc: 'Deterministic rules calculate priority and SLA deadlines immediately while Gemini provides advisory classification and safety checks.',
                },
                {
                  step: '03',
                  title: 'Campus administration assigns the task',
                  desc: 'College administrators review triage suggestions, link any duplicates without deleting records, and dispatch an authorized technician.',
                },
                {
                  step: '04',
                  title: 'Maintenance team resolves the issue',
                  desc: 'Technicians log progress, upload resolution proof, and mark completed—then the reporter confirms closure or reopens with a reason.',
                },
              ].map((item) => (
                <li
                  key={item.step}
                  className="bg-[#F7F9F8] dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-6 flex flex-col justify-between"
                >
                  <div>
                    <span className="font-mono text-xs font-semibold text-[#087B50] dark:text-emerald-400">
                      Step {item.step}
                    </span>
                    <h3 className="mt-2 text-base font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                      {item.title}
                    </h3>
                    <p className="mt-2 text-sm text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Role-Based Solutions */}
        <section id="solutions" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 lg:py-24">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold text-[#087B50] dark:text-emerald-400">
              Role-Based Solutions
            </p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
              Dedicated Workspaces for Every Campus Role
            </h2>
          </div>

          <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              {
                icon: GraduationCap,
                role: 'Students',
                summary: 'Report and track campus problems.',
                points: [
                  'Guided issue intake with photo attachments',
                  'Transparent status timeline & notifications',
                  'Confirm repairs, reopen, and share feedback',
                ],
              },
              {
                icon: BookOpen,
                role: 'Faculty',
                summary: 'Report academic infrastructure issues.',
                points: [
                  'Flag classroom and laboratory disruptions',
                  'Prioritize active teaching-impacting failures',
                  'Add follow-up clarifications and evidence',
                ],
              },
              {
                icon: Wrench,
                role: 'Maintenance Teams',
                summary: 'Manage and resolve assigned tasks.',
                points: [
                  'Priority-sorted queue by building & department',
                  'Record work logs and request reporter info',
                  'Upload completion photos before resolution',
                ],
              },
              {
                icon: Building2,
                role: 'Administrators',
                summary: 'Monitor and optimize campus operations.',
                points: [
                  'Triage queue, staff dispatch & SLA rules',
                  'Building hotspots & recurring pattern analytics',
                  'Multi-college governance for Super Admins',
                ],
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.role}
                  className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-6 flex flex-col justify-between"
                >
                  <div>
                    <div className="w-10 h-10 rounded-lg bg-[#E8F5EE] dark:bg-[#087B50]/20 text-[#087B50] dark:text-emerald-400 flex items-center justify-center mb-4">
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <h3 className="text-base font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                      {card.role}
                    </h3>
                    <p className="mt-1 text-sm font-medium text-[#087B50] dark:text-emerald-400">
                      {card.summary}
                    </p>
                    <ul className="mt-4 space-y-2 text-xs text-[#4B5B53] dark:text-[#A8B9B0]">
                      {card.points.map((pt) => (
                        <li key={pt} className="flex items-start gap-2">
                          <CheckCircle2
                            className="w-3.5 h-3.5 text-[#087B50] dark:text-emerald-400 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenAuth('demo')}
                    className="mt-6 inline-flex items-center gap-1.5 text-xs font-semibold text-[#087B50] dark:text-emerald-400 hover:underline"
                  >
                    <span>Explore {card.role} Portal</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* AI Intelligence & Deterministic Architecture */}
        <section className="bg-white dark:bg-[#141D19] border-y border-[#DDE5E0] dark:border-[#24322B]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 lg:py-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
              <div className="lg:col-span-5 space-y-4">
                <p className="text-xs font-semibold text-[#087B50] dark:text-emerald-400">
                  Responsible Campus Intelligence
                </p>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
                  Deterministic Reliability Paired with Gemini AI
                </h2>
                <p className="text-sm text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                  CampusPulse never depends on an external model to enforce safety or workflow rules. Built-in deterministic engines run on every request, while optional Gemini AI enriches triage and executive summaries when configured on the server.
                </p>
                <div className="pt-2 text-xs text-[#4B5B53] dark:text-[#A8B9B0] space-y-1">
                  <p>
                    <strong className="text-[#17231D] dark:text-[#F0F5F2]">Current Server Status:</strong>{' '}
                    {health
                      ? health.geminiConfigured
                        ? 'Gemini API key detected server-side (multimodal triage & insights active).'
                        : 'Running in Deterministic Rules Mode (configure GEMINI_API_KEY on server to enable Gemini suggestions).'
                      : 'Checking backend service status...'}
                  </p>
                </div>
              </div>

              <div className="lg:col-span-7 divide-y divide-[#DDE5E0] dark:divide-[#26352E] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl bg-[#F7F9F8] dark:bg-[#18221D]">
                {[
                  {
                    icon: Sparkles,
                    title: 'Gemini-Powered Issue Analysis',
                    mode: 'Requires Server GEMINI_API_KEY',
                    desc: 'Evaluates PII-sanitized report text and optional attached photos through a strict JSON schema to suggest category, department, severity, and recommended action.',
                  },
                  {
                    icon: Cpu,
                    title: 'Deterministic Priority Engine',
                    mode: 'Always Active (Built-In)',
                    desc: 'Scores safety keywords, severity, affected people, teaching impact, recurrence, age, and overdue SLA targets. Safety escalations cannot be downgraded by AI.',
                  },
                  {
                    icon: CopyCheck,
                    title: 'Duplicate Issue Detection',
                    mode: 'Always Active (Built-In)',
                    desc: 'Surfaces matching open reports within the same college, building, category, and 14-day window so staff can link duplicates without losing original records.',
                  },
                  {
                    icon: Layers,
                    title: 'Recurring Problem Identification',
                    mode: 'Always Active (Built-In)',
                    desc: 'Aggregates stored SQLite records to highlight repeated building and category failures alongside overdue SLA percentages and median repair times.',
                  },
                  {
                    icon: BarChart3,
                    title: 'AI-Generated Operational Insights',
                    mode: 'Requires Server GEMINI_API_KEY',
                    desc: 'Synthesizes strictly aggregated, PII-free college metrics into backlog observations and preventive maintenance recommendations showing exact record counts.',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div key={item.title} className="p-5 flex items-start gap-4">
                      <Icon
                        className="w-5 h-5 text-[#087B50] dark:text-emerald-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                            {item.title}
                          </h3>
                          <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6]">
                            {item.mode}
                          </span>
                        </div>
                        <p className="mt-1 text-xs sm:text-sm text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                          {item.desc}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Benefits & About */}
        <section id="about" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 lg:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-5 space-y-4">
              <p className="text-xs font-semibold text-[#087B50] dark:text-emerald-400">
                About CampusPulse
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
                Practical Impact Across Every Campus Department
              </h2>
              <p className="text-sm text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                CampusPulse was architected to replace scattered maintenance emails and spreadsheets with a single, tenant-isolated operations system. Each college controls its own buildings, departments, staff accounts, and SLA escalation thresholds while keeping student reports confidential.
              </p>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                {
                  title: 'Faster issue resolution',
                  desc: 'Automated triage and direct technician dispatch reduce handoff delays from intake to repair.',
                },
                {
                  title: 'Better accountability',
                  desc: 'Immutable audit histories record every assignment, status update, triage override, and verification.',
                },
                {
                  title: 'Transparent communication',
                  desc: 'Reporters receive persistent in-app notifications at assignment, completion, and follow-up.',
                },
                {
                  title: 'Improved campus infrastructure',
                  desc: 'Building-level hotspots and recurring patterns expose failing systems before major outages occur.',
                },
                {
                  title: 'Reduced administrative workload',
                  desc: 'Duplicate suggestions, department routing, and one-click CSV reporting streamline daily operations.',
                },
                {
                  title: 'Better operational decisions',
                  desc: 'Median resolution times, overdue rates, and grounded AI summaries support preventive budgeting.',
                },
              ].map((b) => (
                <div
                  key={b.title}
                  className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-5"
                >
                  <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                    {b.title}
                  </h3>
                  <p className="mt-1.5 text-xs sm:text-sm text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                    {b.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA / Contact Section */}
        <section id="contact" className="max-w-7xl mx-auto px-4 sm:px-6 pb-20">
          <div className="rounded-2xl bg-[#064E3B] dark:bg-[#132920] border border-[#087B50]/40 px-6 sm:px-12 py-12 sm:py-16 text-white flex flex-col lg:flex-row items-start lg:items-center justify-between gap-8">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-semibold text-emerald-300">
                Multi-College Ready
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Let's Build a Smarter Campus Together.
              </h2>
              <p className="text-sm sm:text-base text-emerald-100/90 leading-relaxed">
                Launch the isolated Demo Sandbox to test all five user roles right away, or sign in to onboard your own institution.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onOpenAuth('register')}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-white text-[#064E3B] hover:bg-[#E8F5EE] text-sm font-semibold transition-colors"
              >
                <span>Get Started</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setContactOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border border-emerald-300/40 text-white hover:bg-white/10 text-sm font-medium transition-colors"
              >
                <MessageSquare className="w-4 h-4" aria-hidden="true" />
                <span>Contact Us</span>
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="bg-white dark:bg-[#141D19] border-t border-[#DDE5E0] dark:border-[#24322B]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-1.5">
            <CampusPulseLogo variant="horizontal" size="sm" />
            <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
              Smart Campus. Connected Community.
            </p>
          </div>

          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-[#4B5B53] dark:text-[#A8B9B0]">
            <button type="button" onClick={() => scrollToSection('about')} className="hover:text-[#087B50] dark:hover:text-emerald-400">
              About
            </button>
            <button type="button" onClick={() => scrollToSection('features')} className="hover:text-[#087B50] dark:hover:text-emerald-400">
              Features
            </button>
            <button type="button" onClick={() => scrollToSection('solutions')} className="hover:text-[#087B50] dark:hover:text-emerald-400">
              Solutions
            </button>
            <button type="button" onClick={() => setContactOpen(true)} className="hover:text-[#087B50] dark:hover:text-emerald-400">
              Contact
            </button>
            <button type="button" onClick={() => setLegalModal('privacy')} className="hover:text-[#087B50] dark:hover:text-emerald-400">
              Privacy Policy
            </button>
            <button type="button" onClick={() => setLegalModal('terms')} className="hover:text-[#087B50] dark:hover:text-emerald-400">
              Terms of Service
            </button>
          </nav>

          <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
            © {new Date().getFullYear()} CampusPulse. All rights reserved.
          </p>
        </div>
      </footer>

      {/* Contact Inquiry Modal */}
      {contactOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="contact-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setContactOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
        >
          <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-2xl max-w-md w-full p-6 shadow-xl cp-enter">
            <div className="flex items-center justify-between pb-3 border-b border-[#DDE5E0] dark:border-[#26352E]">
              <h3 id="contact-modal-title" className="text-base font-bold text-[#17231D] dark:text-[#F0F5F2]">
                Contact CampusPulse Onboarding
              </h3>
              <button
                type="button"
                onClick={() => setContactOpen(false)}
                aria-label="Close contact dialog"
                className="p-1 text-[#718078] hover:text-[#17231D] dark:hover:text-[#F0F5F2]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleContactSubmit} className="mt-4 space-y-3.5">
              {cError && (
                <div role="alert" className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
                  {cError}
                </div>
              )}
              <div>
                <label htmlFor="contact-name" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                  Your Name
                </label>
                <input
                  id="contact-name"
                  type="text"
                  required
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2]"
                />
              </div>
              <div>
                <label htmlFor="contact-inst" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                  College / University Name
                </label>
                <input
                  id="contact-inst"
                  type="text"
                  value={cInstitution}
                  onChange={(e) => setCInstitution(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2]"
                />
              </div>
              <div>
                <label htmlFor="contact-email" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                  Institutional Email
                </label>
                <input
                  id="contact-email"
                  type="email"
                  required
                  value={cEmail}
                  onChange={(e) => setCEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2]"
                />
              </div>
              <div>
                <label htmlFor="contact-msg" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                  How can we help?
                </label>
                <textarea
                  id="contact-msg"
                  rows={3}
                  required
                  value={cMessage}
                  onChange={(e) => setCMessage(e.target.value)}
                  placeholder="Share campus size, departments, or onboarding questions..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={cSubmitting}
                  onClick={() => setContactOpen(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] text-[#4B5B53] dark:text-[#B4C4BC] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={cSubmitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white"
                >
                  {cSubmitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{cSubmitting ? 'Sending...' : 'Send Inquiry'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Privacy Policy / Terms Modal */}
      {legalModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="legal-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLegalModal(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
        >
          <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-2xl max-w-lg w-full p-6 shadow-xl cp-enter space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#DDE5E0] dark:border-[#26352E]">
              <h3 id="legal-modal-title" className="text-base font-bold text-[#17231D] dark:text-[#F0F5F2]">
                {legalModal === 'privacy' ? 'CampusPulse Privacy Policy' : 'CampusPulse Terms of Service'}
              </h3>
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                aria-label="Close legal dialog"
                className="p-1 text-[#718078] hover:text-[#17231D] dark:hover:text-[#F0F5F2]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {legalModal === 'privacy' ? (
              <div className="text-sm text-[#4B5B53] dark:text-[#A8B9B0] space-y-3 leading-relaxed">
                <p>
                  CampusPulse enforces institution-level data separation. Issue reports, attachments, and operational timelines belong strictly to the reporting user's college and authorized staff.
                </p>
                <p>
                  Personal email addresses and phone numbers detected in complaint descriptions are automatically redacted before optional server-side Gemini AI triage requests. Platform Super Administrators view only aggregated counts and governance logs—not private student descriptions or uploaded photos.
                </p>
                <p>
                  Theme preferences are stored locally in your browser; authenticated sessions are secured using server-issued HttpOnly session cookies and are never written to browser localStorage.
                </p>
              </div>
            ) : (
              <div className="text-sm text-[#4B5B53] dark:text-[#A8B9B0] space-y-3 leading-relaxed">
                <p>
                  CampusPulse is designed to coordinate campus facility maintenance, IT support, and operational workflows. It is not a substitute for public emergency services.
                </p>
                <p>
                  If an incident poses an immediate threat to life, fire safety, or personal security, users must contact campus security or local emergency responders directly in addition to filing a safety-flagged report.
                </p>
                <p>
                  All status transitions, triage overrides, and administrative actions are logged in an immutable institutional audit trail.
                </p>
              </div>
            )}
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setLegalModal(null)}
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
