/* ============================================================================
   JARED LEONG — PORTFOLIO WEBSITE  (single-file Node.js / Express app)
   ----------------------------------------------------------------------------
   WHAT THIS FILE CONTAINS:
     • The public portfolio page (dark/light theme, typing effect, filters)
     • An ADMIN PANEL to add/edit/delete projects, upload IMAGES and VIDEOS,
       control the media gallery, and read contact-form messages
     • A contact form that saves messages to a database

   HOW IMAGE/VIDEO UPLOADS WORK (this is the "no lag" trick):
     Files upload DIRECTLY from the visitor's browser to Cloudinary (a free
     media CDN). They never pass through Vercel's servers, so uploads stay
     fast and you avoid Vercel's 4.5 MB request-size limit completely —
     even for large videos. This server only stores the resulting URL.

   FREE SERVICES THIS APP IS BUILT FOR (see README.md for setup):
     • Vercel         → hosts this code            (free tier)
     • MongoDB Atlas  → stores projects/messages   (512 MB free)
     • Cloudinary     → stores & serves media      (~25 GB free)

   ============================================================================
   TABLE OF CONTENTS — search for "SECTION n" to jump around:
     SECTION 1   Imports & app setup
     SECTION 2   Environment configuration (reads your .env variables)
     SECTION 3   Database connection (MongoDB, serverless-friendly)
     SECTION 4   Database models (Project / Message / Media)
     SECTION 5   Admin authentication helpers (login cookie)
     SECTION 6   Editable site content (YOUR info: about, skills, experience)
     SECTION 7   Stylesheet (all CSS for the site + admin panel)
     SECTION 8   HTML templates (portfolio page + admin pages)
     SECTION 9   Public routes (the pages visitors see)
     SECTION 10  Contact form API
     SECTION 11  Admin page routes (login, dashboard, projects, media, inbox)
     SECTION 12  Admin API (save/delete projects, media, messages)
     SECTION 13  Cloudinary upload-signature endpoint
     SECTION 14  First-run database seed (copies the mockup projects)
     SECTION 15  Start server locally / export for Vercel
   ============================================================================ */


/* ============================================================================
   SECTION 1 — IMPORTS & APP SETUP
   Loads the npm packages this app needs (installed via package.json).
   ============================================================================ */
require('dotenv').config();                 // reads the .env file in local development
const express      = require('express');    // the web framework (handles pages & routes)
const mongoose     = require('mongoose');   // talks to MongoDB (our database)
const cookieParser = require('cookie-parser'); // reads/writes cookies (admin login)
const jwt          = require('jsonwebtoken');  // creates the secure admin login token
const cloudinary   = require('cloudinary').v2; // Cloudinary (image/video storage)

const app = express();

// Let Express understand JSON requests and HTML form submissions.
// NOTE: the 1 MB limit is fine because media files go straight to Cloudinary,
// never through this server.
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());


/* ============================================================================
   SECTION 2 — ENVIRONMENT CONFIGURATION
   These values come from environment variables. On Vercel you set them in
   the project dashboard; locally you put them in a file called ".env".
   See .env.example for the full list.
   ============================================================================ */
const CONFIG = {
  PORT:           process.env.PORT || 3000,
  MONGODB_URI:    process.env.MONGODB_URI || '',          // MongoDB Atlas connection string
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'changeme', // password for /admin (CHANGE THIS!)
  JWT_SECRET:     process.env.JWT_SECRET || 'dev-secret-change-me', // signs the login cookie
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || '',
  CLOUDINARY_API_KEY:    process.env.CLOUDINARY_API_KEY || '',
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET || '',
};

// Configure the Cloudinary SDK (used to sign uploads and delete media).
cloudinary.config({
  cloud_name: CONFIG.CLOUDINARY_CLOUD_NAME,
  api_key:    CONFIG.CLOUDINARY_API_KEY,
  api_secret: CONFIG.CLOUDINARY_API_SECRET,
});

// Helper: is Cloudinary fully configured? (Admin panel shows a warning if not.)
function cloudinaryReady() {
  return !!(CONFIG.CLOUDINARY_CLOUD_NAME && CONFIG.CLOUDINARY_API_KEY && CONFIG.CLOUDINARY_API_SECRET);
}

// Helper: escape user-entered text before putting it in HTML (prevents XSS hacks).
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}


/* ============================================================================
   SECTION 3 — DATABASE CONNECTION (MongoDB, serverless-friendly)
   On Vercel each request can spin up a fresh copy of this app, so we cache
   the connection and reuse it instead of reconnecting every time.
   If the database is unavailable, the public site still renders using the
   default projects from SECTION 6 (so visitors never see a broken page).
   ============================================================================ */
let dbReady    = false;   // true once we are connected
let dbError    = null;    // last connection error message (shown in admin)
let dbPromise  = null;    // in-flight connection attempt (shared)

async function connectDB() {
  if (dbReady) return true;
  if (!CONFIG.MONGODB_URI) { dbError = 'MONGODB_URI is not set.'; return false; }
  if (!dbPromise) {
    dbPromise = mongoose
      .connect(CONFIG.MONGODB_URI, { serverSelectionTimeoutMS: 8000 })
      .then(function () { dbReady = true; dbError = null; seedProjects(); })
      .catch(function (err) { dbError = err.message; dbPromise = null; });
  }
  await dbPromise;
  return dbReady;
}

// Try to connect (or reuse the connection) before handling any request.
// Failures are NOT fatal here — routes decide how to handle a missing DB.
app.use(async function (req, res, next) {
  await connectDB();
  next();
});


/* ============================================================================
   SECTION 4 — DATABASE MODELS
   These describe the "shape" of the data stored in MongoDB.
     • Project — a portfolio project card (admin can add/edit/delete)
     • Message — a contact-form submission
     • Media   — an uploaded image or video (file itself lives on Cloudinary)
   ============================================================================ */

// A portfolio project card (same fields the mockup used, plus media + order).
const ProjectSchema = new mongoose.Schema({
  title:       String,                 // e.g. "SaleSimple iOS App"
  description: String,                 // short paragraph on the card
  category:    String,                 // space-separated: "web", "mobile", "game", "design"
  tags:        [String],               // e.g. ["Swift", "Xcode", "MapKit"]
  badge:       String,                 // e.g. "Client work"
  link:        String,                 // URL the card links to (optional)
  emoji:       String,                 // fallback thumbnail, e.g. "📍"
  mediaUrl:    String,                 // optional uploaded image/video URL (from Media library)
  mediaType:   String,                 // "image" | "video" | "" (empty = show emoji)
  order:       { type: Number, default: 0 }, // lower numbers appear first
  createdAt:   { type: Date, default: Date.now },
});

// A message sent through the contact form.
const MessageSchema = new mongoose.Schema({
  name:      String,
  email:     String,
  message:   String,
  createdAt: { type: Date, default: Date.now },
});

// An uploaded image or video. The FILE lives on Cloudinary; we store its URL.
const MediaSchema = new mongoose.Schema({
  url:           String,   // https://res.cloudinary.com/... (public URL)
  publicId:      String,   // Cloudinary ID (needed to delete the file later)
  resourceType:  String,   // "image" | "video"
  format:        String,   // e.g. "jpg", "mp4"
  bytes:         Number,   // file size
  showInGallery: { type: Boolean, default: true }, // show on the public gallery?
  createdAt:     { type: Date, default: Date.now },
});

// "mongoose.models.X ||" guards against re-creating models on serverless reloads.
const Project = mongoose.models.Project || mongoose.model('Project', ProjectSchema);
const Message = mongoose.models.Message || mongoose.model('Message', MessageSchema);
const Media   = mongoose.models.Media   || mongoose.model('Media',   MediaSchema);


/* ============================================================================
   SECTION 5 — ADMIN AUTHENTICATION HELPERS
   The admin panel is protected by a single password (ADMIN_PASSWORD env var).
   When the password is correct, the server issues a signed token stored in an
   httpOnly cookie (JavaScript can't steal it). Valid for 12 hours.
   ============================================================================ */

// Call after a successful login: creates the login cookie.
function signAdminCookie(res) {
  const token = jwt.sign({ role: 'admin' }, CONFIG.JWT_SECRET, { expiresIn: '12h' });
  res.cookie('jl_admin', token, {
    httpOnly: true,                          // not accessible to page JavaScript
    sameSite: 'lax',
    secure: process.env.VERCEL === '1',      // HTTPS-only in production
    maxAge: 12 * 60 * 60 * 1000,             // 12 hours
  });
}

// Is the current visitor logged in as admin?
function isAdmin(req) {
  try {
    jwt.verify(req.cookies.jl_admin || '', CONFIG.JWT_SECRET);
    return true;
  } catch (e) {
    return false;
  }
}

// Guard for admin PAGES — redirects to the login screen if not logged in.
function requireAdmin(req, res, next) {
  if (isAdmin(req)) return next();
  res.redirect('/admin/login');
}

// Guard for admin API calls — returns a JSON 401 error if not logged in.
function requireAdminApi(req, res, next) {
  if (isAdmin(req)) return next();
  res.status(401).json({ error: 'Not logged in.' });
}


