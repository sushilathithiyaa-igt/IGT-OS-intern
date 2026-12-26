# ROLE MATRIX (server-enforced; verified by backend tests unless noted)

## Access policy since M4 (2026-12-25) - overrides the table below where they differ
The rules live in `backend/src/lib/access.ts`; `frontend/src/lib/taskRights.ts` and `navigation.ts` only mirror them. Tests: `backend/tests/access-control.test.mjs`, `scripts/e2e/roles-journey.mjs`.

| Data | Who |
|---|---|
| Retainers, invoices, collections, revenue | CEO / administrators and the Finance department. **Approved by the owner.** Operations never receives the fields |
| Attendance and leave of others | Leadership, Operations, HR department. Department heads: attendance and absences of their department, without leave type, reason or paid/unpaid figures; they decide only if leadership approves that rule |
| Employee records, documents, HR notes, leave balances and ledger of others, HR reports, recruitment | Leadership and HR department. A document also opens for its owner once HR shares it |
| Company rules | HR and leadership propose, leadership approves |
| Timesheets of others | Leadership, Operations, HR department |
| Expense claims | Owner, Finance, leadership; nobody decides their own. HR does not see them |
| Audit entries about HR records, recruitment and expenses | Leadership; hidden from Operations |
| Client owners and backups | Leadership sets them. Leadership and Operations see all; other people see them on clients they work with |
| Leave cover | Leadership, Operations or the client's owner asks; only the person asked answers. Accepting opens that client until the leave ends |
| Access register | Leadership and Operations manage. A client's owner and backup: accounts and risks, no details. Everyone else: only their own access |
| Offboarding | HR and leadership start and stop it; leadership hands over clients and signs off; Operations settles work and accounts; HR settles its steps. HR sees counts of client work, Operations does not see HR's steps |
| Tasks | Leadership and Operations: all. Department head: their department's. Everyone else: assigned or created |
| Approving a task | Its creator, Operations, leadership, the assignee's department head. Not the assignee, unless they created it for themselves * |
| Department heads | Review, correct and reassign inside their department; no money, no other department * |
| Creating clients | Leadership and Operations * |
| Clients | Leadership, Operations, Finance: all. Employees: clients they work with |
| Ad spend and balances | Leadership, Operations, and performance marketers for their assigned clients |
| Colleagues' work email, employee number, manager | Leadership, Operations, HR. Others see name, title, department |
| Self-assignment and manual-time requests | Leadership |
| Social content plan | Leadership, Operations, or an administrator's page grant |

\* Least-privilege choice made while the question to the owner was open; easy to change in `lib/access.ts`.

## Earlier matrix

Roles: `super_admin` > `admin` > `ops` > `team` / `viewer`. `super_admin` satisfies any `admin` gate. "Leadership" below = admin + super_admin.

| Capability | super_admin | admin | ops | team |
|---|---|---|---|---|
| Grant/modify `super_admin` | yes | no | no | no |
| Create/update users, admin password reset, app secrets | yes | yes | no | no |
| Clients: commercial columns / invoices | yes | yes | yes | no |
| Client creation | yes | yes | yes | yes (policy open, P1-10) |
| Tasks: list | all | all | all | assigned or created |
| Tasks: update / timer / comments / assets | any | any | any | assigned or created only |
| Task delete | yes | yes | yes | no |
| Audit log read | yes | yes | yes | no |
| Meetings (notes, suggestions, confirming) | all | all | all | own only; what is confirmed needs the normal right to make it |
| Connections (states, reading, linking accounts) | all | all | all | no; everybody links the own Discord account under My profile |
| Command-center attention queue | yes | yes | yes | no |
| Blockers: list | all | all | all | own / own tasks |
| Blockers: raise | any | any | any | only on tasks they can access |
| Blockers: resolve | yes | yes | yes | owner / creator |
| Change requests: capture | yes | yes | yes | yes |
| Change requests: impact analysis, recommend, link to work | yes | yes | yes | no |
| Change requests: decide (non-material) | yes | yes | yes | no |
| Change requests: ACCEPT a material change | yes | yes | **no (403)** | no |
| Change requests: view | all | all | all | own captures + accepted ones linked to their tasks |
| Projects: create / edit / attach or remove tasks | yes | yes | yes | no |
| Projects: view | all | all | all | only projects they lead or have a task on (others get 404) |
| Projects: add note / recording link | yes | yes | yes | members only |
| Set a project on a task / AI meeting / change request | yes | yes | yes | only if project lead or already on the project (same client required for everyone) |
| Project page shows linked meetings | summary + decisions only (never transcript, role insights, source quotes) | same | same | same; link to the meeting page only for the meeting's owner and staff |
| Integration registry | yes | yes | yes | no |
| Monthly client report | yes | yes | yes | no |
| Finance endpoint (retainers; payroll/profit UNKNOWN) | yes | yes | no | no |
| Per-member time analytics | any | any | any | self only |
| Cortex context | staff: all open work + attention + roster; retainers only for leadership | | | own tasks only |
| AI routes | any active user via ticket, 30 req/min | | | |
| Content: monthly targets | set | set | set | no |
| Content plan and posts | all | all | all | page holders: assigned clients; makers, approvers and publishers: posts that name them (`SOCIAL_CONTENT_PLAN.md`) |
| Marketing balances | yes | yes | yes | no |
| Finance page, invoices, payments, billing (`FINANCE.md`) | all; may confirm payments only if the rule allows it | all | none (own supplier bills only) | Finance department: all; others none |
| Prospects (`SALES.md`) | all, with amounts | all, with amounts | none unless made owner | sales: own, head of sales all; amounts withheld |

Never exposed to Cortex / generic APIs: credentials, password hashes, salaries, emails, HR documents.
UNVERIFIED: `viewer`, page_access grants, leave approval, HR/finance (no model).
