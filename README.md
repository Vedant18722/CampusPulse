# CampusPulse AI

**Making Every Campus Smarter, Faster and More Responsive.**

## 1. Project Title
**CampusPulse AI** — Multi-College Intelligent Campus Operations Platform

## 2. Chosen Vertical
**Campus** (Higher Education Operations, Facility Maintenance, Safety Triage & Student Support)

## 3. Problem Statement
Universities and multi-campus college groups rely on fragmented emails, spreadsheets, and verbal reports to track broken classroom AV, laboratory failures, plumbing leaks, HVAC outages, and electrical safety hazards. Reports get lost between departments, safety hazards are not triaged quickly enough, students and faculty receive no status transparency, recurring building failures go undetected, and multi-college deployments risk cross-institution data leakage.

## 4. Proposed Solution
CampusPulse AI is a full-stack, multi-tenant campus operations platform that connects students, faculty, maintenance technicians, college administrators, and platform super administrators in one auditable complaint-to-resolution workflow. Every reported issue is scored immediately by a deterministic, college-configurable priority engine (which AI can never silently downgrade for safety hazards), checked for potential duplicates within the same college, optionally analyzed via server-side multimodal Gemini AI (text + attached photo), dispatched to maintenance staff, and closed only after reporter verification (or documented admin override).

## 5. Main Features
- **End-to-End Auditable Issue Lifecycle**: `REPORTED → UNDER_REVIEW → ASSIGNED → IN_PROGRESS → RESOLVED → CONFIRMED_CLOSED`, plus `REOPENED`, `REJECTED` (mandatory reason), `CANCELLED` (authorized + reason), and documented admin closure override when a reporter is unavailable.
- **Deterministic Priority & SLA Engine**: Transparent scoring based on safety hazard keywords/flags, reported severity, affected population, teaching impact, recurrence count, age, and overdue SLA status—configured independently per college.
- **Multimodal Gemini Smart Analyzer**: Protected server-side `@google/genai` (`gemini-4-hydrogen`) triage returning strict Zod-validated JSON (suggested category, department, severity, action, explanation, confidence, safety concern) with graceful zero-downtime fallback.
- **Non-Destructive Duplicate Detection**: Identifies similar open tickets within the same college, building, category, and 14-day window and allows authorized linking while preserving all original reports and histories.
- **Recurring Analytics & Building-Level Hotspot View**: Real SQLite aggregations calculating overdue rates, average & median resolution times, department workloads, pending age buckets, monthly trends, recurring building/category clusters, and a clearly labelled building-level hotspot grid (without synthetic GPS coordinates).
- **Grounded AI Administrative Insights**: Summarizes strictly aggregated, PII-free college metrics with explicit data period and record count disclosure.
- **Persistent In-App Notifications & CSV Exports**: Real-time database-backed notifications on key workflow events and formula-injection-safe CSV exports.
- **Isolated Demo Sandbox**: Clearly marked `DEMO DATA` environment with **Demo College Alpha** and **Demo College Beta** across all five roles, strictly isolated from production institutions.

## 6. User Roles
1. **Student**: Submit campus issues with optional photos, inspect AI suggestions, track status timelines, receive notifications, confirm resolutions, reopen with mandatory reasons, and submit post-resolution feedback.
2. **Faculty**: Report classroom, lab, and academic infrastructure disruptions, flag teaching-impacting issues, attach clarification notes/photos, and verify fixes.
3. **Maintenance Staff**: View assigned and authorized department tasks, filter by priority/status/department/building, start work, add technician notes, request reporter info, upload resolution photo evidence, and mark tasks resolved.
4. **College Administrator**: Monitor college KPIs, triage and override category/department/priority with audit reasons, assign/reassign technicians within their college, link duplicates, manage buildings/departments/users, configure college priority & SLA thresholds, escalate overdue issues, generate AI insights, and export CSV reports.
5. **Platform Super Administrator**: Register, activate, and suspend colleges, provision and manage college administrators, inspect platform-wide aggregate statistics and service health, and review administrative audit logs (without unrestricted access to private student complaint descriptions or attachments).