/* ============================================================================
   SECTION 6 — EDITABLE SITE CONTENT
   ┌──────────────────────────────────────────────────────────────────────┐
   │  THIS IS THE SECTION YOU EDIT to change your text, skills, stats     │
   │  and experience timeline. Projects and media are managed from the    │
   │  admin panel instead (they live in the database).                    │
   └──────────────────────────────────────────────────────────────────────┘
   ============================================================================ */
const SITE = {
  name:     'Jared Leong',
  logoTop:  'JARED',                       // logo, first half
  logoBottom: 'LEONG',                     // logo, accent-coloured half
  location: 'Toronto, ON M2J 0A7',
  kicker:   'Toronto, Canada · Available for opportunities',
  headline: "Hi, I'm Jared Leong",
  email:    'JLeong5000@gmail.com',
  phone:    '+1 (647) 861-7256',
  github:   'https://github.com/jared5000-dot',

  // Words that cycle in the typing animation on the hero section:
  typedRoles: ['Full Stack Developer', 'Mobile App Developer', 'Digital Media Creator', 'Game Developer', 'Problem Solver'],

  // The four animated counters in the hero section:
  stats: [
    { number: 2,  suffix: '+', label: 'Years professional experience' },
    { number: 10, suffix: '',  label: 'Programming languages' },
    { number: 20, suffix: '+', label: 'Creative & dev tools' },
    { number: 6,  suffix: '+', label: 'Featured projects' },
  ],

  // "About Me" section:
  aboutLead: 'I am a digital craftsman, who combines web and mobile software development, coding to connect hardware to software, creation of interactive multimedia assets, visual storytelling, to build products that are both functional and engaging.',
  aboutSub:  'I can both <b>build</b> a product and <b>design its content</b> — from 3D models and animation to the database behind it. I enjoy making and editing videos as well as photography and image editing. I bring a wide range of skills to create digital, printable and physical interactive products, using skills in:',
  aboutList: [
    'Software development',
    'Game development',
    'Graphics design',
    'Interactive multimedia assets & installations',
    'Video making & editing',
    'Image editing',
  ],
  education: [
    { title: 'Mobile Application Development & Strategy', detail: 'Post-graduate · George Brown College, Toronto · 2026' },
    { title: 'Digital Media, BA Honours',                 detail: 'York University, Toronto · 2024' },
  ],
  certifications: [
    '100 Days of Code: Python Pro Bootcamp (Udemy, in progress)',
    'JavaScript Fundamentals (CodeSignal, 2024)',
    'C Programming (edX, 2020)',
  ],

  // "Skills & Toolbox" section — add/remove categories and tags freely:
  skillCategories: [
    { name: 'Languages',        tags: ['JavaScript', 'Kotlin', 'Swift', 'Java', 'Python', 'C', 'C++', 'C#', 'HTML', 'CSS', 'Processing'] },
    { name: 'Developer Tools',  tags: ['Node.js', 'Express', 'MongoDB', 'Firebase', 'Android Studio', 'Xcode', 'GitHub'] },
    { name: 'Content Creation', tags: ['Blender', 'Maya', 'Unity', 'Unreal Engine', 'DaVinci Resolve', 'Photoshop', 'Figma', 'Inkscape', 'SketchUp', 'Arduino UNO', 'SynFigStudio'] },
    { name: 'Collaboration',    tags: ['Jira', 'Trello', 'Slack', 'Discord', 'Google Workspace', 'AI tools'] },
  ],

  // "Experience" timeline:
  experience: [
    { when: 'Oct 2026 – Nov 2026 · Contract',      title: 'Mobile Application Developer — SaleSimple, Toronto',                     text: 'iOS app for tracking locations, contacts and events on an interactive map; CRUD, chatbot, search, filters, contacts sync.' },
    { when: 'Jan 2026 – Present · Volunteer',      title: 'Content Creator & Designer — Oceanic Impact, Toronto',                   text: 'Posters and graphics for social media; photography, videography and video editing for marine education and conservation.' },
    { when: 'Nov 2025 – Aug 2026 · Volunteer',     title: 'Director of Technology & Innovation — Enactus, George Brown College',    text: 'Led full stack development of the Journess wellness app and built the student-recruitment website with personality-scoring games.' },
    { when: '2023 – 2024 · Team project',          title: 'Aqua Game — Unity + custom hardware controller',                         text: 'Game design, teamwork and C++ hardware coding to let a physical controller drive gameplay.' },
  ],
};

/* Default projects — used to seed the database on first run, and as a
   fallback so the public page still works before the database is connected. */
const DEFAULT_PROJECTS = [
  { title: 'SaleSimple iOS App',   category: 'mobile',   badge: 'Client work', emoji: '📍', link: 'https://mydigitalmedia.work/website#salesimple',       tags: ['Swift', 'Xcode', 'MapKit'],                       description: 'Location, contact & event tracking on an interactive map. CRUD in Swift/Xcode with chatbot, filters, search and phone-contact sync.', order: 1 },
  { title: 'Journess Wellness App', category: 'mobile',  badge: 'Full stack',  emoji: '🌱', link: 'https://mydigitalmedia.work/website#journess',         tags: ['Full stack', 'Social features', 'Enactus'],         description: 'Wellness app with social tools: daily health challenges, calendar, achievement system, posts, chat, likes and login.', order: 2 },
  { title: 'Movie Sharing Database', category: 'web',    badge: 'CRUD',        emoji: '🎬', link: 'https://mydigitalmedia.work/website#movie-database',   tags: ['MongoDB', 'Express', 'Node.js'],                    description: 'CRUD-enabled website backed by MongoDB to manage movie & TV entries — the same stack this portfolio is built on.', order: 3 },
  { title: 'World Countries App',  category: 'mobile',   badge: 'Android',     emoji: '🌍', link: 'https://github.com/jared5000-dot/worldCountries',      tags: ['Kotlin', 'REST API', 'RecyclerView', 'XML'],        description: 'Multipage Android app displaying country information using RecyclerView and external APIs.', order: 4 },
  { title: 'Aqua Game',            category: 'game',     badge: 'Hardware',    emoji: '🦈', link: 'https://mydigitalmedia.work/gamedevelopment#aqua',     tags: ['Unity', 'C#', 'C++', 'Arduino'],                    description: 'Shark game in Unity (C#) controlled by a custom physical controller — hardware coded in C++ to interact with the game.', order: 5 },
  { title: 'Enactus Website & Games', category: 'web game', badge: 'Web dev',  emoji: '🎮', link: 'https://mydigitalmedia.work/website#enactus-website',  tags: ['JavaScript', 'Web', 'Gamification'],                description: 'Student-recruitment website plus coded personality-scoring games for Enactus George Brown College.', order: 6 },
  { title: 'Oceanic Impact Media', category: 'design',   badge: 'Content',     emoji: '🌊', link: 'https://www.mydigitalmedia.work/graphics',             tags: ['Photoshop', 'Video', 'Branding', 'Graphics'],       description: 'Posters, social graphics, photography and edited video for marine education and conservation.', order: 7 },
];


/* ============================================================================
   SECTION 7 — STYLESHEET (CSS)
   All styling for the public site AND the admin panel lives here.
   Colour variables at the top control both dark and light themes.
   ============================================================================ */
