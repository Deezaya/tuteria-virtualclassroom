# Whiteboard go-live checklist

For putting the new whiteboard (branch `whiteboard-rebuild`) into production. Tick each box in
order. Steps marked **needs PM approval** change production or cause downtime: get approval first.
Nothing here merges to `main`; that is a separate decision.

Setup details (R2 dashboard, CORS file, variable meanings) are in `docs/whiteboard-data-layout.md`,
"Setting up R2 storage".

## 1. Before anything else

- [ ] The safety tag exists on GitHub: `excalidraw-final` (commit `f5890dc`, the last version with
      the Excalidraw board).
- [ ] The branch has been tested end to end on a non-production setup: draw, tabs, PDF and image
      upload, Leading Mode, breakout rooms, a student without editing.
- [ ] **Local development stops using the production database.** Create a separate Supabase
      project for development and point your local `backend/.env` (`DATABASE_URL`, `DIRECT_URL`) at
      it. Until then, every local test writes to production.

## 2. Supabase: reset the database password — needs PM approval

Your local `.env` has held the production password, so change it.

- [ ] Supabase → Project Settings → Database → **Reset database password**. Save the new one in your
      password manager. (This briefly drops existing connections.)
- [ ] Copy the two connection strings with the new password: the **transaction pooler** (port 6543)
      for `DATABASE_URL`, and the **direct / session** connection (port 5432) for `DIRECT_URL`.
- [ ] Render → backend service → **Environment**: update `DATABASE_URL` and `DIRECT_URL`, then save
      (Render redeploys).
- [ ] Remove the production password from your local `backend/.env`; use the development project's
      instead.
- [ ] While you're there, consider rotating `JWT_SECRET` too if it was ever on a shared machine.
      Changing it logs everyone out.

## 3. Cloudflare R2: production bucket and token

- [ ] **R2 → Create bucket** for production, e.g. `tuteria-classroom-prod`. Keep it **private**: no
      public access, no r2.dev address. Use a different bucket from any test bucket.
- [ ] **R2 → Manage API tokens → Create API token**: permission **Object Read & Write**, limited to
      the production bucket only. Copy the Access Key ID and Secret Access Key (the secret is shown
      once).
- [ ] **Bucket → Settings → CORS policy**, with your real Vercel address(es), exactly as the browser
      shows them (https, no trailing slash):

      ```json
      [
        {
          "AllowedOrigins": ["https://YOUR-APP.vercel.app", "https://YOUR-CUSTOM-DOMAIN"],
          "AllowedMethods": ["GET", "PUT"],
          "AllowedHeaders": ["Content-Type"],
          "MaxAgeSeconds": 3600
        }
      ]
      ```

      Vercel preview deployments have their own addresses; uploads only work on the addresses listed
      here, so test uploads on the production address. Remove `http://localhost:5173` from the
      production bucket.

## 4. Render (backend) environment

Render → backend service → **Environment**. Saving redeploys the backend.

- [ ] `R2_ACCOUNT_ID`: your Cloudflare account ID.
- [ ] `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`: from the production token above.
- [ ] `R2_BUCKET_NAME`: the production bucket's name.
- [ ] `R2_ENDPOINT_URL`: **only** if the bucket is in the EU jurisdiction
      (`https://<accountId>.eu.r2.cloudflarestorage.com`); otherwise leave it unset.
- [ ] `FRONTEND_ORIGIN` and `FRONTEND_URL`: the production Vercel address (the backend only accepts
      requests from `FRONTEND_ORIGIN`).
- [ ] The others are already set and unchanged: `JWT_SECRET`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`,
      `LIVEKIT_API_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GEMINI_API_KEY`, `NODE_ENV=production`.
- [ ] After the deploy, check the backend log has no storage errors, and that adding an image in a
      class doesn't say "File storage isn't set up yet."

## 5. Vercel (frontend) environment

Vercel → project → Settings → **Environment Variables** (Production). Vite reads these at build
time, so **redeploy** after changing them.

- [ ] `VITE_API_URL`: the Render backend address, e.g. `https://your-backend.onrender.com`.
- [ ] `VITE_BOARD_WS_URL`: the same host with `wss://`, e.g. `wss://your-backend.onrender.com/board`.
- [ ] **Delete `VITE_BOARD_ENGINE`** if it exists. It does nothing any more.
- [ ] Redeploy the production deployment.

## 6. Old boards — needs PM approval

- [ ] Follow "Archiving and clearing old boards" in `docs/whiteboard-data-layout.md`. Until it is
      done, spaces with an old Excalidraw board show "This board was made with the previous
      whiteboard and can't be shown here." The archive file must not go into git.

## 7. Release

- [ ] Get the branch reviewed (pull request into `main`), and merge only when you and your PM decide
      to. Vercel and Render deploy from whichever branch they are set to; check that in each
      dashboard.
- [ ] Pick a time with no classes running.

## 8. Smoke test in production (5 minutes)

As a tutor in one window and a student in a private window:

- [ ] The board opens; drawing shows up for the other person within a second.
- [ ] Add a page (toolbar), switch pages, rename one.
- [ ] Upload a PDF: pages appear one by one; the student can draw on them but not erase or move them.
- [ ] Upload an image (as the tutor, and as a student with File uploads on).
- [ ] Turn on Leading Mode in the Host controls (crown) panel: the student's view follows and shows
      "Following …". Turn it off.
- [ ] Reload both windows: everything is still there.
- [ ] Breakout room: the room has its own board; spy mode is view only.

## 9. If something goes wrong (rollback)

- [ ] **Fastest:** in Vercel → Deployments, promote the previous production deployment; in Render →
      the backend service → Events, roll back to the previous deploy.
- [ ] **From the tag:** deploy commit `excalidraw-final` (Excalidraw is the default there, as long as
      `VITE_BOARD_ENGINE` is not set to `tuteria`).
- [ ] Note: the two boards can't read each other's data. Boards drawn on the new board won't show on
      Excalidraw, and boards cleared in step 6 only come back from the archive file.
