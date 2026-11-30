# Helpdesk Ticket System — نظام تكتات الهيلب ديسك

An Arabic (RTL) IT ticketing platform built for the IT department of a government organization (~500 staff, 18 helpdesk agents).
Employees report computer, printer, scanner, network and account problems; the helpdesk receives them, solves them or routes them to the SOC and NOC teams, and management gets per-employee, per-team and per-department statistics.

**▶ Live demo:** https://ruqayaahmed7.github.io/helpdesk-ticket-system/
Pick a role on the login page (Employee · Helpdesk · SOC · NOC · Admin) and try the full flow. All names and data in the demo are fictional and stay in your browser.

![Admin dashboard](screenshots/02-dashboard.png)

## What it does

| | |
|---|---|
| **Automatic intake** | Every new ticket lands in the helpdesk queue. The employee only says *what* is wrong; their department, division, floor and room come from their profile. |
| **Teams and transfer** | Helpdesk, SOC and NOC each have their own queue and folder. A ticket can be transferred between teams with a note, and the full history stays on the ticket. |
| **Reopen goes back to the same person** | If the employee says the problem is still there, the ticket returns to the agent who resolved it. If that agent doesn't pick it up in time (leave, absence), it is released back to the team queue and the admin is notified. |
| **Lifecycle rules** | Resolved tickets auto-close after N days without a reply. Admins are alerted when a new ticket waits too long. A duplicate-ticket warning appears when the employee already has an open ticket for the same problem. |
| **Statistics** | Problems by type and category, by team, by department and by floor; per-agent response time, resolution time, reopen rate and rating; full history for any employee by username; CSV export that opens correctly in Excel (Arabic). |
| **Bulk onboarding from Excel** | Reads employee name, job title, department, division and floor (Arabic headers). Generates English usernames from Arabic names (first.third — `علي حسن محمد` → `ali.mohammed`, with a dictionary of common Iraqi names and compound names such as عبد الله), creates departments automatically, and updates instead of duplicating on re-import. |
| **Security** | scrypt password hashing, forced password change on first login, initial-password expiry, lockout after failed attempts, admin login restricted to an IP allow-list, CSRF header check, CSP and security headers, staff accounts hidden from non-admins. |

## Screenshots

| Login (demo roles) | Helpdesk queue |
|---|---|
| ![](screenshots/01-login.png) | ![](screenshots/03-helpdesk-queue.png) |
| **Ticket transferred to NOC, with full timeline** | **Employee history by username** |
| ![](screenshots/04-ticket-transferred.png) | ![](screenshots/05-employee-history.png) |

## Tech

- **Backend:** Node.js 22+ with the built-in SQLite (`node:sqlite`), Express (the only runtime dependency), no native modules, so it runs on an offline Windows server by copying the folder.
- **Frontend:** vanilla JavaScript, no build step, Arabic RTL, SVG donut charts with a colour-blind-validated palette and a labelled legend (values + percentages) on every chart.
- **Load test** (measured on 2 vCPU, 718 users, ~10,800 tickets): 700 employees with the page open generate ~50 requests/s; at that load p95 latency was 7 ms, and the server sustained ~1,900 requests/s before saturating. The admin dashboard over 12k tickets loads in ~80 ms; memory ~150 MB.

### How the live demo works without a server
GitHub Pages only serves static files, so the demo runs **the same server code** (`src/`) inside the browser: SQLite is replaced by [sql.js](https://github.com/sql-js/sql.js) (SQLite compiled to WebAssembly), small shims stand in for `node:sqlite`, Express, `fs` and `crypto`, and the frontend's `/api/...` requests are routed to that in-browser server instead of the network. The whole thing is bundled with esbuild (`demo/build.js`). The business logic in the demo is therefore the real one, not a mock.

## Run the real system

```bash
npm install
npm start          # http://localhost:3000 — the first run prints the admin password
```
On Windows you can double-click `start.bat` (whole network) or `start-local.bat` (this computer only).
Full Arabic setup and operations guide — Excel import, teams, Windows service, HTTPS, backup: **[SETUP.md](SETUP.md)**.

```bash
npm run backup        # safe online database backup
npm run reset-admin   # emergency admin recovery
```

## Rebuild the demo

```bash
cd demo
npm install
npm run build      # writes ../docs
```

## Project layout

```
src/        server: API, ticket workflow, auth, SQLite, Excel reader, name transliteration
public/     frontend (Arabic RTL, no build)
tests/      end-to-end API tests
demo/       builds the browser-only demo from src/ + public/
docs/       the built demo served by GitHub Pages
```

---

## بالعربي

منصة تكتات للهيلب ديسك بواجهة عربية. الموظف يفتح تكت بخطوتين، والتكت ينزل تلقائياً عند الهيلب ديسك، ومنه يتحوّل لـ SOC أو NOC حسب نوع المشكلة. الأدمن يشوف إحصاء كامل: كم مرة صارت عند كل موظف مشكلة بالحاسبة أو الطابعة، وأداء كل موظف دعم، والتوزيع حسب القسم والطابق.

**جرّبي النسخة الحية:** https://ruqayaahmed7.github.io/helpdesk-ticket-system/ — اختاري دور من صفحة الدخول. كل البيانات وهمية وتنحفظ بالمتصفح فقط.

**Author:** Ruqaya A. Ali
