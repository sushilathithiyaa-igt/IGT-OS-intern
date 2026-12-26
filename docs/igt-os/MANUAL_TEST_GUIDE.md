# Manual test guide

Open http://localhost:3000/login and choose **Explore with demo accounts**. No password. All people, clients and figures are fictional, so change anything you like.
To stay signed in as several people at once, use one normal window, one private window and one other browser.

| Test as | Demo account | Opens |
|---|---|---|
| CEO | Aarav Mehta, Founder & CEO | Command Centre, everything, company money |
| Operations | Meera Iyer, Chief Operating Officer | Command Centre, all work and people, **no** company money |
| Video editor | Isha Verma, Motion Editor | My Day, own work only |
| Sales Lead | Rhea Bansal, Sales Lead | My Day and Sales, **no** amounts |
| Head of video (optional) | Tarun Singh, Lead Video Editor (under "Test fixtures") | My Day and the video team's work |

## A. One task through all three logins (10 minutes)

| # | Login | Do this | It should |
|---|---|---|---|
| 1 | Operations | **New Task**: title, client Lumina Eye Clinic, category Video Editing, a deadline, assignee Isha Verma, **Create Task** | Refuse without a deadline; then show the task under Tasks |
| 2 | Video editor | Look at the bell, then open the task | Tell Isha about it. There is **no "Done"** button: nobody accepts their own work |
| 3 | Video editor | **In Progress**, then **In Review**, with a note | Move the task to In Review |
| 4 | Operations | Open it, **Rework**, write what to correct | Refuse without a reason |
| 5 | Video editor | Open it | Show the correction at the top; My Day lists it under Corrections |
| 6 | Video editor | **In Progress**, then **In Review** again | Go back to review |
| 7 | CEO | Open it, **Done** | Finish it for everybody |
| 8 | Any | Reload; open the **History** tab | Show every step with name and time |

## B. CEO
1. Command Centre: open two lines under "Needs attention". Each leads to the real record.
2. Approvals: approve one leave request; send another back with a reason.
3. Finance and Admin open. Marketing > Ad funds > Recharges: approve the waiting recharge. It becomes "approved", not "paid".
4. Daily reports: the team's day, with "not recorded" where nothing was written down.

## C. Operations
1. The menu has no Finance and no Admin. Type `/finance` in the address bar: you are sent away.
2. Clients > any client: owner, projects and work, but no retainer.
3. Workload, Attendance and Leave show the whole team.
4. Marketing > Ad funds: accounts sorted by urgency. Add a balance and see how the estimate changes.

## D. Video editor
1. My Day: "Do this first", corrections, today's work, clock in or out, break.
2. My profile: own details only. Team shows colleagues without pay, phone or private contacts.
3. Creative work: only the posts Isha works on.
4. Leave: request a day; it appears in the approver's Approvals.
5. Daily report: **Check and confirm**, with a note.
6. Type `/dashboard`, `/finance`, `/admin` and `/ad-budget` in the address bar: all send you away.

## E. Sales
1. As **Sales Lead**, open Sales. Add a prospect; it refuses without a next step and a day. Try the name "Lumina Eye Clinic": it says that this is already a client.
2. Open it, **Write down a contact**, then **New proposal** and **I sent it**. No amounts are shown anywhere. Record it as **Won**.
3. As **CEO**, the Command Centre says that a won client is not set up. Open it, **Set up the client**: it wants a client owner before it creates the project.
4. As **CEO**, Sales > Figures: worth, target and conversion. **Rules** and **Target** are only here.
5. As **Operations** or **Video editor**, `/sales` sends you away.

## F. Finance
1. As **Finance Manager**, open Finance. "Still owed" counts only checked invoices; the rest is under "Not counted".
2. Billing > **Prepare an invoice**: it can be sent only after four checks, and you cannot approve it yourself.
3. As **CEO**, Approvals: approve it. As **Finance** again: tick the last two checks, **It is in Zoho now**, and write any number.
4. Payments > NOVA DENTAL STUDIO: **Match** the suggestion. The invoice is still owed, because only Zoho makes it paid.
5. As **Operations**: Expenses > Supplier bills > **Add a bill**. The CEO approves it, Finance writes the payment down.
6. As **Operations** or **Video editor**, `/finance` sends you away.

## G. Meetings and Cortex
1. As **Operations**, open Meetings > "Lumina: eye camp planning". Five suggestions; above them stands what was left out for safety.
2. **Check and confirm** the landing page: person and day are filled in. Choose the kind of work and create it. As **Development lead** it is on My Day.
3. The printer: nobody was named, so you must choose. Try **Already there**, **Wrong** and **Not needed** on others, then **Check again**.
4. The decision becomes a draft under Commitments > Decisions; it still needs the CEO.
5. **Bring in notes**: paste a few lines, for example "Isha, reel-ah naalaikku mudichidunga". Bring the same text in again: no second meeting.
6. As **Video editor**, Meetings does not show them.
7. As **CEO**, Cortex: "What is late?", then "Create a task for Isha to cut the reel by Friday". Nothing is saved before you press Create task.

## H. Connections
1. As **Operations**, open Administration > Connections. Each service shows its true state; nothing says Connected.
2. Open Google Ads > **Read now**. The figures are made up; two problems are listed. Read again: nothing new.
3. Ad funds > "IronForge search ads": the new days say "Demo reading, made up".
4. Fathom > **Read now**: two meetings arrive in Meetings, one about a patient is refused.
5. **Link an account**, then end the link. As **Video editor** the page does not open.

## I. Look and feel
Logo and fonts on every page, the light and dark switch (top right), and a phone-size window.

## Not built or not connected yet
Zoho itself (the pages work with demo data or by hand), live Google Ads, Meta Ads, Fathom, Discord and PulseOS (built, switched off until you authorize them), an outside AI (switched off), Google Drive and WhatsApp. These say "Not connected" or are not in the menu.

## Reporting a problem
Send the login, the page, what you clicked, what you expected and a screenshot.