## 7. Multi-College Architecture
- Every institution-scoped table (`departments`, `buildings`, `users`, `issues`, `assignments`, `issue_history`, `notifications`, `ai_analysis`, `duplicate_links`) carries a foreign-key-enforced, indexed `college_id`.
- Backend authentication resolves `userId`, `role`, `collegeId`, and `isDemoAccount` exclusively from server-side session tokens—never trusting client-supplied tenant or role headers/fields.
- Cross-college reads, status mutations, duplicate links, cross-college technician assignments, and cross-college image downloads are denied with HTTP `403 Forbidden`.
- Demo accounts (`is_demo_account = 1`) are strictly isolated to demo colleges (`is_demo = 1`) and cannot view or alter production institutions.

## 8. Technology Stack
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Vite
- **Backend**: Node.js (v22+), Express, Multer (memory-buffered upload validation), Zod
- **Database**: Persistent SQLite (`better-sqlite3`, WAL mode, `PRAGMA foreign_keys = ON`)
- **AI**: Google Gemini API (`@google/genai` SDK, `gemini-4-hydrogen`, server-side only)
- **Testing**: Vitest & Supertest

## 9. Application Workflow
1. User authenticates via institutional sign-in/registration, first-run Super Admin setup, or enters the isolated Demo Sandbox.
2. Student or Faculty submits a campus issue (optionally with a JPEG/PNG/WebP photo <= 5 MB).
3. Server validates inputs and image magic bytes, scores deterministic priority + SLA due date, detects open duplicates in the same college, runs server-side Gemini multimodal analysis (or records honest fallback status), saves the issue + audit entry, and emits notifications.
4. College Admin reviews AI suggestions, adjusts triage if needed (with audit reason), and assigns an in-college Maintenance technician.
5. Maintenance technician opens the assigned task, transitions to `IN_PROGRESS`, logs work notes, uploads resolution photo evidence, and marks `RESOLVED` with resolution notes.
6. Reporter reviews evidence and either confirms closure (`CONFIRMED_CLOSED` + rating/feedback) or reopens (`REOPENED` with mandatory reason).
7. College Admin analytics, building hotspots, CSV reports, and grounded AI insights update immediately from the persisted database records.

## 10. AI and Deterministic Rules Explanation
- **Deterministic Priority Engine** (`server/rules/priorityEngine.ts`): Runs independently of Gemini using college-configurable thresholds and SLA targets. Evaluates explicit safety flags, safety-hazard keywords (fire, smoke, sparking, gas leak, exposed wires, structural collapse, elevator entrapment), reported severity, affected people count, teaching impact, 30-day building/category recurrence, age, and overdue SLA status.
- **Safety Guarantee**: Rule-detected critical safety hazards are flagged for immediate human review and cannot be silently downgraded by an AI severity suggestion.
- **Gemini Smart Analyzer & Insights** (`server/services/geminiService.ts`): Runs strictly on the server with PII redaction (emails/phone numbers stripped), `responseMimeType: "application/json"`, strict `responseSchema`, Zod runtime validation, and 12–15s request timeouts. If `GEMINI_API_KEY` is absent, rate-limited, times out, or returns malformed JSON, the issue workflow continues uninterrupted and truthfully records `UNAVAILABLE` or `FAILED` (never fabricating AI results or claiming `imageAnalyzed: true` without processing an image).

## 11. Security and Data Isolation Approach
- **Authentication**: Salted `scrypt` password hashing with constant-time verification; opaque cryptographically random Bearer session tokens stored hashed (SHA-256) in SQLite and kept strictly in browser memory (never `localStorage`).
- **No Hardcoded Production Credentials**: Production Platform Super Admin is initialized once via a first-run bootstrap route (optionally guarded by `SUPER_ADMIN_BOOTSTRAP_SECRET`) that locks immediately once claimed.
- **Server-Side RBAC & Tenant Isolation**: Every API route enforces role checks and same-college ownership on the server.
- **Protected File Storage**: Uploads validate MIME type, 5 MB cap, and actual binary magic bytes before writing UUID-named files confined to `UPLOADS_DIR` via `path.resolve` boundary checks. Images are served only via authenticated `GET /api/uploads/:filename` after verifying caller issue visibility.
- **Abuse & Injection Mitigations**: Parameterized SQLite queries throughout, per-IP sliding-window rate limiting on auth and AI endpoints, safe React text rendering (no raw HTML injection), idempotency keys preventing duplicate history records, and spreadsheet formula escaping on CSV exports.

