# Smart Production Planning Tool — PROGRESS.md

## Status: Phase 1 Complete (Core Planning + Seed Data)

### Folder Structure
- `server/` — Node.js + Express + TypeScript + Mongoose + Zod + JWT + ExcelJS + PDFKit + Vitest
  - `server/src/engine/` — Pure, deterministic calculation & scheduling engine (Section 23) with unit tests
  - `server/src/models/` — Mongoose collections (14 collections)
  - `server/src/routes/` — REST API routes (`auth`, `masters`, `orders`, `plans`, `actuals`, `reports`)
  - `server/src/middleware/` — JWT auth & role-based access control (`Admin`, `PPC Manager`, `Planner`, `Supervisor`)
  - `server/src/seed/seed.ts` — Full realistic garment-manufacturing seed data
- `client/` — React + Vite + TypeScript + React Router + TanStack Query + Ant Design + Recharts
  - `client/src/pages/` — 13 clean, factory-friendly screens
  - `client/src/components/` — Shared `AppLayout` & `StatusBadge`
  - `client/src/context/AuthContext.tsx` — Auth & factory selector context

### Database Collections
1. `users` — Role-based login (`Admin`, `PPC Manager`, `Planner`, `Supervisor`)
2. `auditlogs` — Full audit trail for logins, orders, master changes, plan versions, approvals & locks
3. `factories` — Factory Master (2 seeded units)
4. `factorycalendars` — Working days, weekly offs, holidays, shift & break minutes
5. `sewinglines` — Line capacity, manpower, efficiency, machine config, attachments & learning curves
6. `machines` — Machine IDs, types, stitch specs, assigned lines, maintenance dates
7. `manpower` — Operators, cutters & helpers (`isHelper` flag)
8. `operationbreakdowns` — Version-controlled style SMV & configurable process routes
9. `threadconsumptions` — Style/operation thread specs, colours, m/garment & wastage %
10. `cuttingresources` — Tables, dimensions, max plies, capacity pcs/day
11. `materials` — Fabrics, threads, trims, usable/allocated/blocked/incoming stock
12. `processes` — Configurable process definitions (CUT, PRT, EMB, SEW, WSH, FIN, PCK, INSP)
13. `orders` — Buyer POs, colour/size matrix, shipment splits, review warnings, approval status
14. `planversions` — Versioned immutable snapshots (`smv`, `efficiency`, `netMinutes`, 4M readiness, cutting, sewing, T&A, forecast)
15. `actualproductions` — Daily cutting & sewing actuals with variance & achievement %

### What Is Completed (Phase 1)
- [x] Project setup, MongoDB connection (auto-detects replica set transactions), JWT auth, RBAC, audit logs
- [x] All 10 Master Data modules with search, deactivate, Excel import & Excel export
- [x] Order Management: manual creation, Excel PO template download, Excel PO upload & review screen, approval
- [x] Pure Calculation & Scheduling Engine (`server/src/engine/`) with 14 passing Vitest unit tests including:
  - `30 operators x 480 min x 60% / SMV 12 = 720 pcs/day`
  - `3000 pcs / 720 = 5 days`
  - `18 m x 2000 pcs x 1.05 = 37,800 m`
  - Missing inputs return `status: 'not_calculated'` (never silently treated as zero)
- [x] 4M Production Readiness Check (`Ready`, `Partially Ready`, `Not Ready`, `Pending Approval`)
- [x] Cutting Planning (marker efficiency, garments/lay, lays required, fabric requirement, colour breakdown)
- [x] Sewing Planning & Capacity (line allocation, learning curve ramp-up, thread requirement checker)
- [x] T&A Calendar milestones
- [x] Visual Planning — Interactive Gantt with drag-and-drop rescheduling (creates new Draft version)
- [x] Capacity Heatmap across sewing lines and dates with colour legend
- [x] Plan Control & Version History (save, revise, approve, lock, audit log)
- [x] Actual Production entry & Excel upload with planned-vs-actual variance
- [x] Dashboard (KPIs, Recharts bar chart, delayed milestones, line utilisation) & Reports (Excel + PDF export)

### Pending (Phase 2 & 3 — Intentionally Deferred per Spec)
- [ ] Phase 2: AI Smart Line Planning, natural-language schedule changes, AI chatbot, what-if simulation, automated bottleneck alerts
- [ ] Phase 3: Historical efficiency optimisation, capacity forecasting, multi-factory comparison & recommendation
- [ ] PDF PO extraction (Excel PO upload is implemented for Phase 1)

### Assumptions Made (All Configurable in Engine / Masters)
- Helpers (`isHelper: true`) are NOT counted in sewing capacity.
- Sewing can start `1` working day after cutting starts when no VAP sits between cutting and sewing.
- Utilisation `> 85%` is **High**; `> 100%` is **Overloaded**.
- Delivery is **At risk** if buffer `< 2` working days; **Not feasible** if buffer `< 0` or any critical 4M check fails.
- Default learning curve day-wise efficiency multipliers: Day 1 = 60%, Day 2 = 75%, Day 3 = 90%, Day 4+ = 100%.
- Local MongoDB runs standalone on `127.0.0.1:27017` — `withTransaction()` uses real transactions automatically when connected to a replica set, and falls back gracefully on standalone dev instances.

### Demo Accounts (Seed Data)
Password for all accounts: `password123`
- **Admin:** `admin@plantool.local`
- **PPC Manager:** `manager@plantool.local`
- **Planner:** `planner@plantool.local`
- **Supervisor:** `supervisor@plantool.local`
