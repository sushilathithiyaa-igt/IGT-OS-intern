# IGT OS (intern copy)

The internal operating system of an agency: clients, tasks, projects, delivery, social content, approvals, HR, sales and finance.
This is a separate practice copy. **Every person, client and figure in it is made up.** It is not connected to the live system.

- `frontend/`: Next.js, React, TypeScript, Tailwind
- `backend/`: Express, TypeScript, PostgreSQL (`backend/database/migrations/` is the schema)

## Start it on your computer
You need Node.js 22 or newer, and PostgreSQL 16 running.

```bash
git clone https://github.com/sushilathithiyaa-igt/IGT-OS-intern.git
cd IGT-OS-intern
npm ci
createdb igt_os_demo_local
cp backend/.env.example backend/.env
```

In `backend/.env` set these lines. If your PostgreSQL asks for a user and password, put them into the address.

```
DATABASE_URL=postgres://localhost:5432/igt_os_demo_local
JWT_SECRET=<any random text with 32 or more characters>
ENABLE_DEMO_LOGIN=yes-local-demo
```

Then load the made-up data and start both parts:

```bash
echo "NEXT_PUBLIC_API_URL=http://localhost:4000" > frontend/.env.local
npm run db:demo-app -w backend
npm run dev
```

Open http://localhost:3000/login and choose **Explore with demo accounts**. No password is needed.

## What to look at
- [Manual test guide](docs/igt-os/MANUAL_TEST_GUIDE.md): what to try as CEO, Operations, Video editor and others
- [Who may see what](docs/igt-os/ROLE_MATRIX.md)
- [Design rules](docs/igt-os/design/DESIGN_SYSTEM.md)

## Rules
- Work on your own branch and open a pull request.
- Never commit passwords, keys, `.env` files, or real names of clients, staff or patients. This repository is public.
- Rights are checked on the server (`backend/src/lib/access.ts`). Hiding a button is not protection.