## 12. Setup and Installation Instructions
```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables (copy .env.example to .env)
cp .env.example .env

# 3. Start development server (Express + Vite on port 3000)
npm run dev

# 4. Run automated test suite
npm test

# 5. Typecheck and build for production
npm run lint
npm run build

# 6. Start production server
NODE_ENV=production npm start
```

## 13. Environment Variables Required
Defined in `.env.example` (do not commit real secrets):
- `GEMINI_API_KEY` — Server-side Google Gemini API key for multimodal issue triage and operational insights.
- `APP_URL` — Public base URL where the application is deployed.
- `PORT` — Server listening port (defaults to `3000`).
- `DATABASE_PATH` — Optional SQLite database file path (defaults to `./data/campuspulse.db`).
- `UPLOADS_DIR` — Optional directory path for protected uploaded evidence images (defaults to `./data/uploads`).
- `SUPER_ADMIN_BOOTSTRAP_SECRET` — Optional secret required during first-run production Super Admin initialization.

## 14. Testing Instructions and Actual Test Results
Run the complete unit, integration, and end-to-end test suite:
```bash
npm test
```
**Actual Executed Results (`vitest run`)**:
- `tests/unit.test.ts` — **12 / 12 passed** (priority scoring boundaries, safety escalation & anti-downgrade guard, custom college thresholds, lifecycle state machine & mandatory reasons, admin unavailable override, RBAC & super-admin privacy, duplicate detection & cross-college exclusion, analytics calculations, magic-byte & path-traversal validation, CSV injection escaping, PII redaction, AI JSON schema validation, missing-key & timeout fallbacks).
- `tests/integration-e2e.test.ts` — **4 / 4 passed** (complete 10-step E2E broken-projector workflow with PNG upload, AI triage, admin assignment, idempotent status updates, technician resolution evidence, student confirmation, feedback, notifications, and analytics delta; cross-college read/image/assignment `403` denials; student admin-route denial; unassigned technician denial; Gemini timeout graceful fallback; invalid form `400` rejection; issue reopening with mandatory reason & technician notification; duplicate linking record preservation; real Super Admin bootstrap, college onboarding, student registration/login, and demo-vs-real tenant isolation).
- **Total**: **16 / 16 tests passed**, **0 failed**.

*Not executed*: Headless browser Playwright tests were not run because Playwright browser binaries are not installed in this container; end-to-end HTTP + SQLite + file-storage workflows were exercised directly via Supertest against the production Express application.

## 15. Deployment URL
- AI Studio Shared App Preview: configured via `APP_URL` upon publishing in AI Studio (uses `npm run build` and `NODE_ENV=production npm start` with SPA nested-route fallback).

## 16. Known Limitations and Assumptions
- **Browser Push Notifications**: Reliable persistent in-app notifications are implemented; Web Push / browser push notifications require VAPID key provisioning and service worker registration and are documented as future work rather than simulated.
- **Storage Durability on Ephemeral Containers**: Default SQLite (`./data/campuspulse.db`) and uploaded image files (`./data/uploads`) persist on the local server disk; for multi-replica Cloud Run deployments, attach a persistent volume (Cloud Run volume mounts / Filestore) or migrate the data layer to a managed database and object storage bucket.
- **In-Memory Session Tokens**: Frontend stores the Bearer token strictly in memory for XSS resilience, meaning a hard browser tab reload prompts the user to sign in or re-select a demo persona while all database records persist across sessions.
- **Emergency Response Disclaimer**: Safety escalations flag issues for immediate human review inside campus operations but do not automatically dispatch public emergency services (911 / campus police).