const CSS = `
  :root {
    --bg: #0d1117; --bg-card: #161b22; --bg-soft: #1c2330;
    --text: #e6edf3; --text-dim: #9aa7b4;
    --accent: #2dd4bf; --accent2: #f97316;
    --border: #2a3340; --danger: #f87171;
  }
  [data-theme="light"] {
    --bg: #f6f8fa; --bg-card: #ffffff; --bg-soft: #eef2f6;
    --text: #1f2937; --text-dim: #5b6773;
    --accent: #0d9488; --accent2: #ea580c;
    --border: #d8dee4; --danger: #dc2626;
  }
  * { margin:0; padding:0; box-sizing:border-box; }
  html { scroll-behavior:smooth; }
  body { font-family:"Segoe UI","Helvetica Neue",Arial,sans-serif; background:var(--bg); color:var(--text); line-height:1.6; transition:background .3s,color .3s; }

  /* ---------- NAVBAR (public site) ---------- */
  nav { position:fixed; top:0; left:0; right:0; z-index:100; display:flex; justify-content:space-between; align-items:center;
        padding:14px 6vw; background:color-mix(in srgb, var(--bg) 85%, transparent); backdrop-filter:blur(10px); border-bottom:1px solid var(--border); }
  .logo { font-weight:800; font-size:1.15rem; letter-spacing:.5px; }
  .logo span { color:var(--accent); }
  nav ul { display:flex; gap:26px; list-style:none; }
  nav a { color:var(--text-dim); text-decoration:none; font-size:.92rem; transition:color .2s; }
  nav a:hover { color:var(--accent); }
  #themeToggle { background:none; border:1px solid var(--border); color:var(--text); border-radius:20px; padding:6px 14px; cursor:pointer; font-size:.85rem; }
  #themeToggle:hover { border-color:var(--accent); color:var(--accent); }

  /* ---------- HERO (top of home page) ---------- */
  header { min-height:100vh; display:flex; flex-direction:column; justify-content:center; padding:0 6vw; position:relative; overflow:hidden; }
  .hero-glow { position:absolute; width:600px; height:600px; border-radius:50%; filter:blur(140px); opacity:.25; background:var(--accent); top:-150px; right:-100px; pointer-events:none; }
  .hero-glow2 { background:var(--accent2); top:auto; right:auto; bottom:-200px; left:-150px; opacity:.15; }
  .kicker { color:var(--accent); font-weight:600; letter-spacing:2px; text-transform:uppercase; font-size:.8rem; }
  h1 { font-size:clamp(2.4rem,6vw,4.2rem); line-height:1.1; margin:12px 0; }
  .typed-wrap { font-size:clamp(1.1rem,2.4vw,1.5rem); color:var(--text-dim); min-height:2.2em; }
  .typed { color:var(--accent2); font-weight:600; }
  .cursor { display:inline-block; width:2px; background:var(--accent2); animation:blink 1s step-end infinite; }
  @keyframes blink { 50% { opacity:0; } }
  .hero-cta { margin-top:34px; display:flex; gap:16px; flex-wrap:wrap; }
  .btn { padding:13px 30px; border-radius:30px; text-decoration:none; font-weight:600; font-size:.95rem; transition:transform .2s, box-shadow .2s; display:inline-block; }
  .btn-primary { background:var(--accent); color:#04211d; border:none; }
  [data-theme="light"] .btn-primary { color:#fff; }
  .btn-primary:hover { transform:translateY(-3px); box-shadow:0 10px 25px -8px var(--accent); }
  .btn-ghost { border:1px solid var(--border); color:var(--text); }
  .btn-ghost:hover { border-color:var(--accent); color:var(--accent); transform:translateY(-3px); }
  .hero-stats { display:flex; gap:44px; margin-top:56px; flex-wrap:wrap; }
  .stat b { font-size:1.9rem; color:var(--accent); }
  .stat small { color:var(--text-dim); display:block; }

  /* ---------- GENERIC SECTIONS ---------- */
  section { padding:90px 6vw; max-width:1200px; margin:0 auto; }
  .sec-head { margin-bottom:44px; }
  .sec-head h2 { font-size:2rem; }
  .sec-head p { color:var(--text-dim); margin-top:6px; }
  .reveal { opacity:0; transform:translateY(30px); transition:opacity .7s ease, transform .7s ease; }
  .reveal.visible { opacity:1; transform:none; }
  .card { background:var(--bg-card); border:1px solid var(--border); border-radius:14px; padding:26px; }

  /* ---------- ABOUT ---------- */
  #about .grid { display:grid; grid-template-columns:1.4fr 1fr; gap:44px; align-items:start; }
  .about-list { list-style:none; margin-top:14px; }
  .about-list li { padding:8px 0 8px 26px; position:relative; color:var(--text-dim); }
  .about-list li::before { content:"•"; color:var(--accent); position:absolute; left:0; }

  /* ---------- SKILLS ---------- */
  .skill-cats { display:grid; grid-template-columns:repeat(auto-fit,minmax(280px,1fr)); gap:22px; }
  .skill-cats h3 { font-size:1rem; color:var(--accent); margin-bottom:14px; }
  .tags { display:flex; flex-wrap:wrap; gap:8px; }
  .tag { background:var(--bg-soft); border:1px solid var(--border); border-radius:20px; padding:5px 13px; font-size:.82rem; color:var(--text-dim); transition:all .2s; cursor:default; }
  .tag:hover { border-color:var(--accent); color:var(--accent); transform:translateY(-2px); }

  /* ---------- PROJECTS ---------- */
  .filters { display:flex; gap:10px; flex-wrap:wrap; margin-bottom:30px; }
  .filter-btn { background:var(--bg-soft); border:1px solid var(--border); color:var(--text-dim); border-radius:22px; padding:8px 20px; cursor:pointer; font-size:.88rem; transition:all .2s; }
  .filter-btn.active, .filter-btn:hover { background:var(--accent); border-color:var(--accent); color:#04211d; font-weight:600; }
  [data-theme="light"] .filter-btn.active, [data-theme="light"] .filter-btn:hover { color:#fff; }
  .proj-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(310px,1fr)); gap:22px; }
  .proj { background:var(--bg-card); border:1px solid var(--border); border-radius:14px; overflow:hidden; transition:transform .25s, box-shadow .25s, opacity .3s; height:100%; }
  .proj:hover { transform:translateY(-6px); box-shadow:0 18px 40px -18px rgba(0,0,0,.5); }
  .proj-thumb { height:160px; display:flex; align-items:center; justify-content:center; font-size:2.6rem; background:linear-gradient(135deg,var(--bg-soft),var(--bg-card)); border-bottom:1px solid var(--border); overflow:hidden; }
  .proj-thumb img, .proj-thumb video { width:100%; height:100%; object-fit:cover; display:block; }
  .proj-body { padding:20px; }
  .proj-body h3 { font-size:1.05rem; margin-bottom:6px; }
  .proj-body p { font-size:.87rem; color:var(--text-dim); margin-bottom:12px; }
  .proj .tags .tag { font-size:.72rem; padding:3px 10px; }
  .proj.hidden { display:none; }
  .badge { float:right; font-size:.68rem; text-transform:uppercase; letter-spacing:1px; color:var(--accent2); border:1px solid var(--accent2); border-radius:12px; padding:2px 9px; }
  .proj-link { display:block; text-decoration:none; color:inherit; height:100%; }
  .proj-link:hover, .proj-link:focus-visible { text-decoration:none; color:inherit; }

  /* ---------- MEDIA GALLERY (uploaded images & videos) ---------- */
  .media-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:18px; }
  .media-item { background:var(--bg-card); border:1px solid var(--border); border-radius:14px; overflow:hidden; }
  .media-item img, .media-item video { width:100%; height:190px; object-fit:cover; display:block; background:#000; }
  .media-item .cap { padding:10px 14px; font-size:.78rem; color:var(--text-dim); }

  /* ---------- EXPERIENCE TIMELINE ---------- */
  .timeline { position:relative; padding-left:34px; }
  .timeline::before { content:""; position:absolute; left:8px; top:6px; bottom:6px; width:2px; background:var(--border); }
  .tl-item { position:relative; margin-bottom:34px; }
  .tl-item::before { content:""; position:absolute; left:-31px; top:6px; width:12px; height:12px; border-radius:50%; background:var(--accent); box-shadow:0 0 0 4px color-mix(in srgb, var(--accent) 25%, transparent); }
  .tl-item .when { font-size:.8rem; color:var(--accent); font-weight:600; letter-spacing:1px; text-transform:uppercase; }
  .tl-item h3 { margin:4px 0; }
  .tl-item p { color:var(--text-dim); font-size:.9rem; }

  /* ---------- CONTACT ---------- */
  #contact .grid { display:grid; grid-template-columns:1fr 1.2fr; gap:40px; }
  form input, form textarea, form select { width:100%; background:var(--bg-soft); border:1px solid var(--border); border-radius:10px; color:var(--text); padding:12px 14px; margin-bottom:14px; font-size:.92rem; font-family:inherit; }
  form input:focus, form textarea:focus, form select:focus { outline:none; border-color:var(--accent); }
  form button { width:100%; border:none; cursor:pointer; }
  #formMsg { margin-top:12px; font-size:.88rem; color:var(--accent); min-height:1.4em; }
  .contact-line { display:flex; gap:12px; align-items:center; padding:10px 0; color:var(--text-dim); }
  .contact-line b { color:var(--text); min-width:70px; font-size:.85rem; }
  .contact-line a { color:var(--accent); }

  footer { text-align:center; padding:34px; color:var(--text-dim); font-size:.82rem; border-top:1px solid var(--border); }
  footer a { color:var(--text-dim); }

  /* ========================================================================
     ADMIN PANEL STYLES
     ======================================================================== */
  .admin-wrap { max-width:1100px; margin:0 auto; padding:100px 5vw 60px; }
  .admin-wrap h1 { font-size:1.6rem; margin:0; }
  .admin-sub { color:var(--text-dim); font-size:.9rem; margin-bottom:26px; }
  .admin-cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:18px; margin-bottom:30px; }
  .stat-card { background:var(--bg-card); border:1px solid var(--border); border-radius:14px; padding:22px; text-decoration:none; color:var(--text); display:block; transition:transform .2s,border-color .2s; }
  .stat-card:hover { transform:translateY(-4px); border-color:var(--accent); }
  .stat-card b { font-size:2rem; color:var(--accent); display:block; }
  .stat-card span { color:var(--text-dim); font-size:.88rem; }
  .notice { border:1px solid var(--accent2); color:var(--accent2); background:color-mix(in srgb, var(--accent2) 8%, transparent); border-radius:10px; padding:12px 16px; font-size:.88rem; margin-bottom:20px; }
  .notice.ok { border-color:var(--accent); color:var(--accent); background:color-mix(in srgb, var(--accent) 8%, transparent); }

  /* Admin tables & rows */
  .row-item { background:var(--bg-card); border:1px solid var(--border); border-radius:12px; padding:16px 18px; margin-bottom:12px; display:flex; gap:16px; align-items:center; }
  .row-item .grow { flex:1; min-width:0; }
  .row-item h3 { font-size:1rem; }
  .row-item p { font-size:.82rem; color:var(--text-dim); }
  .row-thumb { width:72px; height:52px; border-radius:8px; object-fit:cover; background:var(--bg-soft); flex:none; display:flex; align-items:center; justify-content:center; font-size:1.4rem; overflow:hidden; }
  .row-thumb img, .row-thumb video { width:100%; height:100%; object-fit:cover; }

  /* Small action buttons used across the admin panel */
  .btn-sm { display:inline-block; border:1px solid var(--border); background:var(--bg-soft); color:var(--text); border-radius:8px; padding:7px 14px; font-size:.8rem; cursor:pointer; text-decoration:none; transition:all .15s; white-space:nowrap; }
  .btn-sm:hover { border-color:var(--accent); color:var(--accent); }
  .btn-sm.danger:hover { border-color:var(--danger); color:var(--danger); }
  .btn-sm.primary { background:var(--accent); border-color:var(--accent); color:#04211d; font-weight:600; }
  [data-theme="light"] .btn-sm.primary { color:#fff; }

  /* Admin editor panel (add/edit project form) */
  .editor-panel { background:var(--bg-card); border:1px solid var(--accent); border-radius:14px; padding:24px; margin-bottom:26px; display:none; }
  .editor-panel.open { display:block; }
  .editor-panel h2 { font-size:1.1rem; margin-bottom:14px; color:var(--accent); }
  .form-row { display:grid; grid-template-columns:1fr 1fr; gap:14px; }
  .form-row-3 { display:grid; grid-template-columns:1fr 1fr 1fr; gap:14px; }
  label.f-label { display:block; font-size:.78rem; color:var(--text-dim); margin:0 0 -8px 2px; }

  /* Upload dropzone + progress bars */
  .dropzone { border:2px dashed var(--border); border-radius:14px; padding:44px 20px; text-align:center; color:var(--text-dim); cursor:pointer; transition:all .2s; margin-bottom:22px; background:var(--bg-card); }
  .dropzone:hover, .dropzone.dragover { border-color:var(--accent); color:var(--accent); }
  .upload-row { margin-bottom:12px; }
  .upload-row .name { font-size:.82rem; margin-bottom:5px; display:flex; justify-content:space-between; }
  .progress { height:8px; background:var(--bg-soft); border-radius:6px; overflow:hidden; }
  .progress i { display:block; height:100%; width:0; background:linear-gradient(90deg,var(--accent),var(--accent2)); border-radius:6px; transition:width .2s; }

  /* Admin media library grid */
  .lib-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(200px,1fr)); gap:16px; }
  .lib-card { background:var(--bg-card); border:1px solid var(--border); border-radius:12px; overflow:hidden; }
  .lib-card img, .lib-card video { width:100%; height:130px; object-fit:cover; display:block; background:#000; }
  .lib-card .body { padding:12px; }
  .lib-card .meta { font-size:.72rem; color:var(--text-dim); margin-bottom:8px; word-break:break-all; }
  .lib-card .actions { display:flex; gap:6px; flex-wrap:wrap; }
  .pill { font-size:.68rem; border-radius:10px; padding:1px 8px; border:1px solid var(--accent); color:var(--accent); }
  .pill.off { border-color:var(--border); color:var(--text-dim); }

  /* Login page */
  .login-box { max-width:380px; margin:16vh auto; }
  .login-box .card { padding:34px; }
  .login-box h1 { font-size:1.3rem; text-align:center; }
  .login-box .hint { font-size:.78rem; color:var(--text-dim); text-align:center; margin-top:10px; }

  @media (max-width:760px) {
    nav ul { display:none; }
    #about .grid, #contact .grid { grid-template-columns:1fr; }
    .form-row, .form-row-3 { grid-template-columns:1fr; }
    .row-item { flex-wrap:wrap; }
  }
`;


