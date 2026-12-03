# Jared Leong — Portfolio Website

A complete portfolio site with an **admin panel** (add/edit projects, upload
images & videos, read contact messages) — built with **Node.js + Express +
MongoDB + Cloudinary**, designed to be hosted **100% free** on **Vercel**.

```
jared-leong-portfolio/
├── app.js          ← THE WHOLE APP (heavily labelled, see "SECTION 1–15" inside)
├── package.json    ← npm dependencies list
├── vercel.json     ← tells Vercel how to run app.js
├── .env.example    ← template for your secret keys (copy to ".env")
├── .gitignore      ← keeps secrets & node_modules out of GitHub
└── README.md       ← this file
```

---

## Why uploads are fast (the "no lag" part)

Media files are uploaded **directly from the browser to Cloudinary** — they
never pass through Vercel's servers. This means:

- ✅ No 4.5 MB request limit (Vercel's free tier blocks big uploads through the server — this design bypasses it entirely)
- ✅ Videos upload at full speed with a live progress bar
- ✅ Media is served from Cloudinary's global CDN, so pages load fast worldwide
- ✅ ~25 GB of free storage/bandwidth on Cloudinary's free plan

| Service | What it does here | Free tier |
|---|---|---|
| **Vercel** | Hosts the code | 100 GB bandwidth/mo |
| **MongoDB Atlas** | Stores projects, messages, media info | 512 MB (plenty for text) |
| **Cloudinary** | Stores & serves your images/videos | ~25 GB storage/bandwidth per month |

---

## Step 0 — Create 4 free accounts

1. [github.com](https://github.com) — code storage
2. [vercel.com](https://vercel.com) — hosting (sign up **with GitHub**)
3. [mongodb.com/atlas](https://www.mongodb.com/atlas) — database
4. [cloudinary.com](https://cloudinary.com) — image/video storage

---

## Step 1 — Put this code on GitHub

**Easiest way (no Git knowledge needed):**

1. Go to github.com → **New repository** → name it `portfolio` → **Create**.
2. Click **"uploading an existing file"**, drag in all the files from this
   folder (except `.env` if you made one), and **Commit changes**.

*(Or with Git installed: `git init && git add . && git commit -m "portfolio"`, then follow GitHub's push instructions.)*

---

## Step 2 — Set up the free database (MongoDB Atlas)

1. In Atlas: **Build a Database** → **M0 FREE** → pick a region near you → **Create**.
2. **Database Access** (left menu) → **Add New Database User**:
   - Username: e.g. `jared` — Password: click **Autogenerate** and **copy it**.
3. **Network Access** (left menu) → **Add IP Address** → **Allow Access from Anywhere** (`0.0.0.0/0`).
   *(Required so Vercel's servers can connect.)*
4. **Database** → **Connect** → **Drivers** → **Node.js** → copy the connection string. It looks like:
   ```
   mongodb+srv://jared:<password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority
   ```
5. Replace `<password>` with the password from step 2, and add a database name
   before the `?`, e.g. `...mongodb.net/portfolio?retryWrites=true...`

---

## Step 3 — Set up media storage (Cloudinary)

1. Log in to Cloudinary → **Dashboard**.
2. Copy these three values shown at the top:
   - **Cloud Name**
   - **API Key**
   - **API Secret**

---

## Step 4 — Deploy on Vercel

1. Go to [vercel.com/new](https://vercel.com/new) → **Import** your `portfolio` repository.
2. Before clicking Deploy, open **Environment Variables** and add:

   | Name | Value |
   |---|---|
   | `MONGODB_URI` | the connection string from Step 2 |
   | `ADMIN_PASSWORD` | a strong password you choose (this is your /admin login) |
   | `JWT_SECRET` | any long random string (e.g. mash the keyboard) |
   | `CLOUDINARY_CLOUD_NAME` | from Step 3 |
   | `CLOUDINARY_API_KEY` | from Step 3 |
   | `CLOUDINARY_API_SECRET` | from Step 3 |

3. Click **Deploy**. Wait ~1 minute. ✅

4. Your site is live at `https://your-project.vercel.app`
   Admin panel: `https://your-project.vercel.app/admin`

---

## Step 5 — Use the admin panel

1. Visit `/admin` and log in with your `ADMIN_PASSWORD`.
2. **Media** → click or drag & drop images/videos → watch the live progress bar.
3. **Projects** → *Add new project* → optionally attach an uploaded image/video as the thumbnail.
4. **Media** → *Toggle gallery* controls what shows in the site's Media Gallery section.
5. **Messages** → read what people send through the contact form.

> The first time the site connects to your empty database, it automatically
> copies in the projects from the original mockup — edit or delete them freely.

---

## Optional — use your own domain (still free)

Vercel dashboard → your project → **Settings → Domains** → add e.g.
`www.jaredleong.com`, then follow the DNS instructions shown. Vercel provides
the free HTTPS certificate automatically.

---

## Optional — run it on your own computer

Requires [Node.js 18+](https://nodejs.org):

```bash
npm install          # install dependencies (once)
cp .env.example .env # then fill in your values in .env
npm start            # → http://localhost:3000  (admin: /admin)
```

---

## Editing text content

Open `app.js` → **SECTION 6** (search for "SECTION 6"). Your name, about text,
skills, stats, and experience timeline are all there in clearly-labelled plain
JavaScript. Projects and media are edited in the **admin panel** instead.

---

## Other free hosts (if not Vercel)

| Host | Free tier catch |
|---|---|
| **Render** (render.com) | Free web services "sleep" after 15 min idle → ~30 s delay on the first visit. Fine for a portfolio, less snappy. |
| **Netlify** | Great, but built for serverless functions — needs the same Cloudinary setup; deployment is slightly more manual. |
| **Railway** | No longer has a permanent free tier (trial credit only). |

Because media always goes through Cloudinary, the upload experience is
identical on any of these hosts — only page-response speed differs.

---

## Troubleshooting

| Symptom | Likely fix |
|---|---|
| Admin shows "Database not connected" | Check `MONGODB_URI` on Vercel; make sure Atlas Network Access allows `0.0.0.0/0`; make sure the password in the URI has no `< >` brackets. |
| Upload fails immediately | Check the three `CLOUDINARY_*` variables; Cloudinary free videos max 100 MB each. |
| Can't log in | `ADMIN_PASSWORD` on Vercel must match what you type; after changing env vars, redeploy (Deployments → ⋯ → Redeploy). |
| Site works but looks unstyled | Hard-refresh (Ctrl/Cmd+Shift+R) to clear cache. |