/* ============================================================================
   SECTION 8 — HTML TEMPLATES
   These functions build the HTML for every page. They are plain JavaScript
   template strings so everything stays in one file — no separate view files.
     • publicShell / renderPortfolio → the page your visitors see
     • adminShell + the pages below it → the admin panel
   ============================================================================ */

// Format bytes as a short human-readable size, e.g. "2.4 MB".
function prettyBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}

// JSON that is safe to embed inside a <script> tag (escapes "<").
function safeJson(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

/* ---------- 8.1  Shared page shells -------------------------------------- */

// Small script put in <head> so the saved theme applies before first paint.
const THEME_INIT_JS =
  '(function(){try{var t=localStorage.getItem("jl-theme");if(t)document.documentElement.dataset.theme=t;}catch(e){}})();';

// Theme toggle behaviour shared by the site and the admin panel.
const THEME_TOGGLE_JS =
  'var toggle=document.getElementById("themeToggle");'
  + 'function syncToggle(){toggle.textContent=document.documentElement.dataset.theme==="dark"?"☀ Light":"☾ Dark";}'
  + 'syncToggle();'
  + 'toggle.addEventListener("click",function(){'
  + '  var html=document.documentElement;var dark=html.dataset.theme==="dark";'
  + '  html.dataset.theme=dark?"light":"dark";'
  + '  try{localStorage.setItem("jl-theme",html.dataset.theme);}catch(e){}'
  + '  syncToggle();'
  + '});';

// Generic HTML document wrapper.
function pageShell(title, bodyHtml, clientJs) {
  return '<!DOCTYPE html>\n<html lang="en" data-theme="dark">\n<head>\n'
    + '<meta charset="UTF-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n'
    + '<title>' + esc(title) + '</title>\n'
    + '<style>' + CSS + '</style>\n'
    + '<script>' + THEME_INIT_JS + '</script>\n'
    + '</head>\n<body>\n'
    + bodyHtml + '\n'
    + '<script>' + clientJs + '</script>\n'
    + '</body>\n</html>';
}

/* ---------- 8.2  Public portfolio page ----------------------------------- */

// Thumbnail for a project card: uploaded image, uploaded video, or emoji.
function thumbHtml(p) {
  if (p.mediaType === 'image' && p.mediaUrl) {
    return '<img src="' + esc(p.mediaUrl) + '" alt="' + esc(p.title) + '" loading="lazy">';
  }
  if (p.mediaType === 'video' && p.mediaUrl) {
    return '<video src="' + esc(p.mediaUrl) + '" muted loop autoplay playsinline></video>';
  }
  return esc(p.emoji || '🗂️');
}

// One project card (wrapped in a link if the project has a URL).
function projectCardHtml(p) {
  const inner =
      '<article class="proj" data-cat="' + esc(p.category || '') + '">'
    +   '<div class="proj-thumb">' + thumbHtml(p) + '</div>'
    +   '<div class="proj-body">'
    +     (p.badge ? '<span class="badge">' + esc(p.badge) + '</span>' : '')
    +     '<h3>' + esc(p.title) + '</h3>'
    +     '<p>' + esc(p.description) + '</p>'
    +     '<div class="tags">' + (p.tags || []).map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div>'
    +   '</div>'
    + '</article>';
  if (p.link) {
    return '<a class="proj-link" href="' + esc(p.link) + '" target="_blank" rel="noopener">' + inner + '</a>';
  }
  return inner;
}

// One gallery tile (image or playable video).
function galleryItemHtml(m) {
  const media = m.resourceType === 'video'
    ? '<video src="' + esc(m.url) + '" controls preload="metadata"></video>'
    : '<img src="' + esc(m.url) + '" alt="Gallery media" loading="lazy">';
  return '<div class="media-item">' + media
    + '<div class="cap">' + esc(m.resourceType) + ' · ' + prettyBytes(m.bytes) + '</div></div>';
}

// Builds the full public home page from site content + database content.
function renderPortfolio(projects, gallery) {

  // Hero stat counters
  const statsHtml = SITE.stats.map(function (s) {
    return '<div class="stat"><b data-count="' + s.number + '">0</b>' + esc(s.suffix) + '<small>' + esc(s.label) + '</small></div>';
  }).join('\n    ');

  // About list items
  const aboutListHtml = SITE.aboutList.map(function (li) { return '<li>' + esc(li) + '</li>'; }).join('\n        ');

  // Education entries
  const educationHtml = SITE.education.map(function (e) {
    return '<p><b>' + esc(e.title) + '</b><br><small style="color:var(--text-dim)">' + esc(e.detail) + '</small></p>';
  }).join('\n      <br>\n      ');

  // Certifications (one per line)
  const certsHtml = SITE.certifications.map(esc).join('<br>');

  // Skills — two columns of cards, categories flow automatically
  const half = Math.ceil(SITE.skillCategories.length / 2);
  function skillCard(cat) {
    return '<h3>' + esc(cat.name) + '</h3><div class="tags">'
      + cat.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('')
      + '</div>';
  }
  function skillColumn(cats) {
    return '<div class="card">' + cats.map(skillCard).join('\n      <br>\n      ') + '</div>';
  }
  const skillsHtml = skillColumn(SITE.skillCategories.slice(0, half))
    + '\n    ' + skillColumn(SITE.skillCategories.slice(half));

  // Project cards
  const projectsHtml = projects.map(projectCardHtml).join('\n\n    ');

  // Gallery section (only rendered when there is media flagged for the gallery)
  const gallerySection = gallery.length
    ? '<section id="gallery" class="reveal">\n'
      + '  <div class="sec-head"><h2>Media Gallery</h2><p>Uploaded images &amp; videos — managed from the admin panel.</p></div>\n'
      + '  <div class="media-grid">' + gallery.map(galleryItemHtml).join('\n    ') + '</div>\n'
      + '</section>\n\n'
    : '';

  // Experience timeline
  const timelineHtml = SITE.experience.map(function (e) {
    return '<div class="tl-item"><span class="when">' + esc(e.when) + '</span><h3>' + esc(e.title) + '</h3><p>' + esc(e.text) + '</p></div>';
  }).join('\n    ');

  const body =
    '<nav>\n'
    + '  <div class="logo">' + esc(SITE.logoTop) + '<span>' + esc(SITE.logoBottom) + '</span></div>\n'
    + '  <ul>\n'
    + '    <li><a href="#about">About</a></li>\n'
    + '    <li><a href="#skills">Skills</a></li>\n'
    + '    <li><a href="#projects">Projects</a></li>\n'
    + '    <li><a href="#experience">Experience</a></li>\n'
    + '    <li><a href="#contact">Contact</a></li>\n'
    + '  </ul>\n'
    + '  <button id="themeToggle">☀ Light</button>\n'
    + '</nav>\n\n'

    + '<header>\n'
    + '  <div class="hero-glow"></div>\n'
    + '  <div class="hero-glow hero-glow2"></div>\n'
    + '  <p class="kicker">' + esc(SITE.kicker) + '</p>\n'
    + '  <h1>' + esc(SITE.headline) + '</h1>\n'
    + '  <div class="typed-wrap">I\'m a <span class="typed" id="typed"></span><span class="cursor">&nbsp;</span></div>\n'
    + '  <div class="hero-cta">\n'
    + '    <a class="btn btn-primary" href="#projects">View My Work</a>\n'
    + '    <a class="btn btn-ghost" href="#contact">Get In Touch</a>\n'
    + '  </div>\n'
    + '  <div class="hero-stats">\n    ' + statsHtml + '\n  </div>\n'
    + '</header>\n\n'

    + '<section id="about" class="reveal">\n'
    + '  <div class="sec-head"><h2>About Me</h2><p>Full stack developer with a digital media foundation.</p></div>\n'
    + '  <div class="grid">\n'
    + '    <div>\n'
    + '      <p>' + esc(SITE.aboutLead) + '</p>\n      <br>\n'
    + '      <p style="color:var(--text-dim)">' + SITE.aboutSub + '</p>\n'
    + '      <ul class="about-list">\n        ' + aboutListHtml + '\n      </ul>\n'
    + '    </div>\n'
    + '    <div class="card">\n'
    + '      <h3 style="color:var(--accent); margin-bottom:12px;">Education</h3>\n'
    + '      ' + educationHtml + '\n'
    + '      <hr style="border-color:var(--border); margin:18px 0;">\n'
    + '      <h3 style="color:var(--accent); margin-bottom:12px;">Certifications</h3>\n'
    + '      <p style="font-size:.88rem; color:var(--text-dim)">' + certsHtml + '</p>\n'
    + '    </div>\n'
    + '  </div>\n'
    + '</section>\n\n'

    + '<section id="skills" class="reveal">\n'
    + '  <div class="sec-head"><h2>Skills &amp; Toolbox</h2><p>Hover the tags — everything I reach for when building.</p></div>\n'
    + '  <div class="skill-cats">\n    ' + skillsHtml + '\n  </div>\n'
    + '</section>\n\n'

    + '<section id="projects" class="reveal">\n'
    + '  <div class="sec-head"><h2>Featured Projects</h2><p>Filter by discipline — managed from the admin panel.</p></div>\n'
    + '  <div class="filters">\n'
    + '    <button class="filter-btn active" data-filter="all">All</button>\n'
    + '    <button class="filter-btn" data-filter="web">Web</button>\n'
    + '    <button class="filter-btn" data-filter="mobile">Mobile</button>\n'
    + '    <button class="filter-btn" data-filter="game">Game</button>\n'
    + '    <button class="filter-btn" data-filter="design">Design</button>\n'
    + '  </div>\n'
    + '  <div class="proj-grid" id="projGrid">\n\n    ' + projectsHtml + '\n  </div>\n'
    + '</section>\n\n'

    + gallerySection

    + '<section id="experience" class="reveal">\n'
    + '  <div class="sec-head"><h2>Experience</h2><p>Professional, volunteer and project work.</p></div>\n'
    + '  <div class="timeline">\n    ' + timelineHtml + '\n  </div>\n'
    + '</section>\n\n'

    + '<section id="contact" class="reveal">\n'
    + '  <div class="sec-head"><h2>Get In Touch</h2><p>Messages are saved to the database — read them in the admin panel.</p></div>\n'
    + '  <div class="grid">\n'
    + '    <div>\n'
    + '      <div class="contact-line"><b>Email</b> ' + esc(SITE.email) + '</div>\n'
    + '      <div class="contact-line"><b>Phone</b> ' + esc(SITE.phone) + '</div>\n'
    + '      <div class="contact-line"><b>Location</b> ' + esc(SITE.location) + '</div>\n'
    + '      <div class="contact-line"><b>GitHub</b> <a href="' + esc(SITE.github) + '" target="_blank" rel="noopener">' + esc(SITE.github.replace(/^https?:\/\//, '')) + '</a></div>\n'
    + '    </div>\n'
    + '    <form id="contactForm">\n'
    + '      <input type="text" name="name" placeholder="Your name" required>\n'
    + '      <input type="email" name="email" placeholder="Your email" required>\n'
    + '      <textarea name="message" rows="5" placeholder="Your message" required></textarea>\n'
    + '      <button class="btn btn-primary" type="submit">Send Message</button>\n'
    + '      <div id="formMsg"></div>\n'
    + '    </form>\n'
    + '  </div>\n'
    + '</section>\n\n'

    + '<footer>© ' + new Date().getFullYear() + ' ' + esc(SITE.name)
    + ' · Node.js, Express &amp; MongoDB · <a href="/admin">Admin</a></footer>';

  // ----- Client-side JavaScript for the public page -----
  const clientJs =
    THEME_TOGGLE_JS + '\n'
    // Typing effect in the hero
    + 'var roles=' + safeJson(SITE.typedRoles) + ';\n'
    + 'var typedEl=document.getElementById("typed"),ri=0,ci=0,deleting=false;\n'
    + 'function type(){\n'
    + '  var word=roles[ri];typedEl.textContent=word.slice(0,ci);\n'
    + '  if(!deleting&&ci<word.length){ci++;setTimeout(type,70);}\n'
    + '  else if(!deleting){deleting=true;setTimeout(type,1600);}\n'
    + '  else if(ci>0){ci--;setTimeout(type,40);}\n'
    + '  else{deleting=false;ri=(ri+1)%roles.length;setTimeout(type,300);}\n'
    + '}\n'
    + 'type();\n'
    // Scroll-reveal animations
    + 'var io=new IntersectionObserver(function(entries){\n'
    + '  entries.forEach(function(e){\n'
    + '    if(!e.isIntersecting)return;\n'
    + '    e.target.classList.add("visible");io.unobserve(e.target);\n'
    + '  });\n'
    + '},{threshold:0.15});\n'
    + 'document.querySelectorAll(".reveal").forEach(function(el){io.observe(el);});\n'
    // Animated hero counters
    + 'document.querySelectorAll("[data-count]").forEach(function(el){\n'
    + '  var target=+el.dataset.count,n=0;\n'
    + '  var step=function(){if(n<target){n++;el.textContent=n;setTimeout(step,90);}};\n'
    + '  step();\n'
    + '});\n'
    // Project category filters
    + 'document.querySelectorAll(".filter-btn").forEach(function(btn){\n'
    + '  btn.addEventListener("click",function(){\n'
    + '    document.querySelectorAll(".filter-btn").forEach(function(b){b.classList.remove("active");});\n'
    + '    btn.classList.add("active");\n'
    + '    var f=btn.dataset.filter;\n'
    + '    document.querySelectorAll(".proj").forEach(function(p){\n'
    + '      p.classList.toggle("hidden",f!=="all"&&!(p.dataset.cat||"").split(" ").includes(f));\n'
    + '    });\n'
    + '  });\n'
    + '});\n'
    // Contact form → POST /api/messages
    + 'document.getElementById("contactForm").addEventListener("submit",async function(e){\n'
    + '  e.preventDefault();\n'
    + '  var form=e.target,msg=document.getElementById("formMsg");\n'
    + '  msg.textContent="Sending…";\n'
    + '  try{\n'
    + '    var r=await fetch("/api/messages",{method:"POST",headers:{"Content-Type":"application/json"},'
    + '      body:JSON.stringify({name:form.name.value,email:form.email.value,message:form.message.value})});\n'
    + '    if(!r.ok)throw new Error("Server error");\n'
    + '    msg.textContent="✓ Message sent — thank you!";\n'
    + '    form.reset();\n'
    + '  }catch(err){msg.textContent="✗ Could not send right now — please email me directly.";}\n'
    + '});';

  return pageShell(SITE.name + ' — Full Stack Developer & Digital Media Creator', body, clientJs);
}


/* ---------- 8.3  Admin panel pages --------------------------------------- */

// Shared layout for all admin pages: top nav with links between admin screens.
function adminShell(title, active, bodyHtml, clientJs) {
  function navLink(href, label, key) {
    const style = active === key ? ' style="color:var(--accent)"' : '';
    return '<a href="' + href + '"' + style + '>' + label + '</a>';
  }
  const nav =
    '<nav>'
    + '<div class="logo">' + esc(SITE.logoTop) + '<span>' + esc(SITE.logoBottom) + '</span>'
    + ' <small style="color:var(--text-dim);font-weight:400;font-size:.75rem">ADMIN</small></div>'
    + '<ul>'
    + '<li>' + navLink('/admin', 'Dashboard', 'dash') + '</li>'
    + '<li>' + navLink('/admin/projects', 'Projects', 'projects') + '</li>'
    + '<li>' + navLink('/admin/media', 'Media', 'media') + '</li>'
    + '<li>' + navLink('/admin/messages', 'Messages', 'messages') + '</li>'
    + '<li><a href="/" target="_blank">View site ↗</a></li>'
    + '<li><a href="/admin/logout">Log out</a></li>'
    + '</ul>'
    + '<button id="themeToggle">☀ Light</button>'
    + '</nav>';

  const body = nav + '<div class="admin-wrap">' + bodyHtml + '</div>';
  return pageShell('Admin · ' + title, body, THEME_TOGGLE_JS + '\n' + (clientJs || ''));
}

// Warning banner shown at the top of admin pages when a service is not set up.
function configWarnings() {
  let out = '';
  if (!dbReady) {
    out += '<div class="notice">⚠ <b>Database not connected.</b> '
      + 'Set the MONGODB_URI environment variable (see README.md step 2). '
      + (dbError ? 'Error: ' + esc(dbError) : '') + '</div>';
  }
  if (!cloudinaryReady()) {
    out += '<div class="notice">⚠ <b>Cloudinary not configured.</b> Image/video uploads are disabled until you set '
      + 'CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET (see README.md step 3).</div>';
  }
  return out;
}

// ----- Admin login page -----
function adminLoginPage(error) {
  const body =
    '<div class="login-box"><div class="card">'
    + '<h1>' + esc(SITE.name) + ' — Admin</h1>'
    + '<p class="hint">Enter your admin password to manage the site.</p>'
    + (error ? '<div class="notice" style="margin-top:14px">' + esc(error) + '</div>' : '')
    + '<form method="POST" action="/admin/login" style="margin-top:18px">'
    +   '<input type="password" name="password" placeholder="Admin password" required autofocus>'
    +   '<button class="btn btn-primary" type="submit">Log in</button>'
    + '</form>'
    + '<p class="hint">The password is your ADMIN_PASSWORD environment variable.<br>'
    + '<a href="/" style="color:var(--accent)">← Back to site</a></p>'
    + '</div></div>';
  return pageShell('Admin login', body, '');
}

// ----- Admin dashboard (overview + status) -----
function adminDashboardPage(counts) {
  const body =
    '<h1>Dashboard</h1>'
    + '<p class="admin-sub">Manage your portfolio content. Changes go live immediately.</p>'
    + configWarnings()
    + (dbReady ? '<div class="notice ok">✓ Database connected.</div>' : '')
    + (cloudinaryReady() ? '<div class="notice ok">✓ Cloudinary configured — uploads enabled.</div>' : '')
    + '<div class="admin-cards">'
    +   '<a class="stat-card" href="/admin/projects"><b>' + counts.projects + '</b><span>Projects →</span></a>'
    +   '<a class="stat-card" href="/admin/media"><b>' + counts.media + '</b><span>Images &amp; videos →</span></a>'
    +   '<a class="stat-card" href="/admin/messages"><b>' + counts.messages + '</b><span>Contact messages →</span></a>'
    + '</div>'
    + '<div class="card">'
    + '<h3 style="color:var(--accent);margin-bottom:10px">Quick guide</h3>'
    + '<p style="font-size:.9rem;color:var(--text-dim)">'
    + '1. Go to <b>Media</b> and upload images or videos (they upload straight to Cloudinary, so even large videos are fast).<br>'
    + '2. Go to <b>Projects</b> to add or edit project cards — you can attach an uploaded image/video as the card thumbnail.<br>'
    + '3. In <b>Media</b>, flip "Show in gallery" to control what appears in the public Media Gallery section.<br>'
    + '4. Read contact-form submissions in <b>Messages</b>.'
    + '</p></div>';
  return adminShell('Dashboard', 'dash', body, '');
}

// ----- Admin projects page (list + add/edit form) -----
function adminProjectsPage(projects, media) {

  // Options for the "thumbnail media" dropdown: every uploaded image/video.
  const mediaOptions = ['<option value="" data-type="">— none (use emoji) —</option>']
    .concat(media.map(function (m) {
      return '<option value="' + esc(m.url) + '" data-type="' + esc(m.resourceType) + '">'
        + '[' + esc(m.resourceType) + '] ' + esc(m.publicId) + '</option>';
    })).join('');

  // One row per project with Edit / Delete buttons.
  const rows = projects.map(function (p) {
    return '<div class="row-item">'
      + '<div class="row-thumb">' + thumbHtml(p) + '</div>'
      + '<div class="grow"><h3>' + esc(p.title) + '</h3>'
      + '<p>' + esc(p.category || '') + (p.badge ? ' · ' + esc(p.badge) : '') + ' · order ' + (p.order || 0) + '</p></div>'
      + '<button class="btn-sm" onclick="openEditor(\'' + p._id + '\')">Edit</button>'
      + '<button class="btn-sm danger" onclick="deleteProject(\'' + p._id + '\')">Delete</button>'
      + '</div>';
  }).join('\n');

  const body =
    '<h1>Projects</h1>'
    + '<p class="admin-sub">These cards appear in the "Featured Projects" section of your site.</p>'
    + configWarnings()
    + '<button class="btn-sm primary" onclick="openEditor(null)" style="margin-bottom:20px">＋ Add new project</button>'

    // The add/edit form (hidden until a button is clicked)
    + '<div class="editor-panel" id="editor">'
    +   '<h2 id="editorTitle">Add project</h2>'
    +   '<div class="form-row">'
    +     '<div><label class="f-label">Title *</label><input id="f-title" placeholder="My Cool Project"></div>'
    +     '<div><label class="f-label">Badge (e.g. "Client work")</label><input id="f-badge" placeholder="Client work"></div>'
    +   '</div>'
    +   '<label class="f-label">Description</label>'
    +   '<textarea id="f-description" rows="3" placeholder="One or two sentences about the project"></textarea>'
    +   '<div class="form-row-3">'
    +     '<div><label class="f-label">Category (web / mobile / game / design — space separated)</label><input id="f-category" placeholder="web"></div>'
    +     '<div><label class="f-label">Tags (comma separated)</label><input id="f-tags" placeholder="React, Node.js"></div>'
    +     '<div><label class="f-label">Sort order (lower = first)</label><input id="f-order" type="number" placeholder="0"></div>'
    +   '</div>'
    +   '<div class="form-row">'
    +     '<div><label class="f-label">Link (optional)</label><input id="f-link" placeholder="https://…"></div>'
    +     '<div><label class="f-label">Emoji thumbnail (used if no media selected)</label><input id="f-emoji" placeholder="🚀"></div>'
    +   '</div>'
    +   '<label class="f-label">Thumbnail media (from your uploads — upload first on the Media page)</label>'
    +   '<select id="f-media">' + mediaOptions + '</select>'
    +   '<div style="display:flex;gap:10px">'
    +     '<button class="btn-sm primary" onclick="saveProject()">Save project</button>'
    +     '<button class="btn-sm" onclick="closeEditor()">Cancel</button>'
    +   '</div>'
    + '</div>'

    + (rows || '<p style="color:var(--text-dim)">No projects yet — click "Add new project".</p>');

  const clientJs =
    // All projects as a JS object so "Edit" can fill the form without a server round-trip.
    'var PROJECTS=' + safeJson(
      projects.reduce(function (acc, p) {
        acc[p._id] = { title: p.title, description: p.description, category: p.category,
          tags: p.tags, badge: p.badge, link: p.link, emoji: p.emoji,
          mediaUrl: p.mediaUrl, order: p.order };
        return acc;
      }, {})
    ) + ';\n'
    + 'var editingId=null;\n'
    + 'function v(id){return document.getElementById(id);}\n'
    // Open the editor, either blank (add) or filled with an existing project (edit)
    + 'function openEditor(id){\n'
    + '  editingId=id||null;\n'
    + '  var p=id?PROJECTS[id]:{title:"",description:"",category:"web",tags:[],badge:"",link:"",emoji:"",mediaUrl:"",order:0};\n'
    + '  v("f-title").value=p.title||"";v("f-description").value=p.description||"";\n'
    + '  v("f-category").value=p.category||"";v("f-tags").value=(p.tags||[]).join(", ");\n'
    + '  v("f-badge").value=p.badge||"";v("f-link").value=p.link||"";\n'
    + '  v("f-emoji").value=p.emoji||"";v("f-order").value=p.order||0;\n'
    + '  v("f-media").value=p.mediaUrl||"";\n'
    + '  document.getElementById("editorTitle").textContent=id?"Edit project":"Add project";\n'
    + '  v("editor").classList.add("open");\n'
    + '  window.scrollTo({top:0,behavior:"smooth"});\n'
    + '}\n'
    + 'function closeEditor(){v("editor").classList.remove("open");}\n'
    // Save = POST (new) or PUT (existing) to the admin API
    + 'async function saveProject(){\n'
    + '  var sel=v("f-media"),opt=sel.options[sel.selectedIndex];\n'
    + '  var body={\n'
    + '    title:v("f-title").value.trim(),description:v("f-description").value.trim(),\n'
    + '    category:v("f-category").value.trim(),\n'
    + '    tags:v("f-tags").value.split(",").map(function(s){return s.trim();}).filter(Boolean),\n'
    + '    badge:v("f-badge").value.trim(),link:v("f-link").value.trim(),\n'
    + '    emoji:v("f-emoji").value.trim(),order:Number(v("f-order").value||0),\n'
    + '    mediaUrl:sel.value,mediaType:opt?(opt.getAttribute("data-type")||""):""\n'
    + '  };\n'
    + '  if(!body.title){alert("Title is required.");return;}\n'
    + '  var url="/admin/api/projects"+(editingId?"/"+editingId:"");\n'
    + '  var r=await fetch(url,{method:editingId?"PUT":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});\n'
    + '  if(r.ok){location.reload();}else{var d={};try{d=await r.json();}catch(e){}alert(d.error||"Save failed — is the database connected?");}\n'
    + '}\n'
    + 'async function deleteProject(id){\n'
    + '  if(!confirm("Delete this project? This cannot be undone."))return;\n'
    + '  var r=await fetch("/admin/api/projects/"+id,{method:"DELETE"});\n'
    + '  if(r.ok){location.reload();}else{alert("Delete failed.");}\n'
    + '}';

  return adminShell('Projects', 'projects', body, clientJs);
}

// ----- Admin media page (upload images/videos + manage library) -----
function adminMediaPage(media) {

  const cards = media.map(function (m) {
    const preview = m.resourceType === 'video'
      ? '<video src="' + esc(m.url) + '" muted preload="metadata"></video>'
      : '<img src="' + esc(m.url) + '" loading="lazy" alt="">';
    return '<div class="lib-card">'
      + preview
      + '<div class="body">'
      +   '<div class="meta">' + esc(m.resourceType) + ' · ' + esc(m.format || '') + ' · ' + prettyBytes(m.bytes) + '</div>'
      +   '<div style="margin-bottom:8px"><span class="pill' + (m.showInGallery ? '' : ' off') + '">'
      +     (m.showInGallery ? 'In gallery' : 'Hidden from gallery') + '</span></div>'
      +   '<div class="actions">'
      +     '<button class="btn-sm" onclick="toggleGallery(\'' + m._id + '\')">Toggle gallery</button>'
      +     '<button class="btn-sm" onclick="copyUrl(\'' + esc(m.url) + '\')">Copy URL</button>'
      +     '<button class="btn-sm danger" onclick="deleteMedia(\'' + m._id + '\')">Delete</button>'
      +   '</div>'
      + '</div></div>';
  }).join('\n');

  const body =
    '<h1>Media Library</h1>'
    + '<p class="admin-sub">Upload images &amp; videos. Files go <b>directly from your browser to Cloudinary</b> '
    + '(not through the server), so uploads are fast and there is no small size limit.</p>'
    + configWarnings()
    + '<div class="dropzone" id="dropzone">'
    +   '📤 <b>Click to choose files</b> or drag &amp; drop them here<br>'
    +   '<small>Images (jpg, png, gif, webp…) and videos (mp4, mov, webm…). Videos on Cloudinary free plan: up to 100 MB each.</small>'
    +   '<input type="file" id="fileInput" accept="image/*,video/*" multiple style="display:none">'
    + '</div>'
    + '<div id="uploads"></div>'
    + '<h2 style="font-size:1.1rem;margin:26px 0 14px">Library (' + media.length + ')</h2>'
    + (cards ? '<div class="lib-grid">' + cards + '</div>'
            : '<p style="color:var(--text-dim)">Nothing uploaded yet.</p>');

  const clientJs =
    'var dz=document.getElementById("dropzone"),fi=document.getElementById("fileInput");\n'
    // Open the file picker when the dropzone is clicked
    + 'dz.addEventListener("click",function(){fi.click();});\n'
    + 'fi.addEventListener("change",function(){uploadFiles(fi.files);fi.value="";});\n'
    // Drag & drop support
    + 'dz.addEventListener("dragover",function(e){e.preventDefault();dz.classList.add("dragover");});\n'
    + 'dz.addEventListener("dragleave",function(){dz.classList.remove("dragover");});\n'
    + 'dz.addEventListener("drop",function(e){e.preventDefault();dz.classList.remove("dragover");uploadFiles(e.dataTransfer.files);});\n'
    // Upload every selected file
    + 'function uploadFiles(files){\n'
    + '  for(var i=0;i<files.length;i++){uploadOne(files[i]);}\n'
    + '}\n'
    // Upload ONE file: 1) ask this server for a signature  2) send the file
    // DIRECTLY to Cloudinary with a live progress bar  3) save the URL in MongoDB
    + 'function uploadOne(file){\n'
    + '  var box=document.createElement("div");box.className="upload-row card";\n'
    + '  box.innerHTML="<div class=\\"name\\"><span>"+file.name+"</span><span class=\\"pct\\">0%</span></div>"\n'
    + '    +"<div class=\\"progress\\"><i></i></div>";\n'
    + '  document.getElementById("uploads").prepend(box);\n'
    + '  var bar=box.querySelector(".progress i"),pct=box.querySelector(".pct");\n'
    + '  fetch("/admin/api/upload-signature",{method:"POST"}).then(function(r){return r.json();}).then(function(sig){\n'
    + '    if(sig.error){pct.textContent=sig.error;return;}\n'
    + '    var fd=new FormData();\n'
    + '    fd.append("file",file);fd.append("api_key",sig.apiKey);\n'
    + '    fd.append("timestamp",sig.timestamp);fd.append("signature",sig.signature);\n'
    + '    fd.append("folder",sig.folder);\n'
    + '    var xhr=new XMLHttpRequest();\n'
    + '    xhr.open("POST","https://api.cloudinary.com/v1_1/"+sig.cloudName+"/auto/upload");\n'
    + '    xhr.upload.onprogress=function(e){\n'
    + '      if(e.lengthComputable){var p=Math.round(e.loaded/e.total*100);bar.style.width=p+"%";pct.textContent=p+"%";}\n'
    + '    };\n'
    + '    xhr.onload=function(){\n'
    + '      var data={};try{data=JSON.parse(xhr.responseText);}catch(e){}\n'
    + '      if(xhr.status===200&&data.secure_url){\n'
    + '        saveMediaRecord(data,bar,pct);\n'
    + '      }else{\n'
    + '        pct.textContent="✗ "+((data.error&&data.error.message)||"upload failed");\n'
    + '      }\n'
    + '    };\n'
    + '    xhr.onerror=function(){pct.textContent="✗ network error";};\n'
    + '    xhr.send(fd);\n'
    + '  });\n'
    + '}\n'
    // After Cloudinary confirms, store the URL + metadata in our database
    + 'function saveMediaRecord(data,bar,pct){\n'
    + '  fetch("/admin/api/media",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({\n'
    + '    url:data.secure_url,publicId:data.public_id,resourceType:data.resource_type,\n'
    + '    format:data.format,bytes:data.bytes\n'
    + '  })}).then(function(){\n'
    + '    bar.style.width="100%";pct.textContent="✓ Done";\n'
    + '    setTimeout(function(){location.reload();},700);\n'
    + '  });\n'
    + '}\n'
    + 'function toggleGallery(id){\n'
    + '  fetch("/admin/api/media/"+id+"/toggle-gallery",{method:"POST"}).then(function(){location.reload();});\n'
    + '}\n'
    + 'function deleteMedia(id){\n'
    + '  if(!confirm("Delete this file from Cloudinary and the gallery?"))return;\n'
    + '  fetch("/admin/api/media/"+id,{method:"DELETE"}).then(function(r){\n'
    + '    if(r.ok){location.reload();}else{alert("Delete failed.");}\n'
    + '  });\n'
    + '}\n'
    + 'function copyUrl(url){\n'
    + '  navigator.clipboard.writeText(url).then(function(){alert("URL copied!");});\n'
    + '}';

  return adminShell('Media', 'media', body, clientJs);
}

// ----- Admin messages page (contact form inbox) -----
function adminMessagesPage(messages) {
  const rows = messages.map(function (m) {
    return '<div class="row-item">'
      + '<div class="grow">'
      +   '<h3>' + esc(m.name) + ' <small style="color:var(--text-dim);font-weight:400">&lt;' + esc(m.email) + '&gt;</small></h3>'
      +   '<p style="margin:6px 0">' + esc(m.message) + '</p>'
      +   '<p style="font-size:.72rem">' + new Date(m.createdAt).toLocaleString() + '</p>'
      + '</div>'
      + '<a class="btn-sm" href="mailto:' + esc(m.email) + '">Reply</a>'
      + '<button class="btn-sm danger" onclick="deleteMessage(\'' + m._id + '\')">Delete</button>'
      + '</div>';
  }).join('\n');

  const body =
    '<h1>Messages</h1>'
    + '<p class="admin-sub">Contact-form submissions, newest first.</p>'
    + configWarnings()
    + (rows || '<p style="color:var(--text-dim)">No messages yet.</p>');

  const clientJs =
    'function deleteMessage(id){\n'
    + '  if(!confirm("Delete this message?"))return;\n'
    + '  fetch("/admin/api/messages/"+id,{method:"DELETE"}).then(function(){location.reload();});\n'
    + '}';

  return adminShell('Messages', 'messages', body, clientJs);
}


/* ============================================================================
   SECTION 9 — PUBLIC ROUTES (what visitors see)
   ============================================================================ */

// Home page. Reads projects + gallery media from MongoDB; if the database is
// not available, falls back to the default projects so the site never breaks.
app.get('/', async function (req, res) {
  let projects = DEFAULT_PROJECTS;
  let gallery = [];
  if (dbReady) {
    try {
      projects = await Project.find().sort({ order: 1, createdAt: 1 }).lean();
      gallery  = await Media.find({ showInGallery: true }).sort({ createdAt: -1 }).lean();
    } catch (e) { /* fall back to defaults */ }
  }
  res.send(renderPortfolio(projects, gallery));
});

// Simple health check (useful to confirm the deployment works).
app.get('/api/health', function (req, res) {
  res.json({ ok: true, database: dbReady ? 'connected' : 'not connected', cloudinary: cloudinaryReady() });
});


/* ============================================================================
   SECTION 10 — CONTACT FORM API
   The contact form on the home page POSTs here; messages are stored in
   MongoDB and shown in the admin panel under "Messages".
   ============================================================================ */
app.post('/api/messages', async function (req, res) {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim();
  const message = String(req.body.message || '').trim();
  if (!name || !email || !message) {
    return res.status(400).json({ error: 'All fields are required.' });
  }
  if (!dbReady) {
    return res.status(503).json({ error: 'Database not connected.' });
  }
  await Message.create({ name: name, email: email, message: message });
  res.json({ ok: true });
});


/* ============================================================================
   SECTION 11 — ADMIN PAGE ROUTES
   ============================================================================ */

// Login screen
app.get('/admin/login', function (req, res) {
  if (isAdmin(req)) return res.redirect('/admin');
  res.send(adminLoginPage(null));
});

// Handle the login form submission
app.post('/admin/login', function (req, res) {
  if (String(req.body.password || '') === CONFIG.ADMIN_PASSWORD) {
    signAdminCookie(res);
    return res.redirect('/admin');
  }
  res.status(401).send(adminLoginPage('Wrong password — try again.'));
});

// Log out (clears the cookie)
app.get('/admin/logout', function (req, res) {
  res.clearCookie('jl_admin');
  res.redirect('/admin/login');
});

// Dashboard
app.get('/admin', requireAdmin, async function (req, res) {
  const counts = { projects: DEFAULT_PROJECTS.length, media: 0, messages: 0 };
  if (dbReady) {
    counts.projects = await Project.countDocuments();
    counts.media    = await Media.countDocuments();
    counts.messages = await Message.countDocuments();
  }
  res.send(adminDashboardPage(counts));
});

// Projects manager
app.get('/admin/projects', requireAdmin, async function (req, res) {
  const projects = dbReady ? await Project.find().sort({ order: 1, createdAt: 1 }).lean() : [];
  const media    = dbReady ? await Media.find().sort({ createdAt: -1 }).lean() : [];
  res.send(adminProjectsPage(projects, media));
});

// Media library & uploader
app.get('/admin/media', requireAdmin, async function (req, res) {
  const media = dbReady ? await Media.find().sort({ createdAt: -1 }).lean() : [];
  res.send(adminMediaPage(media));
});

// Contact-message inbox
app.get('/admin/messages', requireAdmin, async function (req, res) {
  const messages = dbReady ? await Message.find().sort({ createdAt: -1 }).limit(200).lean() : [];
  res.send(adminMessagesPage(messages));
});


/* ============================================================================
   SECTION 12 — ADMIN API (JSON endpoints used by the admin pages)
   ============================================================================ */

// ----- Projects: create / update / delete -----
app.post('/admin/api/projects', requireAdminApi, async function (req, res) {
  if (!dbReady) return res.status(503).json({ error: 'Database not connected.' });
  const p = await Project.create(projectFieldsFrom(req.body));
  res.json({ ok: true, id: p._id });
});

app.put('/admin/api/projects/:id', requireAdminApi, async function (req, res) {
  if (!dbReady) return res.status(503).json({ error: 'Database not connected.' });
  await Project.findByIdAndUpdate(req.params.id, projectFieldsFrom(req.body));
  res.json({ ok: true });
});

app.delete('/admin/api/projects/:id', requireAdminApi, async function (req, res) {
  if (!dbReady) return res.status(503).json({ error: 'Database not connected.' });
  await Project.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
});

// Pick + sanitise the fields we accept for a project (never trust the client).
function projectFieldsFrom(body) {
  return {
    title:       String(body.title || '').trim(),
    description: String(body.description || '').trim(),
    category:    String(body.category || '').trim().toLowerCase(),
    tags:        Array.isArray(body.tags) ? body.tags.map(String).slice(0, 12) : [],
    badge:       String(body.badge || '').trim(),
    link:        String(body.link || '').trim(),
    emoji:       String(body.emoji || '').trim(),
    mediaUrl:    String(body.mediaUrl || '').trim(),
    mediaType:   ['image', 'video'].includes(body.mediaType) ? body.mediaType : '',
    order:       Number(body.order) || 0,
  };
}

// ----- Media: save metadata / toggle gallery / delete -----
// (The file itself was already uploaded straight to Cloudinary by the browser.)
app.post('/admin/api/media', requireAdminApi, async function (req, res) {
  if (!dbReady) return res.status(503).json({ error: 'Database not connected.' });
  const m = await Media.create({
    url:          String(req.body.url || ''),
    publicId:     String(req.body.publicId || ''),
    resourceType: ['image', 'video'].includes(req.body.resourceType) ? req.body.resourceType : 'image',
    format:       String(req.body.format || ''),
    bytes:        Number(req.body.bytes) || 0,
    showInGallery: true,
  });
  res.json({ ok: true, id: m._id });
});

app.post('/admin/api/media/:id/toggle-gallery', requireAdminApi, async function (req, res) {
  if (!dbReady) return res.status(503).json({ error: 'Database not connected.' });
  const m = await Media.findById(req.params.id);
  if (!m) return res.status(404).json({ error: 'Not found.' });
  m.showInGallery = !m.showInGallery;
  await m.save();
  res.json({ ok: true, showInGallery: m.showInGallery });
});

app.delete('/admin/api/media/:id', requireAdminApi, async function (req, res) {
  if (!dbReady) return res.status(503).json({ error: 'Database not connected.' });
  const m = await Media.findById(req.params.id);
  if (!m) return res.status(404).json({ error: 'Not found.' });
  // Also delete the actual file from Cloudinary so it stops using storage.
  if (cloudinaryReady() && m.publicId) {
    try {
      await cloudinary.uploader.destroy(m.publicId, { resource_type: m.resourceType });
    } catch (e) { /* continue even if Cloudinary delete fails */ }
  }
  await m.deleteOne();
  res.json({ ok: true });
});

// ----- Messages: delete -----
app.delete('/admin/api/messages/:id', requireAdminApi, async function (req, res) {
  if (!dbReady) return res.status(503).json({ error: 'Database not connected.' });
  await Message.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
});


/* ============================================================================
   SECTION 13 — CLOUDINARY UPLOAD SIGNATURE
   Before the browser uploads a file directly to Cloudinary, it asks this
   endpoint for a short-lived signature. The signature proves to Cloudinary
   that the upload is allowed — WITHOUT exposing your API secret to browsers.
   ============================================================================ */
app.post('/admin/api/upload-signature', requireAdminApi, function (req, res) {
  if (!cloudinaryReady()) {
    return res.json({ error: 'Cloudinary is not configured on the server.' });
  }
  const timestamp = Math.round(Date.now() / 1000);
  const folder = 'portfolio'; // files appear in this folder in your Cloudinary account
  const signature = cloudinary.utils.api_sign_request(
    { timestamp: timestamp, folder: folder },
    CONFIG.CLOUDINARY_API_SECRET
  );
  res.json({
    timestamp: timestamp,
    folder: folder,
    signature: signature,
    apiKey: CONFIG.CLOUDINARY_API_KEY,
    cloudName: CONFIG.CLOUDINARY_CLOUD_NAME,
  });
});


/* ============================================================================
   SECTION 14 — FIRST-RUN DATABASE SEED
   The first time the app connects to an empty database, it copies the
   mockup's projects into MongoDB so the site looks complete immediately.
   After that, manage projects from the admin panel.
   ============================================================================ */
async function seedProjects() {
  try {
    const count = await Project.countDocuments();
    if (count === 0) {
      await Project.insertMany(DEFAULT_PROJECTS);
      console.log('Seeded database with ' + DEFAULT_PROJECTS.length + ' default projects.');
    }
  } catch (e) {
    console.log('Seed skipped:', e.message);
  }
}


/* ============================================================================
   SECTION 15 — START SERVER LOCALLY / EXPORT FOR VERCEL
   • Running "node app.js" on your computer → starts a normal web server.
   • Deployed on Vercel → Vercel imports "app" and runs it serverlessly.
   ============================================================================ */
if (require.main === module) {
  connectDB().then(function () {
    app.listen(CONFIG.PORT, function () {
      console.log('');
      console.log('Portfolio running at:  http://localhost:' + CONFIG.PORT);
      console.log('Admin panel at:        http://localhost:' + CONFIG.PORT + '/admin');
      console.log('Database:              ' + (dbReady ? 'connected' : 'NOT connected (' + dbError + ')'));
      console.log('Cloudinary:            ' + (cloudinaryReady() ? 'configured' : 'NOT configured'));
    });
  });
}

module.exports = app; // Vercel uses this
