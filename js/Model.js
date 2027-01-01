// Pure JS helpers for the screen-time plugin: day keys, time formatting,
// per-app aggregation, and the small set of usage heuristics shown as
// insights. No Qt imports here so the functions stay testable in isolation.

function pad2(n) {
  n = Math.floor(n)
  return n < 10 ? "0" + n : String(n)
}

// Fold browser binaries and worker comms into one canonical app key.
// QML mirrors js/browser_aliases.json as a literal (no sync file reads);
// a test asserts the mirror matches, so update both together.
var BROWSER_ALIASES = (function () {
  if (typeof module !== "undefined" && module && module.exports)
    return require("./browser_aliases.json")
  return qmlBrowserAliases()
})()

// QML mirror of js/browser_aliases.json. Keep in sync with that file;
// tests/model.test.js fails if this lags a change.
function qmlBrowserAliases() {
  return {
    "zen-bin": "zen",
    zen_browser: "zen",
    zen: "zen",
    firefox: "firefox",
    librewolf: "librewolf",
    waterfox: "waterfox",
    "tor-browser": "tor-browser",
    "mullvad-browser": "mullvad-browser",
    "google-chrome": "google-chrome",
    chrome: "google-chrome",
    chromium: "chromium",
    brave: "brave",
    "brave-browser": "brave",
    vivaldi: "vivaldi",
    "microsoft-edge": "microsoft-edge",
    edge: "microsoft-edge",
  }
}

var CHROMIUM_WEB_APP_RE =
  /^((?:chrome|chromium|brave|msedge|vivaldi)-([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?))(__.*-(?:Default|Profile_[0-9]+))?$/i

// Map any app name to its canonical tracking key. Unknown names pass
// through unchanged so non-browser apps keep their own identity.
function canonicalApp(name) {
  if (!name) return ""
  var key = String(name)
  if (
    BROWSER_ALIASES &&
    Object.prototype.hasOwnProperty.call(BROWSER_ALIASES, key)
  )
    return BROWSER_ALIASES[key]
  var webApp = key.match(CHROMIUM_WEB_APP_RE)
  if (webApp && webApp[3]) return webApp[1]
  return key
}

// Display label: Chromium windows fold to hostname, reverse-DNS IDs to the
// last segment, per-site buckets to their domain, binaries pass through.
// Steam classes arrive pre-resolved by python/resolve_app.py. Never
// touches the filesystem.
function displayName(app) {
  if (!app) return ""
  var s = String(app)

  // Per-site browser buckets (see siteForTitle) carry their own prefix so
  // they can never be confused with a real compositor appId.
  if (s.indexOf(SITE_PREFIX) === 0)
    return s.slice(SITE_PREFIX.length).toLowerCase()

  var webApp = s.match(CHROMIUM_WEB_APP_RE)
  if (webApp) return webApp[2].toLowerCase()

  if (!/^(?:[a-z][a-z0-9-]*\.){2,}[a-z0-9_-]+$/i.test(s)) return s.toLowerCase()
  var last = s.split(".").pop()
  if (!last) return s.toLowerCase()
  return last.charAt(0).toLowerCase() + last.slice(1).toLowerCase()
}

// ---- Per-site tracking inside browsers -----------------------------------
// The compositor exposes a browser as a single appId, so every tab lands
// in one bucket and the timeline cannot tell work docs from social feeds.
// The window title is the only per-tab signal available without driving
// the browser itself, rendered as "<page title> - Browser Name".
//
// A title matching a rule tracks as "site:<label>"; anything unmatched
// stays on the browser's own key, which keeps working as unclassified
// Web Browsing instead of fragmenting into one row per page title. The
// prefix cannot collide with a compositor appId, which keeps
// canonicalApp and CHROMIUM_WEB_APP_RE untouched.
var SITE_PREFIX = "site:"

// Trailing browser name to strip before matching. Chromium builds use
// " - ", Firefox-family builds use an em dash; both are covered.
var BROWSER_TITLE_SUFFIX_RE = new RegExp(
  "\\s*[-\u2013\u2014|]\\s*(?:" +
    [
      "Google Chrome",
      "Chromium",
      "Brave",
      "Vivaldi",
      "Microsoft.?\\s?Edge",
      "Mozilla Firefox",
      "Firefox(?: Developer Edition)?",
      "Zen Browser",
      "Zen",
      "LibreWolf",
      "Waterfox",
      "Tor Browser",
      "Mullvad Browser",
    ].join("|") +
    ")\\s*$",
  "i",
)

// Unread counters ("(56) WhatsApp") and media glyphs change constantly
// while the site does not. Stripping them keeps a rule matching the same
// key instead of churning buckets every time a notification lands.
var TITLE_NOISE_RE = /^\s*(?:\(\d+\+?\)|\[\d+\+?\]|\u25b6|\u23f8|\u25cf)\s*/

// Compiled rule cache: rules re-test on every title change, and title
// changes are frequent enough to make recompiling wasteful.
var SITE_RULE_CACHE = {}

function siteRuleRegExp(pattern, flags) {
  var f = flags || "i"
  var key = f + "\u0000" + pattern
  if (Object.prototype.hasOwnProperty.call(SITE_RULE_CACHE, key))
    return SITE_RULE_CACHE[key]
  var re = null
  try {
    re = new RegExp(pattern, f)
  } catch (e) {
    re = null
  }
  SITE_RULE_CACHE[key] = re
  return re
}

// True for any app whose canonical key is a browser, i.e. the apps whose
// single bucket is worth splitting per site.
function isBrowserApp(app) {
  if (!app) return false
  var key = String(canonicalApp(app)).toLowerCase()
  return Object.prototype.hasOwnProperty.call(BROWSER_CATEGORY_KEYS, key)
}

// Title as the rules see it: browser suffix and notification noise removed.
function normalizeTitle(title) {
  if (!title) return ""
  var t = String(title).replace(BROWSER_TITLE_SUFFIX_RE, "")
  var prev
  do {
    prev = t
    t = t.replace(TITLE_NOISE_RE, "")
  } while (t !== prev)
  return t.trim()
}

// First matching rule wins, so rules read specific-to-generic. Returns ""
// when nothing matches, which keeps the time on the browser key.
function siteForTitle(title, rules) {
  var t = normalizeTitle(title)
  if (!t) return ""
  var list = rules && rules.length ? rules : defaultSiteRules()
  for (var i = 0; i < list.length; i++) {
    var r = list[i]
    if (!r || !r.match || !r.site) continue
    var re = siteRuleRegExp(String(r.match), r.flags)
    if (re && re.test(t)) return String(r.site)
  }
  return ""
}

function siteKey(label) {
  return label ? SITE_PREFIX + String(label) : ""
}

function isSiteKey(app) {
  return !!app && String(app).indexOf(SITE_PREFIX) === 0
}

// Seed rules owned by the tracker: high-traffic work, social and media
// sites whose titles reliably name them. Deliberately free of adult-site
// entries — untracked tastes stay untracked tastes.
//
// The title is the only per-tab signal, and it carries TOPIC words, not
// site names: a Google search for "fastapi" is titled "fastapi", a chat
// thread about Tailwind is titled "Tailwind". Bare-topic rules launder
// those pages into sites never visited (days of fastapi.tiangolo.com
// spans with zero fastapi visits in browser history). So topic-like
// names anchor to the site's own title suffix ("- FastAPI", "| Bun
// Docs"), and aggregator pages match first so a query can never mint a
// fake site. Brand names distinctive enough to never be ordinary words
// keep plain matches.
function defaultSiteRules() {
  return [
    // Aggregator pages launder their query into any topic rule below,
    // so they match first: a search for "fastapi" is Google, not FastAPI.
    { match: "\\bGoogle Search\\b", site: "google.com" },
    { match: "\\bWhatsApp\\b", site: "whatsapp.com" },
    { match: "\\bMessenger\\b", site: "messenger.com" },
    { match: "\\bTelegram\\b", site: "telegram.org" },
    { match: "\\bDiscord\\b", site: "discord.com" },
    { match: "\\bSlack\\b", site: "slack.com" },
    { match: "\\bMicrosoft Teams\\b", site: "teams.microsoft.com" },
    { match: "\\bZoom\\b", site: "zoom.us" },
    { match: "\\bGmail\\b", site: "gmail.com" },
    { match: "\\bOutlook\\b|\\bHotmail\\b", site: "outlook.com" },
    { match: "\\bGoogle Meet\\b", site: "meet.google.com" },
    { match: "\\bFacebook\\b", site: "facebook.com" },
    { match: "\\bInstagram\\b", site: "instagram.com" },
    { match: "\\bTikTok\\b", site: "tiktok.com" },
    { match: " X$|\\bTwitter\\b|\\bx\\.com\\b", site: "x.com" },
    { match: "\\bLinkedIn\\b", site: "linkedin.com" },
    { match: "\\bReddit\\b|^r/", site: "reddit.com" },
    { match: "-\\s*YouTube\\s*$", site: "youtube.com" },
    { match: "\\bTwitch\\b", site: "twitch.tv" },
    { match: "\\bNetflix\\b", site: "netflix.com" },
    { match: "\\bSpotify\\b", site: "spotify.com" },
    { match: "GitHub\\s*$", site: "github.com" },
    { match: "\\bGitLab\\b", site: "gitlab.com" },
    { match: "-\\s*Stack Overflow\\s*$", site: "stackoverflow.com" },
    {
      match: "\\bGoogle (?:Docs|Sheets|Slides|Drive)\\b",
      site: "docs.google.com",
    },
    { match: "\\bGoogle (?:Calendar|Agenda)\\b", site: "calendar.google.com" },
    { match: "\\bNotion\\b", site: "notion.so" },
    { match: "\\bFigma\\b", site: "figma.com" },
    { match: "\\bChatGPT\\b", site: "chatgpt.com" },
    { match: "\\bClaude\\b", site: "claude.ai" },
    { match: "-\\s*Wikipedia\\s*$", site: "wikipedia.org" },
    // Work: issue tracking, docs, design and team planning.
    { match: "\\bLinear\\b", site: "linear.app" },
    { match: "\\bJira\\b", site: "atlassian.com" },
    { match: "\\bConfluence\\b", site: "atlassian.com" },
    { match: "\\bTrello\\b", site: "trello.com" },
    { match: "\\bAsana\\b", site: "asana.com" },
    { match: "\\bmonday\\.com\\b", site: "monday.com" },
    { match: "\\bClickUp\\b", site: "clickup.com" },
    { match: "\\bMiro\\b", site: "miro.com" },
    { match: "\\bAirtable\\b", site: "airtable.com" },
    { match: "\\bNotion\\b", site: "notion.so" },
    { match: "\\bTodoist\\b", site: "todoist.com" },
    { match: "\\bEvernote\\b", site: "evernote.com" },
    { match: "\\bOneNote\\b", site: "onenote.com" },
    { match: "\\bDropbox\\b", site: "dropbox.com" },
    { match: "\\bGoogle Keep\\b", site: "keep.google.com" },
    { match: "\\bFigma\\b", site: "figma.com" },
    { match: "\\bFramer\\b", site: "framer.com" },
    { match: "\\bCanva\\b", site: "canva.com" },
    { match: "\\bDribbble\\b", site: "dribbble.com" },
    { match: "\\bBehance\\b", site: "behance.net" },
    { match: "\\bArtStation\\b", site: "artstation.com" },
    { match: "\\bUnsplash\\b", site: "unsplash.com" },
    { match: "\\bPexels\\b", site: "pexels.com" },
    { match: "\\bWebflow\\b", site: "webflow.com" },
    // Development: hosts, registries, clouds, docs and Q&A.
    // (GitHub and Stack Overflow match once, in the seed rules above.)
    { match: "\\bGitLab\\b", site: "gitlab.com" },
    { match: "\\bBitbucket\\b", site: "bitbucket.org" },
    { match: "-\\s*Stack Exchange\\s*$", site: "stackexchange.com" },
    { match: "-\\s*Super User\\s*$", site: "superuser.com" },
    { match: "-\\s*Server Fault\\s*$", site: "serverfault.com" },
    { match: "-\\s*Ask Ubuntu\\s*$", site: "askubuntu.com" },
    { match: "\\bPostman\\b", site: "postman.com" },
    { match: "\\bInsomnia\\b", site: "insomnia.rest" },
    { match: "\\bDBeaver\\b", site: "dbeaver.io" },
    { match: "\\bVercel\\b", site: "vercel.com" },
    { match: "\\bNetlify\\b", site: "netlify.com" },
    { match: "-\\s*npm\\s*$", site: "npmjs.com" },
    { match: "\\bPyPI\\b", site: "pypi.org" },
    { match: "\\bcrates\\.io\\b", site: "crates.io" },
    { match: "\\bCloudflare\\b", site: "cloudflare.com" },
    {
      match: "\\bAWS Management Console\\b|\\bAmazon Web Services\\b",
      site: "aws.amazon.com",
    },
    { match: "\\bGoogle Cloud\\b", site: "cloud.google.com" },
    { match: "\\bAzure\\b", site: "azure.microsoft.com" },
    { match: "\\bDigitalOcean\\b", site: "digitalocean.com" },
    { match: "\\bHeroku\\b", site: "heroku.com" },
    { match: "\\bDocker Hub\\b", site: "hub.docker.com" },
    { match: "\\bKubernetes\\b", site: "kubernetes.io" },
    { match: "\\bTerraform\\b", site: "terraform.io" },
    { match: "\\bGrafana\\b", site: "grafana.com" },
    { match: "\\bDatadog\\b", site: "datadog.com" },
    { match: "\\bSentry\\b", site: "sentry.io" },
    { match: "\\bCodePen\\b", site: "codepen.io" },
    { match: "\\bCodeSandbox\\b", site: "codesandbox.io" },
    { match: "\\bStackBlitz\\b", site: "stackblitz.com" },
    { match: "\\bReplit\\b|\\bRepl\\.it\\b", site: "replit.com" },
    { match: "\\bRead the Docs\\b|\\bReadTheDocs\\b", site: "readthedocs.org" },
    { match: "-\\s*Tailwind CSS\\s*$", site: "tailwindcss.com" },
    { match: "\\bBootstrap\\b", site: "getbootstrap.com" },
    { match: "[-\u2013\u2014]\\s*React\\s*$", site: "react.dev" },
    { match: "\\|\\s*Vue\\.js\\s*$", site: "vuejs.org" },
    { match: "\\|\\s*Angular\\s*$", site: "angular.dev" },
    { match: "\\bSvelte\\b", site: "svelte.dev" },
    { match: "\\bNext\\.js\\b", site: "nextjs.org" },
    { match: "\\bNuxt\\b", site: "nuxt.com" },
    { match: "\\|\\s*Django\\s*$", site: "djangoproject.com" },
    { match: "\\bFlask\\b", site: "flask.palletsprojects.com" },
    { match: "-\\s*FastAPI\\s*$", site: "fastapi.tiangolo.com" },
    { match: "Python [\\d.]+ documentation\\s*$", site: "python.org" },
    { match: "\\|\\s*Bun (?:Docs|Blog)\\s*$|^Bun \u2014 ", site: "bun.com" },
    { match: "-\\s*Rust\\s*$", site: "doc.rust-lang.org" },
    { match: "\\bGitBook\\b", site: "gitbook.com" },
    { match: "\\bSourcegraph\\b", site: "sourcegraph.com" },
    { match: "\\|\\s*Stripe\\s*$", site: "stripe.com" },
    { match: "\\bTwilio\\b", site: "twilio.com" },
    { match: "\\bOpenAI\\b", site: "openai.com" },
    { match: "\\bAnthropic\\b", site: "anthropic.com" },
    { match: "\\bHugging Face\\b", site: "huggingface.co" },
    { match: "\\bMDN\\b", site: "developer.mozilla.org" },
    { match: "\\bHashnode\\b", site: "hashnode.com" },
    {
      match: "\\bHacker News\\b|\\bHackerNews\\b",
      site: "news.ycombinator.com",
    },
    { match: "\\bLobsters\\b", site: "lobste.rs" },
    { match: "\\bProduct Hunt\\b", site: "producthunt.com" },
    { match: "\\bIndie Hackers\\b", site: "indiehackers.com" },
    { match: "\\bY Combinator\\b", site: "ycombinator.com" },
    { match: "\\bCrunchbase\\b", site: "crunchbase.com" },
    // Communication: mail, chat, meetings.
    { match: "\\bGmail\\b", site: "gmail.com" },
    { match: "\\bOutlook\\b|\\bHotmail\\b", site: "outlook.com" },
    { match: "\\bProton ?Mail\\b", site: "protonmail.com" },
    { match: "\\bTutanota\\b|\\bTuta\\b", site: "tutanota.com" },
    { match: "\\bFastmail\\b", site: "fastmail.com" },
    { match: "\\bSlack\\b", site: "slack.com" },
    { match: "\\bDiscord\\b", site: "discord.com" },
    { match: "\\bTelegram\\b", site: "telegram.org" },
    { match: "\\bWhatsApp\\b", site: "whatsapp.com" },
    { match: "\\bMessenger\\b", site: "messenger.com" },
    { match: "\\bMicrosoft Teams\\b", site: "teams.microsoft.com" },
    { match: "\\bZoom\\b", site: "zoom.us" },
    { match: "\\bGoogle Meet\\b", site: "meet.google.com" },
    { match: "\\bWebex\\b", site: "webex.com" },
    { match: "\\bSkype\\b", site: "skype.com" },
    // Social: feeds, profiles, messages.
    { match: "\\bFacebook\\b", site: "facebook.com" },
    { match: "\\bInstagram\\b", site: "instagram.com" },
    { match: "\\bTikTok\\b", site: "tiktok.com" },
    { match: "\\bReddit\\b", site: "reddit.com" },
    { match: "\\bSnapchat\\b", site: "snapchat.com" },
    { match: "\\bBluesky\\b", site: "bsky.app" },
    { match: "\\bPinterest\\b", site: "pinterest.com" },
    { match: "\\bTumblr\\b", site: "tumblr.com" },
    { match: "\\bMastodon\\b", site: "mastodon.social" },
    { match: "\\bLinkedIn\\b", site: "linkedin.com" },
    // Entertainment: video, music, games, books on screen.
    { match: "\\bHulu\\b", site: "hulu.com" },
    { match: "\\bDisney\\+|\\bDisney Plus\\b", site: "disneyplus.com" },
    { match: "\\bHBO\\b", site: "max.com" },
    { match: "\\bPrime Video\\b", site: "primevideo.com" },
    { match: "\\bApple TV\\b", site: "tv.apple.com" },
    { match: "\\bCrunchyroll\\b", site: "crunchyroll.com" },
    { match: "\\bPeacock( TV)?\\b", site: "peacocktv.com" },
    { match: "\\bParamount\\+", site: "paramountplus.com" },
    { match: "\\bVimeo\\b", site: "vimeo.com" },
    { match: "\\bDailymotion\\b", site: "dailymotion.com" },
    { match: "\\bSpotify\\b", site: "spotify.com" },
    { match: "\\bSoundCloud\\b", site: "soundcloud.com" },
    { match: "\\bBandcamp\\b", site: "bandcamp.com" },
    { match: "\\bDeezer\\b", site: "deezer.com" },
    { match: "\\bTidal\\b", site: "tidal.com" },
    { match: "\\bPandora\\b", site: "pandora.com" },
    { match: "\\bAudible\\b", site: "audible.com" },
    { match: "\\bIMDb\\b", site: "imdb.com" },
    { match: "\\bRotten Tomatoes\\b", site: "rottentomatoes.com" },
    { match: "\\bLetterboxd\\b", site: "letterboxd.com" },
    { match: "\\bMyAnimeList\\b", site: "myanimelist.net" },
    { match: "\\bSteam\\b", site: "store.steampowered.com" },
    { match: "\\bEpic Games\\b", site: "epicgames.com" },
    { match: "\\bGOG\\b", site: "gog.com" },
    { match: "\\bItch\\.io\\b", site: "itch.io" },
    { match: "\\bRoblox\\b", site: "roblox.com" },
    { match: "\\bMinecraft\\b", site: "minecraft.net" },
    { match: "\\bchess\\.com\\b", site: "chess.com" },
    { match: "\\bLichess\\b", site: "lichess.org" },
    // Productivity: docs, tasks, assistants, hiring.
    { match: "\\bGoogle Docs\\b", site: "docs.google.com" },
    { match: "\\bGoogle Sheets\\b", site: "docs.google.com" },
    { match: "\\bGoogle Slides\\b", site: "docs.google.com" },
    { match: "\\bGoogle Drive\\b", site: "drive.google.com" },
    { match: "\\bGoogle Calendar\\b", site: "calendar.google.com" },
    { match: "\\bGemini\\b", site: "gemini.google.com" },
    { match: "\\bCopilot\\b", site: "copilot.microsoft.com" },
    { match: "\\bPerplexity\\b", site: "perplexity.ai" },
    { match: "\\bGrok\\b", site: "grok.com" },
    { match: "\\bDeepSeek\\b", site: "deepseek.com" },
    { match: "\\bMeta AI\\b", site: "ai.meta.com" },
    { match: "\\bMidjourney\\b", site: "midjourney.com" },
    { match: "\\bIndeed\\b", site: "indeed.com" },
    { match: "\\bGlassdoor\\b", site: "glassdoor.com" },
    { match: "\\bWellfound\\b|\\bAngelList\\b", site: "wellfound.com" },
    // Learning: courses, references, papers, books.
    { match: "\\bCoursera\\b", site: "coursera.org" },
    { match: "\\bedX\\b", site: "edx.org" },
    { match: "\\bKhan Academy\\b", site: "khanacademy.org" },
    { match: "\\bFreeCodeCamp\\b", site: "freecodecamp.org" },
    { match: "\\bUdemy\\b", site: "udemy.com" },
    { match: "\\bDEV Community\\b", site: "dev.to" },
    { match: "\\bSubstack\\b", site: "substack.com" },
    { match: "\\bKaggle\\b", site: "kaggle.com" },
    { match: "\\bExercism\\b", site: "exercism.org" },
    { match: "\\bLeetCode\\b", site: "leetcode.com" },
    { match: "\\bHackerRank\\b", site: "hackerrank.com" },
    { match: "\\bCodeforces\\b", site: "codeforces.com" },
    { match: "\\bOverleaf\\b", site: "overleaf.com" },
    { match: "\\bGoogle Scholar\\b", site: "scholar.google.com" },
    { match: "\\bResearchGate\\b", site: "researchgate.net" },
    { match: "\\bJSTOR\\b", site: "jstor.org" },
    { match: "\\bPubMed\\b", site: "pubmed.ncbi.nlm.nih.gov" },
    { match: "\\bGoodreads\\b", site: "goodreads.com" },
    { match: "\\bDuolingo\\b", site: "duolingo.com" },
    { match: "\\bQuizlet\\b", site: "quizlet.com" },
    { match: "\\bWolfram", site: "wolframalpha.com" },
    { match: "\\| TED$|\\u2014 TED$|\\bTED Talks?\\b", site: "ted.com" },
    { match: "\\bKindle\\b", site: "read.amazon.com" },
    // Press: tech journalism reads as entertainment.
    { match: "\\bThe Verge\\b", site: "theverge.com" },
    { match: "\\bArs Technica\\b", site: "arstechnica.com" },
    { match: "\\bTechCrunch\\b", site: "techcrunch.com" },
  ]
}

// User tracking prefs: ignored apps and custom aliases. Both accept the
// raw pref shapes (array or comma string; object or "from=to" string) so
// QML can store plain strings in shell.json and normalize on read.
function parseIgnoredApps(value) {
  var raw = []
  if (Array.isArray(value)) raw = value
  else if (typeof value === "string") raw = value.split(",")
  var list = []
  for (var i = 0; i < raw.length; i++) {
    var app = String(raw[i] || "")
      .trim()
      .toLowerCase()
    if (app && list.indexOf(app) === -1) list.push(app)
  }
  return list
}

// True when name matches the ignore list as raw, canonical or display
// name, so "zen-bin" is caught by an entry for "zen" and vice versa.
// Site buckets match their bare domain and its first segment, so
// "facebook" ignores site:facebook.com without "com" nuking every site.
function isIgnoredApp(name, ignoredList) {
  if (!name || !ignoredList || ignoredList.length === 0) return false
  var raw = String(name).trim().toLowerCase()
  var candidates = [
    raw,
    String(canonicalApp(name)).toLowerCase(),
    String(displayName(name)).toLowerCase(),
  ]
  if (raw.indexOf(SITE_PREFIX) === 0) {
    var bare = raw.slice(SITE_PREFIX.length)
    candidates.push(bare)
    var dot = bare.indexOf(".")
    if (dot > 0) candidates.push(bare.slice(0, dot))
  }
  for (var i = 0; i < candidates.length; i++) {
    if (candidates[i] && ignoredList.indexOf(candidates[i]) !== -1) return true
  }
  return false
}

function parseAppAliases(value) {
  var out = {}
  function put(k, v) {
    var key = String(k === undefined || k === null ? "" : k)
      .trim()
      .toLowerCase()
    var val = String(v === undefined || v === null ? "" : v).trim()
    // Never mint "__proto__": assigning it mutates the prototype
    // instead of storing an entry.
    if (!key || !val || key === "__proto__") return
    out[key] = val
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (var k in value) {
      if (Object.prototype.hasOwnProperty.call(value, k)) put(k, value[k])
    }
    return out
  }
  if (typeof value === "string") {
    var pairs = value.split(",")
    for (var i = 0; i < pairs.length; i++) {
      var eq = String(pairs[i]).indexOf("=")
      if (eq === -1) continue
      put(pairs[i].slice(0, eq), pairs[i].slice(eq + 1))
    }
  }
  return out
}

function aliasApp(name, aliases) {
  if (!name || !aliases) return name
  var key = String(name).trim().toLowerCase()
  if (Object.prototype.hasOwnProperty.call(aliases, key)) return aliases[key]
  return name
}

// User alias first, then the built-in canonical fold, so a custom rename
// is never silently re-folded back into a browser bucket. The key matches
// raw, canonical and display names, so "zen=browser" catches "zen-bin" as
// well as "zen"; exact matches win, otherwise a key matching a whole
// dash/dot/underscore segment matches ("zen" in "zen-browser", never
// "foo" in "foot"). Values fold like any name.
function resolveAppName(name, aliases) {
  if (!name) return ""
  if (aliases) {
    var candidates = [
      String(name).trim().toLowerCase(),
      String(canonicalApp(name)).toLowerCase(),
      String(displayName(name)).toLowerCase(),
    ]
    var i = 0
    var j = 0
    var s = 0
    for (i = 0; i < candidates.length; i++) {
      if (
        candidates[i] &&
        Object.prototype.hasOwnProperty.call(aliases, candidates[i])
      )
        return canonicalApp(aliases[candidates[i]])
    }
    for (var k in aliases) {
      if (!k || !Object.prototype.hasOwnProperty.call(aliases, k)) continue
      for (j = 0; j < candidates.length; j++) {
        var segments = String(candidates[j]).split(/[^a-z0-9]+/)
        for (s = 0; s < segments.length; s++) {
          if (segments[s] === k) return canonicalApp(aliases[k])
        }
      }
    }
  }
  return canonicalApp(name)
}

// Strip ignored apps from a stored day for display; the total recomputes
// so the donut, legend and insights agree on the filtered day. The input
// returns by identity when nothing is ignored.
function filterIgnoredDay(day, ignoredList) {
  if (!day || !ignoredList || ignoredList.length === 0) return day
  var apps = day.apps && typeof day.apps === "object" ? day.apps : {}
  var clean = {}
  var total = 0
  var dropped = false
  for (var app in apps) {
    if (!Object.prototype.hasOwnProperty.call(apps, app)) continue
    if (isIgnoredApp(app, ignoredList)) {
      dropped = true
      continue
    }
    var ms = Number(apps[app]) || 0
    if (ms > 0) {
      clean[app] = ms
      total += ms
    }
  }
  if (!dropped) return day
  var out = { total: total, apps: clean }
  var kept = spanList(day)
  if (kept.length > 0) {
    var spans = []
    for (var s = 0; s < kept.length; s++) {
      if (isSpan(kept[s]) && !isIgnoredApp(kept[s].app, ignoredList))
        spans.push(kept[s])
    }
    if (spans.length > 0) out.spans = spans
  }
  return out
}

// Remap one stored day through the alias map, merging totals of keys
// that now resolve elsewhere. Used when an alias is added mid-day so
// today's earlier time folds into the new name from that point on;
// past days keep the key that was live then and are never passed here.
// Returns the input by identity when nothing resolves elsewhere.
function refoldDay(day, aliases) {
  if (!day || !aliases) return day
  var apps = day.apps && typeof day.apps === "object" ? day.apps : {}
  var out = {}
  var total = 0
  var changed = false
  for (var app in apps) {
    if (!Object.prototype.hasOwnProperty.call(apps, app)) continue
    var ms = Number(apps[app]) || 0
    if (ms <= 0) continue
    var key = resolveAppName(app, aliases)
    if (key !== app) changed = true
    out[key] = (out[key] || 0) + ms
    total += ms
  }
  if (!changed) return day
  var folded = { total: total, apps: out }
  var spans = spanList(day)
  if (spans.length > 0) {
    var remapped = []
    for (var s = 0; s < spans.length; s++) {
      if (!isSpan(spans[s])) continue
      var entry = {
        app: resolveAppName(spans[s].app, aliases),
        start: Number(spans[s].start),
        end: Number(spans[s].end),
      }
      if (typeof spans[s].src === "string" && spans[s].src)
        entry.src = resolveAppName(spans[s].src, aliases)
      remapped.push(entry)
    }
    if (remapped.length > 0) folded.spans = remapped
  }
  return folded
}

// List editing for the settings menu: the prefs store comma strings while
// the menu shows one row per entry with a remove button and a save box.
function ignoredWith(list, name) {
  var out = parseIgnoredApps(list)
  var n = String(name || "")
    .trim()
    .toLowerCase()
  if (n && out.indexOf(n) === -1) out.push(n)
  return out
}

function ignoredWithout(list, name) {
  var n = String(name || "")
    .trim()
    .toLowerCase()
  var out = []
  var cur = parseIgnoredApps(list)
  for (var i = 0; i < cur.length; i++) {
    if (cur[i] !== n) out.push(cur[i])
  }
  return out
}

// Alias pairs in stored order: [{ from, to }].
function aliasPairs(value) {
  var obj = parseAppAliases(value)
  var out = []
  for (var k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k))
      out.push({ from: k, to: obj[k] })
  }
  return out
}

function serializeAliases(obj) {
  var parts = []
  var src = obj && typeof obj === "object" ? obj : {}
  for (var k in src) {
    if (!Object.prototype.hasOwnProperty.call(src, k)) continue
    if (k === "__proto__") continue
    parts.push(k + "=" + src[k])
  }
  return parts.join(", ")
}

function aliasesWith(value, from, to) {
  var obj = parseAppAliases(value)
  var f = String(from || "")
    .trim()
    .toLowerCase()
  var t = String(to || "").trim()
  if (f && t && f !== "__proto__") obj[f] = t
  return serializeAliases(obj)
}

function aliasesWithout(value, from) {
  var obj = parseAppAliases(value)
  delete obj[
    String(from || "")
      .trim()
      .toLowerCase()
  ]
  return serializeAliases(obj)
}

function categoryOverridePairs(value) {
  var obj =
    value && typeof value === "object" && !Array.isArray(value) ? value : {}
  var out = []
  for (var k in obj) {
    if (
      Object.prototype.hasOwnProperty.call(obj, k) &&
      typeof obj[k] === "string"
    )
      out.push({ app: k, category: obj[k] })
  }
  out.sort(function (a, b) {
    return a.app < b.app ? -1 : a.app > b.app ? 1 : 0
  })
  return out
}
function categoryOverridesWith(value, app, category) {
  var base =
    value && typeof value === "object" && !Array.isArray(value) ? value : {}
  var obj = {}
  for (var k in base) {
    if (
      Object.prototype.hasOwnProperty.call(base, k) &&
      typeof base[k] === "string"
    )
      obj[k] = base[k]
  }
  var a = String(app || "")
    .trim()
    .toLowerCase()
  var c = String(category || "").trim()
  if (a && c && a !== "__proto__") obj[a] = c
  return obj
}
function categoryOverridesWithout(value, app) {
  var base =
    value && typeof value === "object" && !Array.isArray(value) ? value : {}
  var obj = {}
  for (var k in base) {
    if (
      Object.prototype.hasOwnProperty.call(base, k) &&
      typeof base[k] === "string"
    )
      obj[k] = base[k]
  }
  delete obj[
    String(app || "")
      .trim()
      .toLowerCase()
  ]
  return obj
}
function customCategoriesWith(value, name) {
  var list = sanitizeCustomCategories(value)
  var n = String(name || "").trim()
  if (!n) return list
  var key = n.toLowerCase()
  for (var i = 0; i < list.length; i++)
    if (String(list[i]).toLowerCase() === key) return list
  for (var d = 0; d < DEFAULT_APP_CATEGORIES.length; d++)
    if (DEFAULT_APP_CATEGORIES[d].toLowerCase() === key) return list
  list.push(n)
  return sanitizeCustomCategories(list)
}
function customCategoriesWithout(value, name) {
  var list = sanitizeCustomCategories(value)
  var key = String(name || "")
    .trim()
    .toLowerCase()
  var out = []
  for (var i = 0; i < list.length; i++)
    if (String(list[i]).toLowerCase() !== key) out.push(list[i])
  return out
}
// Daily screen-time limit in whole hours; 0 (or unparseable) means off.
// Stored under the historical dailyGoal keys so existing installs keep
// their setting without migration.
var DAILY_GOAL_PRESETS = [0, 4, 6, 8, 10, 12]
function parseDailyGoalHours(value) {
  var h = Math.floor(Number(value))
  if (!isFinite(h) || h < 1 || h > 24) return 0
  return h
}

// Progress against the daily limit: { goalMs, pct, remainingMs, reached }.
// Null when the limit is off so callers can hide limit UI entirely.
function goalProgress(totalMs, goalHours) {
  var goal = parseDailyGoalHours(goalHours)
  if (goal <= 0) return null
  var goalMs = goal * 3600000
  var total = Math.max(0, Number(totalMs) || 0)
  return {
    goalMs: goalMs,
    pct: Math.min(100, Math.round((total / goalMs) * 100)),
    remainingMs: Math.max(0, goalMs - total),
    reached: total >= goalMs,
  }
}

// App-detail window: the per-app breakdown is kept for a full year, so
// the 52-week graph stays fully detailed (the floor stretches it a
// little further). Only the app list is forgotten after this — totals
// live on as the perpetual per-day archive.
var APP_DETAIL_DAYS = 365

// Week-trend presets: 12w default reaches back a quarter; 24/36/52 for
// half-year, three-quarter and full-year pages.
var WEEK_COUNT_OPTIONS = [12, 24, 36, 52]

// Preset weeks, else round legacy stored windows up to the nearest
// preset — the graph never silently shrinks.
function parseWeekCount(value) {
  var n = Math.floor(Number(value))
  if (!isFinite(n) || n < 1) return WEEK_COUNT_OPTIONS[0]
  if (WEEK_COUNT_OPTIONS.indexOf(n) >= 0) return n
  if (n <= 12) return 12
  if (n <= 24) return 24
  if (n <= 36) return 36
  return 52
}

// Retention floor for a week-trend window: always the window plus slack
// (52 weeks plus 11 days), so the visible trend stays fully detailed no
// matter which preset is stored.
function minKeepDays(weekCount) {
  var w = Math.floor(Number(weekCount))
  if (!isFinite(w) || w < 1) return 95
  return w * 7 + 11
}

// Storage footprint over the three disjoint stores: { dayCount,
// monthCount, archiveDays, totalMs }. Pruned days already live in the
// archive, so the footprint shows the year of app detail plus the
// ever-growing day archive.
function storageSummary(days, months, years) {
  var dayCount = 0
  var totalMs = 0
  var d = days && typeof days === "object" ? days : {}
  for (var dk in d) {
    if (!Object.prototype.hasOwnProperty.call(d, dk)) continue
    dayCount++
    totalMs += Number(d[dk] && d[dk].total) || 0
  }
  var monthCount = 0
  var m = months && typeof months === "object" ? months : {}
  for (var mk in m) {
    if (!Object.prototype.hasOwnProperty.call(m, mk)) continue
    monthCount++
    totalMs += Number(m[mk]) || 0
  }
  var archiveDays = 0
  var y = years && typeof years === "object" ? years : {}
  for (var yk in y) {
    if (!Object.prototype.hasOwnProperty.call(y, yk)) continue
    var arch = y[yk] && typeof y[yk] === "object" ? y[yk] : {}
    for (var ak in arch) {
      if (!Object.prototype.hasOwnProperty.call(arch, ak)) continue
      archiveDays++
      totalMs += Number(arch[ak]) || 0
    }
  }
  return {
    dayCount: dayCount,
    monthCount: monthCount,
    archiveDays: archiveDays,
    totalMs: totalMs,
  }
}

function storageLabel(summary) {
  var s = summary || { dayCount: 0, monthCount: 0, archiveDays: 0 }
  return (
    (Number(s.dayCount) || 0) +
    " days \u00b7 " +
    (Number(s.monthCount) || 0) +
    " months \u00b7 " +
    (Number(s.archiveDays) || 0) +
    " archived"
  )
}

// True for 6-digit hex with or without a leading hash.
function isHexColor(s) {
  return /^#?[0-9a-fA-F]{6}$/.test(String(s || "").trim())
}

// Lowercase #rrggbb, or the fallback for anything unparseable.
function normalizeHex(s, fallback) {
  var t = String(s || "").trim()
  if (!isHexColor(t)) return fallback
  if (t.charAt(0) !== "#") t = "#" + t
  return t.toLowerCase()
}

// Swatch options derived from the live theme: the theme neutrals plus an
// accent family in the sliceColors idiom, so the menu harmonizes with the
// donut. Reused for both color rows; seven entries keep the row width.
function themeSwatches(accentHex, foregroundHex, mutedHex) {
  var chromatics = sliceColors(5, accentHex)
  return [
    normalizeHex(foregroundHex, "#ffffff"),
    normalizeHex(mutedHex, "#808080"),
    chromatics[0],
    chromatics[1],
    chromatics[2],
    chromatics[3],
    chromatics[4],
  ]
}

// Selection that survives theme switches: any valid stored hex stays
// selected (the menu renders an extra custom slot when it is absent from
// the theme set); garbage falls back to the default.
function pickSwatch(stored, fallback) {
  var c = normalizeHex(stored, "")
  return c || fallback
}

// Parse a day key into a local Date, or null when malformed or rolled
// over ("2026-02-30" is not a date). Every key reader below funnels
// through here instead of trusting the Date constructor's rollover.
function keyToDate(key) {
  var p = String(key || "").split("-")
  if (p.length !== 3) return null
  var y = Number(p[0])
  var m = Number(p[1])
  var d = Number(p[2])
  if (!isFinite(y) || !isFinite(m) || !isFinite(d)) return null
  var dt = new Date(y, m - 1, d)
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d)
    return null
  return dt
}

// True for real padded calendar days ("2026-08-19"). Rolled-over
// overflow ("2026-02-30", "2026-13-01") and garbage fail, so unpadded
// keys never mis-compare against padded ones downstream.
function isDayKey(key) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(key || ""))) return false
  var p = String(key).split("-")
  var y = Number(p[0])
  var m = Number(p[1])
  var d = Number(p[2])
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  var dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d
}

// True for real calendar months ("2026-08").
function isMonthKey(key) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(key || ""))
}

// Goal history: [{ day: "YYYY-MM-DD", hours }] recording every change.
// The goal counts from the day it is set; earlier days never show it,
// and each day keeps the goal it had (goals may differ day to day).
function parseGoalLog(value) {
  var out = []
  var raw = Array.isArray(value) ? value : []
  for (var i = 0; i < raw.length; i++) {
    var e = raw[i] || {}
    var day = String(e.day || "")
    var h = Math.floor(Number(e.hours))
    if (!isDayKey(day) || !isFinite(h) || h < 0 || h > 24) continue
    out.push({ day: day, hours: h })
  }
  // Latest entry wins per day, chronological order.
  var byDay = {}
  for (var j = 0; j < out.length; j++) byDay[out[j].day] = out[j].hours
  var days = Object.keys(byDay).sort()
  var clean = []
  for (var k = 0; k < days.length; k++) {
    clean.push({ day: days[k], hours: byDay[days[k]] })
  }
  return clean
}

// Hours in force on key: the latest entry on or before it, else 0 (off).
function goalForDay(log, key) {
  var k = String(key || "")
  var best = ""
  var hours = 0
  var list = Array.isArray(log) ? log : []
  for (var i = 0; i < list.length; i++) {
    var e = list[i] || {}
    var day = String(e.day || "")
    if (!isDayKey(day) || day > k) continue
    var h = Math.floor(Number(e.hours))
    if (!isFinite(h) || h < 0 || h > 24) continue
    if (day >= best) {
      best = day
      hours = h
    }
  }
  return hours
}

// Record a goal change made today: replaces today's entry when the goal
// already changed today, else appends. Bounded so restless toggling
// can't grow settings without limit.
var GOAL_LOG_MAX = 500
function logGoalChange(log, todayKey, hours) {
  var h = Math.floor(Number(hours))
  if (!isFinite(h) || h < 0 || h > 24) h = 0
  var tk = isDayKey(todayKey) ? String(todayKey) : ""
  var clean = []
  var base = parseGoalLog(log)
  for (var i = 0; i < base.length; i++) {
    if (base[i].day !== tk) clean.push(base[i])
  }
  if (tk) clean.push({ day: tk, hours: h })
  clean.sort(function (a, b) {
    return a.day < b.day ? -1 : 1
  })
  while (clean.length > GOAL_LOG_MAX) clean.shift()
  return clean
}

// Malformed history sections fall back to empty; arrays are rejected.
function isPlainObject(v) {
  return !!v && typeof v === "object" && !Array.isArray(v)
}

function sanitizeHistory(days, months, years) {
  var cleanDays = isPlainObject(days) ? days : {}
  var cleanMonths = isPlainObject(months) ? months : {}
  var rebuilt = false
  var out = {}
  for (var k in cleanDays) {
    if (!Object.prototype.hasOwnProperty.call(cleanDays, k)) continue
    // Malformed keys ("junk", "__proto__", unpadded dates) never survive
    // a load; downstream lexicographic compares assume real day keys.
    if (!isDayKey(k)) {
      rebuilt = true
      continue
    }
    var fixed = sanitizeDay(cleanDays[k])
    out[k] = fixed.day
    if (fixed.changed) rebuilt = true
  }
  var mout = {}
  for (var mk in cleanMonths) {
    if (!Object.prototype.hasOwnProperty.call(cleanMonths, mk)) continue
    if (!isMonthKey(mk)) {
      rebuilt = true
      continue
    }
    mout[mk] = cleanMonths[mk]
  }
  return {
    days: rebuilt ? out : cleanDays,
    months: rebuilt ? mout : cleanMonths,
    years: sanitizeYears(years),
  }
}

// Returns { day, changed }; unchanged days keep object identity.
// Span-less days never gain the key, so old history passes through.
function sanitizeDay(d) {
  if (!isPlainObject(d)) return { day: newDay(), changed: true }
  var total = Number(d.total) || 0
  if (!isFinite(total) || total < 0) total = 0
  var apps = isPlainObject(d.apps) ? d.apps : {}
  var cleanApps = {}
  var appsChanged = apps !== d.apps
  for (var app in apps) {
    if (!Object.prototype.hasOwnProperty.call(apps, app)) continue
    if (app === "__proto__") {
      appsChanged = true
      continue
    }
    var ms = Number(apps[app])
    if (isFinite(ms) && ms >= 0) cleanApps[app] = ms
    else appsChanged = true
  }
  var fixedSpans = sanitizeSpans(d.spans)
  if (total === d.total && !appsChanged && !fixedSpans.changed)
    return { day: d, changed: false }
  var out = { total: total, apps: cleanApps }
  if (fixedSpans.spans !== undefined) out.spans = fixedSpans.spans
  return { day: out, changed: true }
}

// The year archive maps "YYYY" to { "YYYY-MM-DD": ms }. Returns the input
// untouched when nothing is discarded so callers can detect malformed data
// by identity; rebuilds a clean object when entries are dropped.
function sanitizeYears(years) {
  if (!isPlainObject(years)) return {}
  var rebuilt = false
  var out = {}
  for (var yk in years) {
    if (!Object.prototype.hasOwnProperty.call(years, yk)) continue
    if (!/^\d{4}$/.test(String(yk)) || !isPlainObject(years[yk])) {
      rebuilt = true
      continue
    }
    var day = {}
    var dayChanged = false
    for (var dk in years[yk]) {
      if (!Object.prototype.hasOwnProperty.call(years[yk], dk)) continue
      // Day keys must be real dates of their own year; anything else
      // (including "__proto__") is discarded, never assigned.
      if (!isDayKey(dk) || String(dk).slice(0, 4) !== String(yk)) {
        dayChanged = true
        continue
      }
      var v = Number(years[yk][dk])
      if (isFinite(v) && v >= 0) day[dk] = v
      else dayChanged = true
    }
    if (dayChanged) rebuilt = true
    out[yk] = day
  }
  if (!rebuilt) return years
  return out
}

// The day object to render: live today when nothing is selected (or the
// selected key is today), otherwise the stored history day.
function dayFor(days, today, key, todayKey) {
  if (!key || key === todayKey) return today
  return days && days[key] ? days[key] : null
}

// Local-time calendar key, e.g. "2026-08-13". Anything without a real
// calendar date yields "" rather than throwing.
function dayKey(date) {
  if (!date || typeof date.getTime !== "function" || isNaN(date.getTime()))
    return ""
  return (
    date.getFullYear() +
    "-" +
    pad2(date.getMonth() + 1) +
    "-" +
    pad2(date.getDate())
  )
}

function newDay() {
  return { total: 0, apps: {} }
}

function pad2(n) {
  n = Math.max(0, Math.floor(Number(n) || 0))
  return n < 10 ? "0" + n : String(n)
}

// Compact human duration: "0m", "45s", "23m", "3h", "2h 14m".
// Non-finite input renders as zero rather than "Infinityh".
function fmt(ms) {
  ms = Number(ms)
  if (!isFinite(ms)) ms = 0
  ms = Math.max(0, Math.round(ms))
  if (ms <= 0) return "0m"
  if (ms < 60000) return Math.max(1, Math.round(ms / 1000)) + "s"
  var mins = Math.round(ms / 60000)
  if (mins < 60) return mins + "m"
  var h = Math.floor(mins / 60)
  var m = mins % 60
  return m === 0 ? h + "h" : h + "h " + m + "m"
}

// Whole-minute duration for compact lists: sub-minute values render as
// "0m" instead of seconds so small noise does not read like real usage.
function fmtMinutes(ms) {
  ms = Number(ms)
  if (!isFinite(ms)) ms = 0
  ms = Math.max(0, Math.round(ms))
  if (ms < 60000) return "0m"
  var mins = Math.round(ms / 60000)
  if (mins < 60) return mins + "m"
  var h = Math.floor(mins / 60)
  var m = mins % 60
  return m === 0 ? h + "h" : h + "h " + m + "m"
}

// Aligned duration for summary rows: "0h 00m", "9h 02m".
function fmtAligned(ms) {
  ms = Number(ms)
  if (!isFinite(ms)) ms = 0
  ms = Math.max(0, Math.round(ms))
  if (ms <= 0) return "0h 00m"
  if (ms < 60000) return "0h 00m"
  var mins = Math.round(ms / 60000)
  var h = Math.floor(mins / 60)
  var m = mins % 60
  return h + "h " + pad2(m) + "m"
}

function fmtDeltaAligned(ms) {
  return (ms < 0 ? "-" : "+") + " " + fmtAligned(Math.abs(ms))
}

function fmtDelta(ms) {
  return (ms < 0 ? "-" : "+") + " " + fmt(Math.abs(ms))
}

// Worded duration for the panel: "0 MINUTES", "12 MINUTES",
// "2 HOURS 14 MINUTES", "45 SECONDS".
function fmtWords(ms) {
  ms = Number(ms)
  if (!isFinite(ms)) ms = 0
  ms = Math.max(0, Math.round(ms))
  if (ms <= 0) return "0 MINUTES"
  if (ms < 60000) {
    var s = Math.max(1, Math.round(ms / 1000))
    return s + (s === 1 ? " SECOND" : " SECONDS")
  }
  var mins = Math.round(ms / 60000)
  if (mins < 60) return mins + (mins === 1 ? " MINUTE" : " MINUTES")
  var h = Math.floor(mins / 60)
  var m = mins % 60
  var part = h + (h === 1 ? " HOUR" : " HOURS")
  if (m > 0) part += " " + m + (m === 1 ? " MINUTE" : " MINUTES")
  return part
}

// Sorted per-app list for today: [{ app, ms, pct }], most-used first.
// Apps with under a minute of use are dropped so the panel only lists
// meaningful entries.
function appList(today) {
  var apps = today && today.apps ? today.apps : {}
  var total = today && today.total ? today.total : 0
  var out = []
  for (var app in apps) {
    if (!Object.prototype.hasOwnProperty.call(apps, app)) continue
    var ms = Number(apps[app]) || 0
    if (ms < 60000) continue
    out.push({
      app: app,
      ms: ms,
      pct: total > 0 ? Math.round((100 * ms) / total) : 0,
    })
  }
  out.sort(function (a, b) {
    return b.ms - a.ms
  })
  return out
}

// Expanded app list for the browser-expansion setting: per-site rows
// merged across browsers (all youtube.com time lands in one row no
// matter which browser played it) plus per-app rows for everything
// else, in the same shape as appList so the donut and legend agree.
// Site attribution rides on each span's source bucket: a browser keeps
// its total minus the site time recorded from it, so rows always sum
// to the day. Span-less days render exactly like appList; legacy spans
// without a source stay on the timeline but cannot split a bucket, so
// those rows conservatively show the whole browser total.
function expandedAppList(day) {
  var apps = day && day.apps && typeof day.apps === "object" ? day.apps : {}
  var total = day && day.total ? day.total : 0
  var spans = spanList(day)
  if (spans.length === 0) return appList(day)
  var siteMs = {}
  var siteFrom = {}
  for (var i = 0; i < spans.length; i++) {
    if (!isSpan(spans[i])) continue
    var ms = Number(spans[i].end) - Number(spans[i].start)
    var key = String(spans[i].app)
    if (!isSiteKey(key) || typeof spans[i].src !== "string" || !spans[i].src)
      continue
    siteMs[key] = (siteMs[key] || 0) + ms
    var from = siteFrom[key] || {}
    from[spans[i].src] = (from[spans[i].src] || 0) + ms
    siteFrom[key] = from
  }
  var out = []
  for (var site in siteMs) {
    if (!Object.prototype.hasOwnProperty.call(siteMs, site)) continue
    if (siteMs[site] < 60000) continue
    out.push({
      app: site,
      ms: siteMs[site],
      pct: total > 0 ? Math.round((100 * siteMs[site]) / total) : 0,
    })
  }
  for (var app in apps) {
    if (!Object.prototype.hasOwnProperty.call(apps, app)) continue
    var appMs = Number(apps[app]) || 0
    if (appMs <= 0) continue
    var rest = appMs
    if (isBrowserApp(app)) {
      var taken = 0
      for (var g in siteFrom) {
        if (!Object.prototype.hasOwnProperty.call(siteFrom, g)) continue
        taken += Number(siteFrom[g][app]) || 0
      }
      rest = Math.max(0, appMs - taken)
    }
    if (rest < 60000) continue
    out.push({
      app: app,
      ms: rest,
      pct: total > 0 ? Math.round((100 * rest) / total) : 0,
    })
  }
  out.sort(function (a, b) {
    return b.ms - a.ms
  })
  return out
}

// Tail folds into "Other" past maxSlices or below minPct. Both params are
// required: QML's JS engine has no default parameters.
var DONUT_MAX_SLICES = 6
var DONUT_MIN_PCT = 3
// Floor for the week bar-graph y-axis: sparse weeks stay legible by never
// squashing their axis below a 4-hour reference even when every day is small.
var TREND_REF_MS = 4 * 3600000
function groupedApps(apps, maxSlices, minPct) {
  var raw = Array.isArray(apps) ? apps : []
  // Malformed entries carry no time; skipping beats throwing.
  var list = []
  for (var k = 0; k < raw.length; k++) {
    if (raw[k] && typeof raw[k] === "object") list.push(raw[k])
  }
  var max = typeof maxSlices === "number" ? maxSlices : DONUT_MAX_SLICES
  var floor = typeof minPct === "number" ? minPct : DONUT_MIN_PCT
  var total = 0
  for (var j = 0; j < list.length; j++) {
    var each = Number(list[j].ms)
    total += isFinite(each) && each > 0 ? each : 0
  }
  var head = []
  var tailMs = 0
  for (var i = 0; i < list.length; i++) {
    var pct = total > 0 ? ((Number(list[i].ms) || 0) / total) * 100 : 0
    if (head.length < max - 1 && pct >= floor) {
      head.push(list[i])
    } else {
      tailMs += Number(list[i].ms) || 0
    }
  }
  if (tailMs > 0) {
    var other = {
      app: "Other",
      ms: tailMs,
      pct: total > 0 ? Math.round((100 * tailMs) / total) : 0,
    }
    head.push(other)
  }
  return head
}

// ---- App categories ------------------------------------------------------
// Five broad default buckets. Users can create more and reassign apps.
// Browsers keep one bucket (Web Browsing); per-site splits use site rules.
var DEFAULT_APP_CATEGORIES = [
  "Development",
  "Web Browsing",
  "Socials & Entertainment",
  "System & Utilities",
  "Other",
]
var APP_CATEGORIES = DEFAULT_APP_CATEGORIES.slice()

// Canonical browser keys keep one bucket via exact match; no per-site
// split, so no window-title rules (and no adult-site defaults) exist.
var BROWSER_CATEGORY_KEYS = {
  zen: true,
  firefox: true,
  "firefox-developer-edition": true,
  librewolf: true,
  waterfox: true,
  "tor-browser": true,
  "mullvad-browser": true,
  "google-chrome": true,
  "google-chrome-stable": true,
  "google-chrome-beta": true,
  chrome: true,
  chromium: true,
  "chromium-browser": true,
  brave: true,
  "brave-beta": true,
  "brave-nightly": true,
  vivaldi: true,
  "microsoft-edge": true,
  "edge-beta": true,
}

// First match wins, so specific buckets come before generic ones. Each
// pattern tests the raw, canonical and display names.
var CATEGORY_MATCHERS = [
  {
    category: "Socials & Entertainment",
    re: /steam|lutris|heroic|cartridges|minetest|minecraft|prismlauncher|multimc|pollymc|bottles|retroarch|dolphin[-_]emu|pcsx2|rpcs3|yuzu|ryujinx|suyu|\bitch\b|playonlinux|gzdoom|openmw|\bosu\b|epic|\bgog\b|roblox|chess|lichess/,
  },
  {
    category: "Socials & Entertainment",
    re: /spotify|feishin|tauon|nuclear|lollypop|rhythmbox|elisa|amberol|shortwave|podcasts|high-tide|cider|celluloid|totem|\bvlc\b|\bmpv\b|kodi|jellyfin|plex|stremio|freetube|netflix|hulu|disney|popcorntime|ncmpcpp|\bcmus\b|\bmoc\b|mocp|ytkew|parabolic|\bclapper\b|\bshowtime\b|\beog\b|loupe|eom|ristretto|youtube|youtu\.be|twitch|vimeo|dailymotion|hbo|\bmax\b|primevideo|tv\.apple|crunchyroll|peacock|paramount|soundcloud|bandcamp|deezer|tidal|pandora|audible|imdb|rottentomatoes|letterboxd|myanimelist|theverge|arstechnica|techcrunch/,
  },
  {
    category: "Socials & Entertainment",
    re: /reddit|instagram|facebook|tiktok|tumblr|pinterest|mastodon|misskey|lemmy|cawbird|whalebird|tootle|tokodon|twitter|pinafore|hyperspace|mammoth|icecubes|\belk\b|photon|linkedin|(?:^|[:/])x\.com|snapchat|bluesky|bsky/,
  },
  {
    category: "Socials & Entertainment",
    re: /discord|vesktop|slack|telegram|whatsapp|messenger|\bsignal\b|teams|thunderbird|evolution|geary|mailspring|outlook|protonmail|tutanota|\bemail\b|gmail|\bzoom\b|jitsi|\bmeet\b|element|nheko|cinny|hexchat|pidgin|weechat|irssi|senpai|webex|skype|fastmail|\bzulip\b|beeper|ferdium|rambox|caprine|simplex/,
  },
  {
    category: "Development",
    re: /vscode|vscodium|codium|cursor|windsurf|code-oss|code-insiders|neovim|\bnvim\b|\bvim\b|emacs|helix|\bzed\b|sublime|lapce|lite-xl|pulsar|gnome-builder|\bcode\b|jetbrains|\bidea\b|pycharm|webstorm|clion|phpstorm|rustrover|goland|rider|android-studio|docker|podman|postman|insomnia|bruno|hoppscotch|gitkraken|lazygit|\bgit\b|\bopencode\b|aider|kubectl|scc|tokei|meld|dbeaver|pgadmin|sqlitebrowser|beekeeper-studio|mongodb-compass|redisinsight|wireshark|github|gitlab|bitbucket|stackoverflow|stackexchange|linear|atlassian|jira|confluence|vercel|netlify|npmjs|\bnpm\b|cloudflare|cloud\.google|aws|azure|digitalocean|heroku|codepen|codesandbox|stackblitz|replit|readthedocs|pypi|hashnode|superuser|serverfault|askubuntu|gitbook|kubernetes|terraform|grafana|datadog|sentry|tailwind|bootstrap|react|vuejs|angular|svelte|nextjs|nuxt|django|flask|fastapi|python|crates|sourcegraph|stripe|twilio|openai|anthropic|huggingface|hackernews|ycombinator|lobsters|lobste\.rs|producthunt|indiehackers|crunchbase/,
  },
  {
    category: "System & Utilities",
    re: /nautilus|nemo|\bdolphin\b|thunar|pcmanfm|caja|konqueror|yazi|\blf\b|ranger|vifm|nnn|gnome-control-center|gnome-settings|\bsettings\b|systemsettings|gparted|gnome-disks|baobab|filelight|\bhtop\b|\bbtop\b|gnome-system-monitor|missioncenter|resources|pavucontrol|helvum|blueman|nm-connection-editor|rofi|wofi|ulauncher|albert|bitwarden|\b1password\b|keepassxc|keepass|flameshot|spectacle|fastfetch|neofetch|\bssh\b|mosh|tmux|\bscreen\b|\bbash\b|\bzsh\b|\bfish\b|\bdash\b|foot|alacritty|kitty|ghostty|wezterm|konsole|gnome-terminal|gnome-console|kgx|ptyxis|tilix|xfce4-terminal|termite|\bst\b|blackbox|warp|\bterminal\b|console|\bshell\b/,
  },
]

function sanitizeCustomCategories(value) {
  var out = []
  var seen = {}
  var list = Array.isArray(value) ? value : []
  for (var i = 0; i < list.length && out.length < 20; i++) {
    var item = list[i]
    var name =
      typeof item === "string"
        ? item.trim()
        : item && typeof item === "object" && typeof item.name === "string"
          ? item.name.trim()
          : ""
    if (!name) continue
    var key = name.toLowerCase()
    if (seen[key]) continue
    // Don't duplicate defaults.
    var dup = false
    for (var d = 0; d < DEFAULT_APP_CATEGORIES.length; d++) {
      if (DEFAULT_APP_CATEGORIES[d].toLowerCase() === key) {
        dup = true
        break
      }
    }
    if (dup) continue
    seen[key] = true
    out.push(name)
  }
  return out
}

function sanitizeCategoryColors(value, categories) {
  var out = {}
  if (!value || typeof value !== "object" || Array.isArray(value)) return out
  var names =
    Array.isArray(categories) && categories.length > 0
      ? categories
      : DEFAULT_APP_CATEGORIES
  var allowed = {}
  for (var i = 0; i < names.length; i++) {
    if (typeof names[i] === "string" && names[i])
      allowed[names[i].toLowerCase()] = names[i]
  }
  for (var k in value) {
    if (!Object.prototype.hasOwnProperty.call(k, value)) continue
    var key = String(k).toLowerCase()
    var name = allowed[key]
    var color = normalizeHex(value[k])
    if (name && color) out[name] = color
  }
  return out
}

function sanitizeHiddenCategories(value) {
  var out = []
  var list = Array.isArray(value) ? value : []
  for (var i = 0; i < list.length; i++) {
    var name = typeof list[i] === "string" ? list[i].trim() : ""
    if (!name) continue
    var isDefault = false
    for (var d = 0; d < DEFAULT_APP_CATEGORIES.length; d++) {
      if (DEFAULT_APP_CATEGORIES[d].toLowerCase() === name.toLowerCase()) {
        isDefault = true
        break
      }
    }
    if (isDefault && out.indexOf(name) === -1) out.push(name)
  }
  return out
}

function categoryNames(customCategories, hiddenCategories) {
  var custom = sanitizeCustomCategories(customCategories)
  var hidden = sanitizeHiddenCategories(hiddenCategories)
  var out = []
  for (var d = 0; d < DEFAULT_APP_CATEGORIES.length; d++) {
    var name = DEFAULT_APP_CATEGORIES[d]
    var isHidden = false
    for (var h = 0; h < hidden.length; h++) {
      if (hidden[h].toLowerCase() === name.toLowerCase()) {
        isHidden = true
        break
      }
    }
    if (!isHidden) out.push(name)
  }
  return out.concat(custom)
}

function hiddenCategoriesWith(value, name) {
  var list = sanitizeHiddenCategories(value)
  var n = String(name || "").trim()
  if (!n) return list
  for (var i = 0; i < list.length; i++)
    if (list[i].toLowerCase() === n.toLowerCase()) return list
  list.push(n)
  return sanitizeHiddenCategories(list)
}

function hiddenCategoriesWithout(value, name) {
  var list = sanitizeHiddenCategories(value)
  var key = String(name || "")
    .trim()
    .toLowerCase()
  var out = []
  for (var i = 0; i < list.length; i++)
    if (list[i].toLowerCase() !== key) out.push(list[i])
  return out
}

function sanitizeCategoryOverrides(value, categories) {
  var out = {}
  if (!value || typeof value !== "object" || Array.isArray(value)) return out
  var allowed = {}
  var names = Array.isArray(categories) ? categories : DEFAULT_APP_CATEGORIES
  for (var i = 0; i < names.length; i++) {
    if (typeof names[i] === "string" && names[i]) allowed[names[i]] = true
  }
  var keys = Object.keys(value)
  for (var k = 0; k < keys.length && Object.keys(out).length < 500; k++) {
    var app = keys[k]
    var cat = value[app]
    if (typeof app !== "string" || !app) continue
    if (typeof cat !== "string" || !allowed[cat]) continue
    out[app] = cat
  }
  return out
}

// One stable bucket per app name. User overrides win, then browsers
// match canonically, then built-in matchers. Unclassified sites stay
// Web Browsing, everything else lands in Other.
function appCategory(app, overrides) {
  if (!app) return "Other"
  var ov = overrides && typeof overrides === "object" ? overrides : null
  var raw = String(app)
  var canon = String(canonicalApp(app))
  if (ov) {
    var pick = ov[raw] !== undefined ? ov[raw] : ov[canon]
    if (typeof pick === "string" && pick) return pick
  }
  var site = isSiteKey(app)
  var canonLower = canon.toLowerCase()
  if (
    !site &&
    Object.prototype.hasOwnProperty.call(BROWSER_CATEGORY_KEYS, canonLower)
  )
    return "Web Browsing"
  var names = [
    raw.toLowerCase(),
    canonLower,
    String(displayName(app)).toLowerCase(),
  ]
  for (var m = 0; m < CATEGORY_MATCHERS.length; m++) {
    for (var n = 0; n < names.length; n++) {
      if (names[n] && CATEGORY_MATCHERS[m].re.test(names[n]))
        return CATEGORY_MATCHERS[m].category
    }
  }
  // Classified nowhere: sites fall back to general Web Browsing, real
  // apps to Other.
  return site ? "Web Browsing" : "Other"
}

// Deterministic color per category off the theme accent, so a category
// keeps its color no matter which others share the day. User-set colors win.
function categoryColor(category, accentHex, categories, categoryColors) {
  var custom =
    categoryColors && typeof categoryColors === "object" ? categoryColors : null
  if (
    custom &&
    typeof custom[category] === "string" &&
    isHexColor(custom[category])
  )
    return normalizeHex(custom[category])
  var names =
    Array.isArray(categories) && categories.length > 0
      ? categories
      : DEFAULT_APP_CATEGORIES
  var idx = names.indexOf(category)
  if (idx < 0) return accentHex
  var colors = sliceColors(names.length, accentHex)
  return colors[idx] || accentHex
}

// ---- Day spans (v2.0) ------------------------------------------------------
// Every credited focus chunk records { app, start, end } (epoch ms) on
// its day, so the timeline renders real 00:00–23:59 positions. Spans are
// detail like per-app totals: they age out with retention, never reach
// the archive, and only the user's own reset/wipe destroys them early.
// The spans key stays absent until the first span records, so old days
// and old code pass through untouched.
var MAX_DAY_SPANS = 3000

// Axis tick fractions for a session range: wide sessions take five
// ticks, narrow ones fewer, so minute labels never collide.
function axisFracs(rangeMs) {
  var r = Number(rangeMs)
  if (!(r > 0) || !isFinite(r)) return [0, 1]
  if (r >= 2 * 3600000) return [0, 0.25, 0.5, 0.75, 1]
  if (r >= 30 * 60000) return [0, 1 / 3, 2 / 3, 1]
  if (r >= 10 * 60000) return [0, 0.5, 1]
  return [0, 1]
}

function isSpan(s) {
  if (!s || typeof s !== "object") return false
  if (typeof s.app !== "string" || !s.app) return false
  var a = Number(s.start)
  var b = Number(s.end)
  return isFinite(a) && isFinite(b) && b > a
}

// Foreign sequences read fine by index but fail Array.isArray: the
// shell's C++ JsonAdapter hands back QVariant lists, not engine
// Arrays. Every span gate below went through Array.isArray, so each
// restart silently rebuilt recorded spans to [] and persisted the
// erasure. asSpanArray normalizes any list-like value into a fresh
// engine Array; anything without list shape yields [].
function asSpanArray(value) {
  if (Array.isArray(value)) return value
  if (!value || typeof value.length !== "number") return []
  var n = Math.floor(value.length)
  if (!(n >= 0) || !isFinite(n)) return []
  var out = []
  for (var i = 0; i < n; i++) out.push(value[i])
  return out
}

// Validated span list, or empty when the day carries none. Callers
// must use this (never day.spans directly) so span-less days just work
// and adapter sequences read like engine arrays.
function spanList(day) {
  if (!day) return []
  return asSpanArray(day.spans)
}

// Returns { spans, changed }; clean engine lists keep array identity,
// absent stays absent, foreign sequences normalize into engine arrays,
// anything else rebuilds normalized and capped.
function sanitizeSpans(value) {
  if (value === undefined) return { spans: undefined, changed: false }
  // Normalizing a foreign type always counts as a change, even when
  // every element validates: the caller must persist the engine array.
  var changed = !Array.isArray(value)
  var list = changed ? asSpanArray(value) : value
  var out = []
  for (var i = 0; i < list.length; i++) {
    var s = list[i]
    if (!isSpan(s)) {
      changed = true
      continue
    }
    if (out.length >= MAX_DAY_SPANS) {
      changed = true
      continue
    }
    var kept = {
      app: String(s.app),
      start: Number(s.start),
      end: Number(s.end),
    }
    if (typeof s.src === "string" && s.src) kept.src = s.src
    out.push(kept)
    if (
      out[out.length - 1].app !== s.app ||
      out[out.length - 1].start !== s.start ||
      out[out.length - 1].end !== s.end ||
      (kept.src || undefined) !== (s.src || undefined)
    )
      changed = true
  }
  if (!changed) return { spans: value, changed: false }
  return { spans: out, changed: true }
}

// Fresh day object with one span appended; contiguous tail spans coalesce
// before the cap so an ongoing session can continue without losing data.
// srcApp names the totals bucket the chunk was billed to, stored only
// when it differs from the span key: site spans remember their browser
// so the expanded list can split them back out exactly.
function appendSpan(day, app, start, end, srcApp) {
  var span = { app: String(app), start: Number(start), end: Number(end) }
  if (!day || !isSpan(span)) return day
  if (srcApp && String(srcApp) !== span.app) span.src = String(srcApp)
  var cur = spanList(day)
  var last = cur.length ? cur[cur.length - 1] : null
  if (
    last &&
    last.app === span.app &&
    (last.src || "") === (span.src || "") &&
    last.end === span.start
  ) {
    var merged = cur.slice()
    merged[merged.length - 1] = {
      app: last.app,
      start: last.start,
      end: span.end,
    }
    if (last.src) merged[merged.length - 1].src = last.src
    var continued = Object.assign({}, day)
    continued.spans = merged
    return continued
  }
  if (cur.length >= MAX_DAY_SPANS) return day
  var out = cur.slice()
  out.push(span)
  var next = Object.assign({}, day)
  next.spans = out
  return next
}

// Union of two span lists into one sorted, non-overlapping (per app
// and source bucket) list. Same-app spans that touch or overlap
// rejoin, but only within one source bucket: a youtube span from zen
// must never merge into one from firefox, or the expanded list could
// not split them back out. Different apps never merge, so every
// positive gap stays visible. Position-free, so a midnight flush is
// a midnight flush is idempotent and write-time tail coalescing can
// never strand post-save session growth span-less while its totals
// flush. Returns a fresh array; inputs pass through untouched.
function mergeSpans(a, b) {
  var all = []
  var lists = [a, b]
  for (var i = 0; i < lists.length; i++) {
    var list = asSpanArray(lists[i])
    for (var j = 0; j < list.length; j++) {
      if (isSpan(list[j])) {
        var span = {
          app: String(list[j].app),
          start: Number(list[j].start),
          end: Number(list[j].end),
        }
        if (typeof list[j].src === "string" && list[j].src)
          span.src = list[j].src
        all.push(span)
      }
    }
  }
  all.sort(function (x, y) {
    return x.start - y.start
  })
  var out = []
  for (var k = 0; k < all.length; k++) {
    var s = all[k]
    var last = out.length ? out[out.length - 1] : null
    if (
      last &&
      last.app === s.app &&
      (last.src || "") === (s.src || "") &&
      s.start <= last.end
    ) {
      if (Number(s.end) > last.end) last.end = Number(s.end)
    } else {
      out.push({ app: s.app, start: s.start, end: s.end })
      if (s.src) out[out.length - 1].src = s.src
    }
  }
  return out
}

// Split [start, end) at local midnights into per-day portions:
// [{ key, app, start, end }]. DST days split on the true wall-clock
// boundary like the totals do.
function splitSpan(app, start, end) {
  var out = []
  var name = String(app || "")
  var s = Number(start)
  var e = Number(end)
  if (!name || !isFinite(s) || !isFinite(e) || e <= s) return out
  var guard = 0
  while (s < e && guard < 370) {
    var d = new Date(s)
    var midnight = new Date(
      d.getFullYear(),
      d.getMonth(),
      d.getDate() + 1,
    ).getTime()
    var stop = Math.min(e, midnight)
    if (stop <= s) break
    var key = dayKey(d)
    if (key) out.push({ key: key, app: name, start: s, end: stop })
    s = stop
    guard++
  }
  return out
}

// Local-midnight bounds of a day key: { start, end }, or null when the
// key is not a real date.
function dayBounds(key) {
  var d = keyToDate(key)
  if (!d) return null
  return {
    start: d.getTime(),
    end: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(),
  }
}

// Full-day axis ticks, ending on "24:00" rather than wrapping to 00:00.
function dayAxis(bounds) {
  if (!bounds) return []
  var range = bounds.end - bounds.start
  var fracs = axisFracs(range)
  var axis = []
  for (var f = 0; f < fracs.length; f++) {
    axis.push({
      frac: fracs[f],
      label:
        fracs[f] === 1 ? "24:00" : fmtClock(bounds.start + fracs[f] * range),
    })
  }
  return axis
}

// One timeline derivation over a day's spans: { segments, categories,
// axis, sessionStart, sessionEnd, recordedMs, partial }. The track always
// spans the local day 00:00–24:00, so each bar sits at its real clock
// position and gaps stay honest; the axis ends on 24:00. Every recorded
// span renders as a tick or wider, and only truly contiguous same-app
// spans rejoin. Categories total the rendered time with stable
// per-category colors for the legend, each carrying its per-app rows
// (most-used first) for the collapsible legend. recordedMs and partial
// expose gaps against the day's total so legacy days with totals but no
// spans never look fully accounted for.
function daySpanView(
  day,
  key,
  accentHex,
  overrides,
  customCategories,
  categoryColors,
  hiddenCategories,
) {
  var catNames = categoryNames(customCategories, hiddenCategories)
  var ov = sanitizeCategoryOverrides(overrides, catNames)
  var catColors = sanitizeCategoryColors(categoryColors, catNames)
  var dayTotal = Number(day && day.total) || 0
  var bounds = dayBounds(key)
  var emptyCategories = []
  for (var ec = 0; ec < catNames.length; ec++) {
    emptyCategories.push({
      category: catNames[ec],
      ms: 0,
      color: categoryColor(catNames[ec], accentHex, catNames, catColors),
      apps: [],
    })
  }
  var empty = {
    segments: [],
    categories: emptyCategories,
    axis: dayAxis(bounds),
    sessionStart: 0,
    sessionEnd: 0,
    recordedMs: 0,
    partial: dayTotal > 0,
  }
  if (!bounds) return empty
  var dayStart = bounds.start
  var dayRange = bounds.end - dayStart
  var raw = spanList(day)
  var ordered = []
  for (var i = 0; i < raw.length; i++) {
    if (isSpan(raw[i])) ordered.push(raw[i])
  }
  ordered.sort(function (a, b) {
    return a.start - b.start
  })
  var merged = []
  for (var j = 0; j < ordered.length; j++) {
    var s = ordered[j]
    var last = merged.length ? merged[merged.length - 1] : null
    if (last && last.app === s.app && Number(s.start) <= last.end) {
      if (Number(s.end) > last.end) last.end = Number(s.end)
    } else {
      merged.push({ app: s.app, start: Number(s.start), end: Number(s.end) })
    }
  }
  var kept = []
  var recordedMs = 0
  for (var m = 0; m < merged.length; m++) {
    var span = merged[m]
    if (span.end <= dayStart || span.start >= bounds.end) continue
    recordedMs += span.end - span.start
    kept.push(span)
  }
  if (!kept.length) return empty
  var partial = dayTotal - recordedMs > 60000
  var sessionStart = kept[0].start
  var sessionEnd = kept[kept.length - 1].end
  var segments = []
  var totals = {}
  var appTotals = {}
  for (var k = 0; k < kept.length; k++) {
    var g = kept[k]
    var ms = g.end - g.start
    var category = appCategory(g.app, ov)
    totals[category] = (totals[category] || 0) + ms
    var perApp = appTotals[category]
    if (!perApp) {
      perApp = {}
      appTotals[category] = perApp
    }
    perApp[g.app] = (perApp[g.app] || 0) + ms
    segments.push({
      app: g.app,
      category: category,
      start: g.start,
      end: g.end,
      ms: ms,
      startFrac: Math.max(0, Math.min(1, (g.start - dayStart) / dayRange)),
      endFrac: Math.max(0, Math.min(1, (g.end - dayStart) / dayRange)),
      color: categoryColor(category, accentHex, catNames, catColors),
    })
  }
  var categories = []
  for (var c = 0; c < catNames.length; c++) {
    var name = catNames[c]
    var catMs = totals[name] || 0
    var apps = []
    var perApp = appTotals[name] || {}
    for (var app in perApp) {
      if (!Object.prototype.hasOwnProperty.call(perApp, app)) continue
      apps.push({ app: app, ms: perApp[app] })
    }
    apps.sort(function (a, b) {
      return b.ms - a.ms
    })
    categories.push({
      category: name,
      ms: catMs,
      color: categoryColor(name, accentHex, catNames, catColors),
      apps: apps,
    })
  }
  return {
    segments: segments,
    categories: categories,
    axis: empty.axis,
    sessionStart: sessionStart,
    sessionEnd: sessionEnd,
    recordedMs: recordedMs,
    partial: partial,
  }
}

// Experimental hourly rhythm over a day's spans: { hours, maxMs,
// totalMs, peakHour, longestBlock }. Every recorded millisecond lands in
// its local hour; spans crossing hour boundaries split proportionally.
// longestBlock is the longest continuous focused stretch (gaps <= 5 min).
function dayHourlyView(day, accentHex) {
  var empty = {
    hours: [],
    maxMs: 0,
    totalMs: 0,
    peakHour: -1,
    longestBlock: null,
  }
  var raw = spanList(day)
  var slots = []
  for (var h = 0; h < 24; h++) slots.push(0)
  var totalMs = 0
  var spans = []
  for (var i = 0; i < raw.length; i++) {
    if (!isSpan(raw[i])) continue
    var s = Number(raw[i].start)
    var e = Number(raw[i].end)
    if (e > s) spans.push({ start: s, end: e })
    var cursor = s
    var end = e
    var guard = 0
    while (cursor < end && guard < 48) {
      var d = new Date(cursor)
      var nextHour = new Date(
        d.getFullYear(),
        d.getMonth(),
        d.getDate(),
        d.getHours() + 1,
      ).getTime()
      var stop = Math.min(end, nextHour)
      if (stop <= cursor) break
      slots[d.getHours()] += stop - cursor
      totalMs += stop - cursor
      cursor = stop
      guard++
    }
  }
  if (!(totalMs > 0)) return empty
  var hours = []
  var maxMs = 0
  var peakHour = -1
  for (var k = 0; k < 24; k++) {
    if (slots[k] > maxMs) {
      maxMs = slots[k]
      peakHour = k
    }
    hours.push({ hour: k, ms: slots[k], color: accentHex })
  }

  // Longest continuous focused block (merge spans separated by <= 5 min).
  spans.sort(function (a, b) {
    return a.start - b.start
  })
  var longest = null
  var curStart = 0
  var curEnd = 0
  for (var j = 0; j < spans.length; j++) {
    var sp = spans[j]
    if (j === 0) {
      curStart = sp.start
      curEnd = sp.end
    } else if (sp.start <= curEnd + 5 * 60000) {
      if (sp.end > curEnd) curEnd = sp.end
    } else {
      if (!longest || curEnd - curStart > longest.ms)
        longest = { start: curStart, end: curEnd, ms: curEnd - curStart }
      curStart = sp.start
      curEnd = sp.end
    }
  }
  if (spans.length > 0 && (!longest || curEnd - curStart > longest.ms))
    longest = { start: curStart, end: curEnd, ms: curEnd - curStart }
  if (longest) {
    longest.label = fmtClock(longest.start) + "–" + fmtClock(longest.end)
  }

  return {
    hours: hours,
    maxMs: maxMs,
    totalMs: totalMs,
    peakHour: peakHour,
    longestBlock: longest,
  }
}

// Local "HH:MM" for an epoch timestamp; "" when unparseable.
function fmtClock(ms) {
  var d = new Date(Number(ms))
  if (isNaN(d.getTime())) return ""
  return pad2(d.getHours()) + ":" + pad2(d.getMinutes())
}

// One untracked-gap journal line, temporary diagnostic for classifying
// blank timeline stretches. App names scrub to a shell-safe alphabet
// so the writer can append with plain redirection; the line stays
// JSON-parseable for zero-tooling review.
function gapLine(at, kind, lastApp, nextApp, locked, screensaver, resolving) {
  var scrub = function (name) {
    return String(name || "").replace(/[^A-Za-z0-9._\-:]/g, "")
  }
  return JSON.stringify({
    at: Number(at) || 0,
    kind: String(kind || ""),
    lastApp: scrub(lastApp),
    nextApp: scrub(nextApp),
    locked: locked === true,
    screensaver: screensaver === true,
    resolving: resolving === true,
  })
}

// Day view: the apps donut or the 24h timeline. An explicit pick wins;
// otherwise the retired demo toggle still opts in, so the live setting
// enabled for it keeps working; everything else renders the donut.
function parseDayView(value, legacyHide) {
  var v = String(value || "")
  if (v === "timeline" || v === "apps") return v
  if (legacyHide === false || String(legacyHide || "") === "false")
    return "timeline"
  return "apps"
}

function totalFor(days, key) {
  var d = days && days[key]
  return d && d.total ? d.total : 0
}

function prevKey(key) {
  var d = keyToDate(key)
  if (!d) return ""
  d.setDate(d.getDate() - 1)
  return dayKey(d)
}

var WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
var MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

// Full date label for a dayKey, e.g. "Aug 15".
function formatDate(key) {
  var d = keyToDate(key)
  if (!d) return ""
  return MONTH_NAMES[d.getMonth()] + " " + d.getDate()
}

// Short weekday name for any key, e.g. "Mon".  Unlike relativeDayLabel
// this never returns "Today" or "Yesterday".
function weekdayLabel(key) {
  var d = keyToDate(key)
  if (!d) return ""
  return WEEKDAY_NAMES[d.getDay()]
}

// Weekday label for a dayKey relative to today: "Today", "Yesterday", or
// the short weekday name.

function relativeDayLabel(key, todayKey) {
  if (!key) return ""
  if (key === todayKey) return "Today"
  if (key === prevKey(todayKey)) return "Yesterday"
  return weekdayLabel(key)
}

// Last 7 day keys ending at todayKey, oldest first.
function weekKeys(todayKey) {
  if (!keyToDate(todayKey)) return []
  var keys = []
  var key = todayKey
  for (var i = 0; i < 7; i++) {
    keys.unshift(key)
    key = prevKey(key)
  }
  return keys
}

// Busiest day in the trailing 7 days: { key, total }.
function busiestWeekDay(days, todayKey) {
  var keys = weekKeys(todayKey)
  if (!keys.length) return { key: "", total: 0 }
  var best = { key: keys[keys.length - 1], total: 0 }
  for (var i = 0; i < keys.length; i++) {
    var total = totalFor(days, keys[i])
    if (total > best.total) best = { key: keys[i], total: total }
  }
  return best
}

// Trailing-7-day usage for the trend strip, oldest first. Each entry:
// { key, ms, label, isToday } where label is the consistent 3-letter
// weekday; today is told apart by its full-accent bar instead.
function weekTrend(days, todayKey) {
  var keys = weekKeys(todayKey)
  if (!keys.length) return []
  var out = []
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i]
    var d = keyToDate(key)
    out.push({
      key: key,
      ms: totalFor(days, key),
      label: d ? WEEKDAY_NAMES[d.getDay()] : "",
      isToday: key === todayKey,
    })
  }
  return out
}

// Total focused time across a weekTrend list.
function weekTotal(trend) {
  var total = 0
  var list = Array.isArray(trend) ? trend : []
  for (var i = 0; i < list.length; i++) {
    var entry = list[i] || {}
    var ms = Number(entry.ms)
    total += isFinite(ms) && ms > 0 ? ms : 0
  }
  return total
}

// True when the week at offset beats every older week in a monSunWeeks
// list (strictly: ties don't take the crown, and a lone week with no
// previous weeks has surpassed nothing).
function isRecordWeek(weeks, offset) {
  if (!weeks || offset < 0 || offset >= weeks.length) return false
  if (offset + 1 >= weeks.length) return false
  var mine = weekTotal(weeks[offset] ? weeks[offset].days : [])
  if (mine <= 0) return false
  for (var i = offset + 1; i < weeks.length; i++) {
    if (weekTotal(weeks[i] ? weeks[i].days : []) >= mine) return false
  }
  return true
}

// Offset of the unique-best week in a monSunWeeks list (newest first),
// or -1 when there is none: empty, all zero, or a tied top. Unlike
// isRecordWeek (which only looks at older weeks) this compares against
// every loaded week, so a paged-back best week still earns the crown.
function bestWeekOffset(weeks) {
  var list = Array.isArray(weeks) ? weeks : []
  var best = -1
  var bestMs = 0
  for (var i = 0; i < list.length; i++) {
    var ms = weekTotal(list[i] ? list[i].days : [])
    if (ms > bestMs) {
      bestMs = ms
      best = i
    } else if (ms > 0 && ms === bestMs) {
      best = -1
    }
  }
  return best
}

// Prune past keepDays (ISO keys compare lexicographically); unchanged
// input returns by identity. Absurd windows (Infinity) prune nothing
// instead of hanging the cutoff loop.
function pruneDays(days, todayKey, keepDays) {
  if (!days || !(keepDays >= 1) || !isFinite(keepDays)) return days
  var cutoff = todayKey
  for (var i = 1; i < keepDays; i++) cutoff = prevKey(cutoff)
  var out = {}
  var changed = false
  for (var k in days) {
    if (k >= cutoff) out[k] = days[k]
    else changed = true
  }
  return changed ? out : days
}

// Three insight rows [{ label, value, kind, dir }]; weekEndKey anchors
// the 7d row to the visible week.
function insights(day, days, todayKey, activeKey, weekEndKey) {
  var key = activeKey || todayKey
  var isToday = key === todayKey
  var dayLabel = isToday ? "" : " (" + weekdayLabel(key) + ")"
  var total = day && day.total ? day.total : 0

  var apps = appList(day)
  var topApp = apps.length ? apps[0] : null
  var topLabel = topApp
    ? displayName(topApp.app) + " \u00b7 " + fmtAligned(topApp.ms)
    : "\u2014"
  // Rows carry kind + dir so the panel renders meaning without parsing
  // label text: kind is "top" | "delta" | "busiest", dir is
  // "up" | "down" | "flat" for deltas and null otherwise.
  var list = [
    {
      label: isToday ? "Top app" : "Top app " + weekdayLabel(key),
      value: topLabel,
      kind: "top",
      dir: null,
    },
  ]

  var compareKey = prevKey(key)
  var compareTotal = totalFor(days, compareKey)
  var delta = total - compareTotal
  var compareLabel = compareTotal > 0 ? fmtDeltaAligned(delta) : "\u2014"
  var vsLabel = isToday ? "vs Yesterday" : "vs " + weekdayLabel(compareKey)
  list.push({
    label: vsLabel,
    value: compareLabel,
    kind: "delta",
    dir:
      compareTotal > 0
        ? delta > 0
          ? "up"
          : delta < 0
            ? "down"
            : "flat"
        : null,
  })

  var busiest = busiestWeekDay(days, weekEndKey || todayKey)
  var busiestLabel =
    busiest.total > 0
      ? weekdayLabel(busiest.key) + " \u00b7 " + fmtAligned(busiest.total)
      : "\u2014"
  list.push({
    label: "Busiest day (7d)",
    value: busiestLabel,
    kind: "busiest",
    dir: null,
  })

  return list
}

// ---- Donut chart helpers -----------------------------------------------

// #rrggbb -> { h: 0-360, s: 0-100, l: 0-100 }.
function hexToHsl(hex) {
  var m = /^#?([0-9a-fA-F]{6})$/.exec(
    String(hex || "").replace(/^\s+|\s+$/g, ""),
  )
  if (!m) return { h: 0, s: 0, l: 60 }
  var n = parseInt(m[1], 16)
  var r = ((n >> 16) & 255) / 255
  var g = ((n >> 8) & 255) / 255
  var b = (n & 255) / 255
  var max = Math.max(r, g, b)
  var min = Math.min(r, g, b)
  var h = 0
  var s = 0
  var l = (max + min) / 2
  if (max !== min) {
    var d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
  }
  return { h: h, s: s * 100, l: l * 100 }
}

// { h: 0-360, s: 0-100, l: 0-100 } -> #rrggbb.
function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360
  s /= 100
  l /= 100
  var c = (1 - Math.abs(2 * l - 1)) * s
  var x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  var m = l - c / 2
  var r = 0
  var g = 0
  var b = 0
  if (h < 60) {
    r = c
    g = x
  } else if (h < 120) {
    r = x
    g = c
  } else if (h < 180) {
    g = c
    b = x
  } else if (h < 240) {
    g = x
    b = c
  } else if (h < 300) {
    r = x
    b = c
  } else {
    r = c
    b = x
  }
  function ch(v) {
    var t = Math.max(0, Math.min(255, Math.round((v + m) * 255)))
    return (t < 16 ? "0" : "") + t.toString(16)
  }
  return "#" + ch(r) + ch(g) + ch(b)
}

// Per-app hues rotate off the accent; grayscale accents use a lightness ramp.
function sliceColors(count, accentHex) {
  var base = hexToHsl(accentHex)
  var GRAY_RAMP = [50, 70, 32, 82, 40, 62, 28, 76]
  var out = []
  for (var i = 0; i < count; i++) {
    var h = base.h + i * 38
    var l = base.l
    if (base.s < 12) {
      l = GRAY_RAMP[i % GRAY_RAMP.length]
    } else if (i % 2 === 1) {
      l = Math.max(32, Math.min(80, base.l - 14))
    }
    out.push(hslToHex(h, base.s, l))
  }
  return out
}

// Insight glyph colors track the theme; down is fixed at hue 155
// (the shell exposes no green role).
function insightColors(accentHex, urgentHex) {
  var base = hexToHsl(accentHex)
  var upHsl = hexToHsl(urgentHex)
  var vivid = base.s < 12 ? 55 : base.s
  var level = Math.max(32, Math.min(78, base.l))
  return {
    star: hslToHex(base.h, base.s, base.l),
    up: hslToHex(upHsl.h, upHsl.s, upHsl.l),
    down: hslToHex(155, vivid, level),
    busiest: hslToHex(base.h + 80, vivid, level),
  }
}

// Donut segments for a sorted app list: [{ app, ms, pct, startAngle,
// sweepAngle }]. Angles start at 12 o'clock (sweep 0 = -90deg) and go
// clockwise; a small gap separates slices. A single app owns the full circle.
var ARC_GAP_DEG = 1.5
function arcSegments(apps) {
  var raw = Array.isArray(apps) ? apps : []
  var list = []
  for (var k = 0; k < raw.length; k++) {
    if (raw[k] && typeof raw[k] === "object") list.push(raw[k])
  }
  var total = 0
  for (var i = 0; i < list.length; i++) {
    var each = Number(list[i].ms)
    total += isFinite(each) && each > 0 ? each : 0
  }
  var gap = list.length > 1 ? ARC_GAP_DEG : 0
  var angle = -90
  var out = []
  for (var j = 0; j < list.length; j++) {
    var frac = total > 0 ? (Number(list[j].ms) || 0) / total : 0
    var sweep = Math.max(0, frac * 360 - gap)
    out.push({
      app: list[j].app,
      ms: list[j].ms,
      pct: list[j].pct,
      startAngle: angle,
      sweepAngle: sweep,
    })
    angle += frac * 360
  }
  return out
}

// ---- Scrollable Mon-Sun bar graph helpers --------------------------------

// Returns the Monday of the ISO week containing `key`.
function weekStartMonday(key) {
  var d = keyToDate(key)
  if (!d) return ""
  var day = d.getDay()
  var diff = (day === 0 ? -6 : 1) - day
  d.setDate(d.getDate() + diff)
  return dayKey(d)
}

// ISO-8601 week number (Mon=1 .. Sun=7 weeks, W1 holds the first Thursday).
// Returns 0 for input that does not parse as a YYYY-MM-DD key.
function isoWeekNumber(key) {
  var d = keyToDate(key)
  if (!d) return 0
  // Shift to the week's Thursday: ISO years are identified by that day.
  var target = new Date(d.valueOf())
  target.setDate(target.getDate() - ((d.getDay() + 6) % 7) + 3)
  // The Thursday of the week containing Jan 4 is always in ISO week 1.
  var firstThursday = new Date(target.getFullYear(), 0, 4)
  firstThursday.setDate(
    firstThursday.getDate() - ((firstThursday.getDay() + 6) % 7) + 3,
  )
  return 1 + Math.round((target - firstThursday) / (7 * 86400000))
}

// Oldest year that has any recorded data (daily keys or monthly rollups).
// Falls back to the current year so navigation stays put on empty history.
function firstDataYear(days, months, years) {
  var min = 0
  function scan(key) {
    var y = Number(String(key).split("-")[0])
    if (y > 2000 && y < 2200 && (min === 0 || y < min)) min = y
  }
  for (var dk in days) {
    if (Object.prototype.hasOwnProperty.call(days, dk)) scan(dk)
  }
  for (var mk in months) {
    if (Object.prototype.hasOwnProperty.call(months, mk)) scan(mk)
  }
  for (var yk in years || {}) {
    if (Object.prototype.hasOwnProperty.call(years, yk)) scan(yk)
  }
  return min || new Date().getFullYear()
}

// Milliseconds from nowMs until the next full hour boundary. Used to turn
// the hero hourglass exactly on the hour. Falls back to one minute for
// input that does not parse as a timestamp.
function msUntilNextHour(nowMs) {
  var d = new Date(Number(nowMs))
  if (isNaN(d.getTime())) return 60000
  return (
    (3600 - d.getMinutes() * 60 - d.getSeconds()) * 1000 - d.getMilliseconds()
  )
}

// Mon-Sun weeks, newest first: { month, days: [{ key, ms, label, flags }] }.
// Mon = 0, Sun = 6; future days render as stubs. Absurd counts prune to
// nothing instead of hanging the generator.
function monSunWeeks(days, todayKey, weekCount) {
  var count = Math.floor(Number(weekCount))
  if (!todayKey || !(count >= 1) || !isFinite(count)) return []
  var weeks = []
  var monStart = weekStartMonday(todayKey)
  if (!monStart) return []
  for (var w = 0; w < count; w++) {
    var weekDays = []
    var monthCounts = {}
    for (var di = 0; di < 7; di++) {
      var dParts = String(monStart).split("-")
      var dObj = new Date(
        Number(dParts[0]),
        Number(dParts[1]) - 1,
        Number(dParts[2]) + di,
      )
      var dk = dayKey(dObj)
      var isFuture = dk > todayKey
      var ms = isFuture ? 0 : totalFor(days, dk)
      if (!isFuture) {
        var m = MONTH_NAMES[dObj.getMonth()]
        monthCounts[m] = (monthCounts[m] || 0) + 1
      }
      weekDays.push({
        key: dk,
        ms: ms,
        label: WEEKDAY_NAMES[dObj.getDay()],
        isEmpty: ms <= 0 && !isFuture,
        isFuture: isFuture,
        isToday: dk === todayKey,
      })
    }
    var month = ""
    var bestCount = 0
    for (var mKey in monthCounts) {
      if (monthCounts[mKey] > bestCount) {
        bestCount = monthCounts[mKey]
        month = mKey
      }
    }
    weeks.push({ month: month, days: weekDays })
    // Next week: go back 7 days from this Monday.
    var mParts = String(monStart).split("-")
    var mObj = new Date(
      Number(mParts[0]),
      Number(mParts[1]) - 1,
      Number(mParts[2]) - 7,
    )
    monStart = dayKey(mObj)
  }
  return weeks
}

// Week header label, e.g. "Aug 17 – 23, 2026 · W34"; "" when malformed.
function weekRangeLabel(week) {
  var days = week && week.days ? week.days : week
  if (!days || days.length !== 7) return ""
  var startKey = days[0] && days[0].key ? String(days[0].key) : ""
  var endKey = days[6] && days[6].key ? String(days[6].key) : ""
  if (!keyToDate(startKey) || !keyToDate(endKey)) return ""
  var sp = startKey.split("-")
  var ep = endKey.split("-")
  if (sp.length !== 3 || ep.length !== 3) return ""
  var sy = Number(sp[0])
  var sm = Number(sp[1]) - 1
  var sd = Number(sp[2])
  var ey = Number(ep[0])
  var em = Number(ep[1]) - 1
  var ed = Number(ep[2])
  var sDate = new Date(sy, sm, sd)
  var eDate = new Date(ey, em, ed)
  if (isNaN(sDate.getTime()) || isNaN(eDate.getTime())) return ""
  var range = ""
  if (sy === ey && sm === em) {
    range =
      MONTH_NAMES[sm] +
      " " +
      sDate.getDate() +
      " – " +
      eDate.getDate() +
      ", " +
      sy
  } else if (sy === ey) {
    range =
      MONTH_NAMES[sm] +
      " " +
      sDate.getDate() +
      " – " +
      MONTH_NAMES[em] +
      " " +
      eDate.getDate() +
      ", " +
      sy
  } else {
    // Cross-year weeks keep both years, abbreviated to two digits.
    range =
      MONTH_NAMES[sm] +
      " " +
      sDate.getDate() +
      ", " +
      String(sy).slice(-2) +
      " – " +
      MONTH_NAMES[em] +
      " " +
      eDate.getDate() +
      ", " +
      String(ey).slice(-2)
  }
  // Every day in a Mon–Sun week shares the ISO week number; Thursday is the
  // ISO reference day, with Monday as fallback.
  var refKey = days[3] && days[3].key ? String(days[3].key) : startKey
  var weekNo = isoWeekNumber(refKey)
  if (!weekNo) weekNo = isoWeekNumber(startKey)
  if (!weekNo) return ""
  return range + " · W" + weekNo
}

// Max ms across all days in a monSunWeeks result for consistent bar scaling.
function scrollableTrendMax(weeks) {
  var max = 0
  var list = Array.isArray(weeks) ? weeks : []
  for (var i = 0; i < list.length; i++) {
    var days = (list[i] && list[i].days) || []
    for (var j = 0; j < days.length; j++) {
      var day = days[j] || {}
      var ms = Number(day.ms)
      if (isFinite(ms) && ms > max) max = ms
    }
  }
  return max
}

// One week-trend derivation: { weeks, week, max, totalMs, isRecord,
// hasPrev, weekEndKey }; null week when offset is out of range.
function weekView(days, todayKey, weekCount, offset) {
  var weeks = monSunWeeks(days, todayKey, weekCount)
  var empty = {
    weeks: weeks,
    week: null,
    max: 0,
    totalMs: 0,
    isRecord: false,
    hasPrev: false,
    weekEndKey: "",
  }
  if (!(offset >= 0) || offset !== Math.floor(offset) || offset >= weeks.length)
    return empty
  var week = weeks[offset]
  var wdays = week && week.days ? week.days : []
  var max = 0
  var i
  for (i = 0; i < wdays.length; i++) {
    var ms = Number(wdays[i].ms) || 0
    if (ms > max) max = ms
  }
  var hasPrev = false
  for (i = offset + 1; i < weeks.length; i++) {
    var prev = weeks[i] && weeks[i].days ? weeks[i].days : []
    for (var j = 0; j < prev.length; j++) {
      if ((Number(prev[j].ms) || 0) > 0) {
        hasPrev = true
        break
      }
    }
    if (hasPrev) break
  }
  // Weeks holding any tracked time; the trophy needs at least two.
  var dataWeeks = 0
  for (i = 0; i < weeks.length; i++) {
    var scanned = weeks[i] && weeks[i].days ? weeks[i].days : []
    for (var s = 0; s < scanned.length; s++) {
      if ((Number(scanned[s].ms) || 0) > 0) {
        dataWeeks++
        break
      }
    }
  }
  return {
    weeks: weeks,
    week: week,
    max: max,
    totalMs: weekTotal(wdays),
    // The Busiest Week Trophy follows the viewed week at any page: unique best across
    // the whole loaded window, not just "current week beats older weeks".
    // It needs two weeks of tracked data: a lone first week crowns nothing.
    isRecord: offset === bestWeekOffset(weeks) && dataWeeks >= 2,
    hasPrev: hasPrev,
    weekEndKey: wdays.length === 7 ? String(wdays[6].key || "") : "",
  }
}

// Axis ticks anchor to the same max the bars scale against.
function weekAxisTicks(weekMax) {
  var max = Number(weekMax)
  if (weekMax === null || weekMax === "" || !(max >= 0) || !isFinite(max))
    return []
  var ref = Math.max(max, TREND_REF_MS)
  // The mid gridline label renders as whole hours, so the tick sits on a
  // whole hour too — never 2.5h with a "3h" label.
  var half = Math.round(ref / 2 / 3600000) * 3600000
  return [0, half, ref]
}

// Tick labels render whole hours; exact values live in tooltips.
function fmtWholeHours(ms) {
  ms = Number(ms)
  if (!isFinite(ms)) ms = 0
  ms = Math.max(0, ms)
  return Math.round(ms / 3600000) + "h"
}

// ---- Calendar view helpers -----------------------------------------------

// 12 monthly totals merging raw days, month lumps and archive.
function numMs(v) {
  var n = Number(v)
  return isFinite(n) && n > 0 ? n : 0
}

// Merge the three disjoint stores into { monthMs, dayTotals }.
function mergeYear(days, months, years, year, todayKey) {
  var y = Number(year)
  // Future dates (beyond todayKey) are excluded everywhere, not just from
  // dayTotals: month totals, the year total and the retro cards must agree.
  var tk = String(todayKey || "")
  var monthMs = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  var dayMs = {}
  function addDay(key, ms) {
    var k = String(key)
    if (tk && k > tk) return
    // Phantom dates ("2026-02-29") must not inflate month totals they
    // can never appear in as day entries.
    if (!isDayKey(k)) return
    var p = k.split("-")
    if (p.length !== 3 || Number(p[0]) !== y) return
    var m = Number(p[1]) - 1
    if (m < 0 || m > 11) return
    var v = numMs(ms)
    if (v <= 0) return
    monthMs[m] += v
    dayMs[k] = (dayMs[k] || 0) + v
  }
  for (var dk in days) {
    if (!Object.prototype.hasOwnProperty.call(days, dk)) continue
    var d = days[dk]
    if (d) addDay(dk, d.total)
  }
  for (var mk in months) {
    if (!Object.prototype.hasOwnProperty.call(months, mk)) continue
    // Month lumps use the same beyond-todayKey cutoff as days: "YYYY-MM"
    // keys compare lexicographically, so a lump from a clock jump forward
    // (e.g. Dec while today is Aug) can't inflate the year total and the
    // month bars while dayTotals stays empty.
    if (tk && String(mk) > tk.slice(0, 7)) continue
    var mParts = String(mk).split("-")
    if (mParts.length !== 2 || Number(mParts[0]) !== y) continue
    var mi = Number(mParts[1]) - 1
    if (mi >= 0 && mi <= 11) monthMs[mi] += numMs(months[mk])
  }
  var arch = years && years[y] ? years[y] : {}
  for (var ak in arch) {
    if (!Object.prototype.hasOwnProperty.call(arch, ak)) continue
    addDay(ak, arch[ak])
  }
  var out = []
  for (var m = 0; m < 12; m++) {
    var dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
    for (var dd = 1; dd <= dim; dd++) {
      var key = y + "-" + pad2(m + 1) + "-" + pad2(dd)
      if (tk && key > tk) continue
      if (dayMs[key] > 0) out.push({ date: key, ms: dayMs[key] })
    }
  }
  return { monthMs: monthMs, dayTotals: out }
}

// One derived view of a year for every reader: { total, months, dayTotals }.
// monthlyTotals/yearTotal/yearDayTotals are thin views over it, and yearFacts
// consumes it directly, so all of them share one merge.
function yearSummary(days, months, years, year, todayKey) {
  var merged = mergeYear(days, months, years, year, todayKey)
  var mArr = []
  var total = 0
  for (var m = 0; m < 12; m++) {
    mArr.push({
      month: m,
      label: MONTH_NAMES[m],
      ms: merged.monthMs[m],
      hours: Math.round(merged.monthMs[m] / 3600000) + "h",
    })
    total += merged.monthMs[m]
  }
  return { total: total, months: mArr, dayTotals: merged.dayTotals }
}

function monthlyTotals(days, months, year, years, todayKey) {
  return yearSummary(days, months, years, year, todayKey).months
}

// Total ms for all days in a given year. A thin view over yearSummary.
function yearTotal(days, months, year, years, todayKey) {
  return yearSummary(days, months, years, year, todayKey).total
}

// Per-day archive keeping retro facts past the raw-detail window.
var YEAR_HOURS = 8760
var YEAR_HOURS_LEAP = 8784
var MIN_ACTIVE_DAY_MS = 60 * 1000

// Days with data in one year-month of a yearDayTotals list.
function monthCoverage(dayTotals, year, month) {
  var n = 0
  var list = Array.isArray(dayTotals) ? dayTotals : []
  for (var i = 0; i < list.length; i++) {
    var entry = list[i] || {}
    var p = String(entry.date).split("-")
    if (Number(p[0]) === year && Number(p[1]) - 1 === month) n++
  }
  return n
}

function yearHours(year) {
  var y = Number(year)
  if (y % 4 !== 0) return YEAR_HOURS
  if (y % 100 !== 0) return YEAR_HOURS_LEAP
  return y % 400 === 0 ? YEAR_HOURS_LEAP : YEAR_HOURS
}

// Whole percent with one decimal, trailing ".0" trimmed: "4.1%", "8.9%".
// A non-positive divisor yields "0%" instead of "Infinity%".
function pctStr(ms, divisorMs) {
  if (!(divisorMs > 0)) return "0%"
  var v = Math.round((Number(ms) / divisorMs) * 1000) / 10
  return String(v).replace(/\.0$/, "") + "%"
}

// Millisecond epoch (UTC) for a "YYYY-MM-DD" key.
function dayMsUtc(key) {
  var p = String(key).split("-")
  return Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]))
}

// Unions the per-day archive with still-tracked raw days for the whole
// calendar year, ascending, future dates (beyond todayKey) excluded.
// A thin view over yearSummary.
function yearDayTotals(years, days, year, todayKey) {
  return yearSummary(days, {}, years, year, todayKey).dayTotals
}

// Number of active days (at or above minMs) in a dayTotals list.
function activeDayCount(dayTotals, minMs) {
  var n = 0
  var list = Array.isArray(dayTotals) ? dayTotals : []
  for (var i = 0; i < list.length; i++) {
    var ms = list[i] ? Number(list[i].ms) : NaN
    if (isFinite(ms) && ms >= minMs) n++
  }
  return n
}

// Longest and trailing streaks over an ascending dayTotals list. Consecutive
// means back-to-back calendar days (UTC), so month and year bounds chain.
function streakStats(dayTotals) {
  var longest = 0
  var longestEnd = ""
  var lastActive = ""
  var current = 0
  var run = 0
  var prevMs = null
  var list = Array.isArray(dayTotals) ? dayTotals : []
  for (var i = 0; i < list.length; i++) {
    var entry = list[i] || {}
    var t = dayMsUtc(entry.date)
    if (!isFinite(t)) continue
    run = prevMs !== null && t - prevMs === 86400000 ? run + 1 : 1
    if (run > longest) {
      longest = run
      longestEnd = String(dayTotals[i].date)
    }
    current = run
    lastActive = String(dayTotals[i].date)
    prevMs = t
  }
  return {
    longest: longest,
    longestEnd: longestEnd,
    current: current,
    lastActive: lastActive,
  }
}

// Longest offline gap between tracked days: { days, end } where end is the
// return date. Single missed days don't count as a break. Null when fewer
// than two days are on record.
function longestBreak(dayTotals) {
  if (!Array.isArray(dayTotals) || dayTotals.length < 2) return null
  var best = null
  for (var i = 1; i < dayTotals.length; i++) {
    var cur = dayTotals[i] || {}
    var prev = dayTotals[i - 1] || {}
    var gap =
      Math.round(
        (dayMsUtc(String(cur.date)) - dayMsUtc(String(prev.date))) / 86400000,
      ) - 1
    if (gap >= 2 && (!best || gap > best.days))
      best = { days: gap, end: String(cur.date) }
  }
  return best
}

// Weekday number for a day key: Monday 1 through Sunday 7, matching
// the trend's left-to-right day columns. Zero when unparseable.
// Preferred over Repeater index, which misreads inside delegates that
// declare required modelData.
function weekdayNumber(key) {
  var d = keyToDate(key)
  if (!d) return 0
  return ((d.getDay() + 6) % 7) + 1
}

// Monday key of the Mon–Sun week a "YYYY-MM-DD" date belongs to (local
// days, same week definition as the trend graph).
function mondayKey(key) {
  var dt = keyToDate(key)
  if (!dt) return ""
  var mon = new Date(
    dt.getFullYear(),
    dt.getMonth(),
    dt.getDate() - ((dt.getDay() + 6) % 7),
  )
  return (
    mon.getFullYear() +
    "-" +
    pad2(mon.getMonth() + 1) +
    "-" +
    pad2(mon.getDate())
  )
}

// Peak Mon–Sun week: { start, end, ms } with Monday/Sunday keys. Days group
// into their real weeks, so a hot Sunday can't drag six quiet days into a
// fake rolling crown. Null without data; earliest week wins ties.
function busiestSpan(dayTotals) {
  if (!Array.isArray(dayTotals) || dayTotals.length === 0) return null
  var sums = {}
  for (var i = 0; i < dayTotals.length; i++) {
    var entry = dayTotals[i] || {}
    var ms = Number(entry.ms) || 0
    if (ms <= 0) continue
    var mon = mondayKey(String(entry.date))
    if (!mon) continue
    sums[mon] = (sums[mon] || 0) + ms
  }
  var best = null
  for (var k in sums) {
    if (!Object.prototype.hasOwnProperty.call(sums, k)) continue
    if (!best || sums[k] > best.ms) {
      var p = String(k).split("-")
      var end = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + 6)
      best = {
        start: k,
        end:
          end.getFullYear() +
          "-" +
          pad2(end.getMonth() + 1) +
          "-" +
          pad2(end.getDate()),
        ms: sums[k],
      }
    }
  }
  return best
}

// Busiest weekday and the share of total ms landing Monday-Friday.
function weekdayPattern(dayTotals, totalMs) {
  var sums = [0, 0, 0, 0, 0, 0, 0]
  var wdSum = 0
  var list = Array.isArray(dayTotals) ? dayTotals : []
  for (var i = 0; i < list.length; i++) {
    var item = list[i] || {}
    var p = String(item.date).split("-")
    var day = new Date(
      Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])),
    ).getUTCDay()
    var each = Number(item.ms) || 0
    if (each <= 0) continue
    sums[day] += each
    if (day >= 1 && day <= 5) wdSum += each
  }
  var topI = 0
  for (var w = 1; w < 7; w++) if (sums[w] > sums[topI]) topI = w
  return {
    top: WEEKDAY_NAMES[topI],
    weekdayPct: totalMs > 0 ? Math.round((wdSum / totalMs) * 100) : 0,
  }
}

// Honest "active on N of D days" denominator: the calendar span from the
// first recorded day to today for the ongoing year, the full year otherwise.
function trackedDays(dayTotals, year, todayKey) {
  var thisYear = todayKey ? Number(String(todayKey).split("-")[0]) : NaN
  // A malformed todayKey parses to NaN, which never equals the year:
  // without the finiteness check every corrupt call would claim a full
  // past year. Unknown today falls through to the span math, which
  // yields 0 for the same reason.
  if (isFinite(thisYear) && Number(year) !== thisYear)
    return Math.round(
      (Date.UTC(Number(year) + 1, 0, 1) - Date.UTC(Number(year), 0, 1)) /
        86400000,
    )
  if (!Array.isArray(dayTotals) || dayTotals.length === 0) return 0
  var first = ""
  for (var i = 0; i < dayTotals.length; i++) {
    var cand = String((dayTotals[i] || {}).date)
    if (isFinite(dayMsUtc(cand))) {
      first = cand
      break
    }
  }
  if (!first) return 0
  // A malformed todayKey yields a NaN span; never render "of NaN days".
  var span =
    Math.round((dayMsUtc(String(todayKey)) - dayMsUtc(first)) / 86400000) + 1
  return isFinite(span) && span > 0 ? span : 0
}

// Rolls days dropped by the retention window into the perpetual per-day
// archive. Only the total survives — the app breakdown never leaves the
// 365-day detail window.
function rollupArchive(years, prunedDays) {
  if (!prunedDays) return years || {}
  var out = Object.assign({}, years || {})
  for (var dk in prunedDays) {
    if (!Object.prototype.hasOwnProperty.call(prunedDays, dk)) continue
    // Only real day keys roll up; anything else (including "__proto__")
    // would corrupt the archive object.
    if (!isDayKey(dk)) continue
    var d = prunedDays[dk]
    // String totals (from corrupt history) must archive as numbers.
    var total = numMs(d && d.total)
    if (total <= 0) continue
    var parts = String(dk).split("-")
    if (parts.length !== 3) continue
    var yearObj = out[parts[0]] ? Object.assign({}, out[parts[0]]) : {}
    yearObj[dk] = total
    out[parts[0]] = yearObj
  }
  return out
}

// Prune old days into the archive; unchanged inputs return by identity.
// The archive grows forever, so every recorded year keeps its day totals,
// month bars, year total and insights.
function applyRetention(days, years, todayKey, keepDays) {
  var kept = pruneDays(days, todayKey, keepDays)
  if (kept === days) return { days: days, years: years, pruned: false }
  var pruned = {}
  for (var k in days) {
    if (
      Object.prototype.hasOwnProperty.call(days, k) &&
      !Object.prototype.hasOwnProperty.call(kept, k)
    )
      pruned[k] = days[k]
  }
  return {
    days: kept,
    years: rollupArchive(years, pruned),
    pruned: true,
  }
}

// Yearly retro cards [{ glyph, label, value, sub, color }]; day-scale
// cards need per-day coverage, months-only years get the trio.
function yearFacts(days, months, years, year, todayKey, accentHex) {
  // Normalize once: downstream strict compares (coverage) must not
  // treat "2026" as a different year from 2026.
  year = Number(year)
  return yearFactsFromSummary(
    yearSummary(days, months, years, year, todayKey),
    year,
    todayKey,
    accentHex,
  )
}

// Retro cards from an already-merged yearSummary. Lets readers that
// already paid for the merge (like yearView) share it instead of each
// merging the three stores again.
function yearFactsFromSummary(summary, year, todayKey, accentHex) {
  if (!summary || typeof summary !== "object") return []
  var total = summary.total
  if (total <= 0) return []
  var mArr = summary.months
  var totalH = Math.round(total / 3600000)
  var out = []

  var dayTotals = summary.dayTotals

  var top = []
  for (var i = 0; i < mArr.length; i++) {
    if (mArr[i].ms <= 0) continue
    top.push(mArr[i])
  }
  top.sort(function (a, b) {
    return b.ms - a.ms
  })

  // The quietest tracked month is the recharge, no coverage gate: even
  // a brand-new month takes the crown when it is all there is.
  var quietest = null
  for (var q = 0; q < top.length; q++) {
    if (!quietest || top[q].ms < quietest.ms) quietest = top[q]
  }

  out.push({
    glyph: "\uF017",
    label: "SCREEN SHARE",
    value:
      totalH +
      "h on screens \u00b7 " +
      pctStr(total, yearHours(year) * 3600000) +
      " of " +
      year,
    sub: "The year's best-selling series. Greenlit for another season.",
  })

  if (top.length > 0) {
    var rank = []
    // Gold, silver, bronze: one trophy per medal, months joined by the
    // same middle dot the SCREEN SHARE card divides its text with.
    var medals = ["#FFD700", "#C0C0C0", "#CD7F32"]
    for (var r = 0; r < top.length && r < 3; r++) {
      rank.push('<font color="' + medals[r] + '">\uF091</font> ' + top[r].label)
    }
    out.push({
      glyph: "\uF073",
      label: "TOP MONTHS",
      value: rank.join(" \u00B7 "),
      sub: "Your heavy-hitting months, ranked.",
    })
  }

  if (quietest) {
    out.push({
      glyph: "\uF06C",
      label: "RECHARGE MONTH",
      value:
        quietest.label +
        " \u00b7 " +
        Math.round(quietest.ms / 3600000) +
        "h, the screen's break",
      sub: "Even pixels take a vacation.",
    })
  }

  if (dayTotals.length > 0) {
    var active = activeDayCount(dayTotals, MIN_ACTIVE_DAY_MS)
    var streaks = streakStats(dayTotals)
    var span = trackedDays(dayTotals, year, todayKey)

    // Day-scale cards are computed over real days only ("daySum"), never the
    // year total: month lumps carry no per-day detail, so folding them in
    // would inflate "per active day" and the weekday mix.
    var daySum = 0
    for (var l = 0; l < dayTotals.length; l++) daySum += dayTotals[l].ms

    var trackedSince = ""
    if (Array.isArray(dayTotals) && dayTotals.length > 0) {
      for (var di = 0; di < dayTotals.length; di++) {
        var cand = String((dayTotals[di] || {}).date)
        if (isFinite(dayMsUtc(cand))) {
          trackedSince = cand
          break
        }
      }
    }
    out.push({
      glyph: "\uF0F3",
      label: "DAY COUNT",
      value: "Active for " + active + (active === 1 ? " day" : " days"),
      sub: trackedSince
        ? "Tracked since: " + trackedSince
        : "Day-one energy that keeps showing up.",
    })

    if (streaks.longest > 1) {
      var endM = Number(String(streaks.longestEnd).split("-")[1]) - 1
      out.push({
        glyph: "\uF06D",
        label: "LONGEST STREAK",
        value: streaks.longest + " days in a row",
        sub: "Your lock-in stretch peaked in " + MONTH_NAMES[endM] + ".",
      })
    }

    var peakKey = ""
    var peakMs = 0
    for (var q = 0; q < dayTotals.length; q++)
      if (dayTotals[q].ms > peakMs) {
        peakMs = dayTotals[q].ms
        peakKey = dayTotals[q].date
      }
    var pp = String(peakKey).split("-")
    out.push({
      glyph: "\uF2D0",
      label: "PEAK DAY",
      value:
        MONTH_NAMES[Number(pp[1]) - 1] +
        " " +
        Number(pp[2]) +
        " \u00b7 " +
        fmt(peakMs) +
        ", the year's high",
      sub: "A new personal record. Nothing above it.",
    })

    var brk = longestBreak(dayTotals)
    if (brk) {
      var endM = Number(String(brk.end).split("-")[1]) - 1
      out.push({
        glyph: "\uF04C",
        label: "LONGEST BREAK",
        value: brk.days + " days offline",
        sub: "Back on screens in " + MONTH_NAMES[endM] + ". Nature is healing.",
      })
    }

    var span = busiestSpan(dayTotals)
    if (span) {
      var sp = String(span.start).split("-")
      var ep = String(span.end).split("-")
      var spanLabel = MONTH_NAMES[Number(sp[1]) - 1] + " " + Number(sp[2])
      spanLabel +=
        Number(sp[1]) === Number(ep[1])
          ? "\u2013" + Number(ep[2])
          : " \u2013 " + MONTH_NAMES[Number(ep[1]) - 1] + " " + Number(ep[2])
      out.push({
        glyph: "\uF091",
        label: "BUSIEST WEEK",
        value: spanLabel + " \u00b7 " + fmt(span.ms) + ", your peak week",
        sub: "Rest was not on the schedule.",
      })
    }

    if (active > 0) {
      out.push({
        glyph: "\uF2F1",
        label: "AVERAGE SCREEN DAY",
        value: fmt(Math.round(daySum / active)) + " per active day",
        sub: "A solid daily shift, no overtime attitude.",
      })

      var wd = weekdayPattern(dayTotals, daySum)
      out.push({
        glyph: "\uF0E7",
        label: "WEEKDAY RHYTHM",
        value: wd.top + " leads \u00b7 " + wd.weekdayPct + "% weekdays",
        sub: "Midweek is your sweet spot.",
      })
    }
  }

  var palette = sliceColors(out.length, accentHex || "#e45b93")
  for (var n = 0; n < out.length; n++) out[n].color = palette[n]

  return out
}

// Header total, month bars and retro cards share one merge.
function yearView(days, months, years, year, todayKey, accentHex) {
  year = Number(year)
  var summary = yearSummary(days, months, years, year, todayKey)
  var facts = yearFactsFromSummary(summary, year, todayKey, accentHex)
  var monthsActive = 0
  for (var m = 0; m < summary.months.length; m++) {
    if (summary.months[m].ms > 0) monthsActive++
  }
  return {
    totalMs: summary.total,
    totalLabel: Math.round(summary.total / 3600000) + "h",
    months: summary.months,
    monthsActive: monthsActive,
    days: summary.dayTotals,
    facts: facts,
  }
}

// Year graph mode: month bars or the GitHub-style heatmap. Heatmap is
// the default; an explicit "bars" keeps the month bars.
function parseYearGraph(value) {
  return String(value || "") === "bars" ? "bars" : "heatmap"
}

// Activity quartile for one heatmap day: 0 for rest days, 1–4 scaled
// against the year's busiest day.
function heatLevel(ms, maxMs) {
  var v = Number(ms)
  var max = Number(maxMs)
  if (!(v > 0) || !(max > 0) || !isFinite(v) || !isFinite(max)) return 0
  return Math.max(1, Math.min(4, Math.ceil((v / max) * 4)))
}

// GitHub-style year grid: Monday–Sunday week columns covering Jan 1 to
// Dec 31. Returns { weeks, maxMs }; each week is { days, label,
// labelFuture, future } where days holds { date, ms, level, future } or
// null for padding outside the year, label names the month whose 1st the
// week holds ("" otherwise), and future flags days past todayKey (plus
// weeks and labels that lie wholly beyond it) for muted rendering.
// Merge-year days already exclude the future, so flags only matter for
// the current year's trailing empty cells.
function yearHeatmap(dayTotals, year, todayKey) {
  var y = Math.floor(Number(year))
  var tk = String(todayKey || "")
  var list = Array.isArray(dayTotals) ? dayTotals : []
  var byDate = {}
  var maxMs = 0
  for (var i = 0; i < list.length; i++) {
    var entry = list[i] || {}
    var ms = Number(entry.ms)
    if (!isDayKey(entry.date) || !(ms > 0)) continue
    byDate[String(entry.date)] = ms
    if (ms > maxMs) maxMs = ms
  }
  var weeks = []
  if (!isFinite(y) || y < 2000 || y > 2200) return { weeks: weeks, maxMs: 0 }
  var jan1 = new Date(y, 0, 1)
  var cursor = new Date(y, 0, 1 - ((jan1.getDay() + 6) % 7))
  var end = new Date(y, 11, 31)
  var guard = 0
  while (cursor <= end && guard < 54) {
    var days = []
    var label = ""
    var labelFuture = false
    var seenPast = false
    for (var d = 0; d < 7; d++) {
      if (cursor.getFullYear() !== y) {
        days.push(null)
      } else {
        var key = dayKey(cursor)
        if (cursor.getDate() === 1) {
          label = MONTH_NAMES[cursor.getMonth()]
          labelFuture = tk !== "" && key > tk
        }
        var m = byDate[key] || 0
        var isFuture = tk !== "" && key > tk
        if (!isFuture) seenPast = true
        days.push({
          date: key,
          ms: m,
          level: heatLevel(m, maxMs),
          future: isFuture,
        })
      }
      cursor = new Date(
        cursor.getFullYear(),
        cursor.getMonth(),
        cursor.getDate() + 1,
      )
    }
    weeks.push({
      days: days,
      label: label,
      labelFuture: labelFuture,
      future: !seenPast,
    })
    guard++
  }
  return { weeks: weeks, maxMs: maxMs }
}

// Sticky heatmap scroll: "YYYY:week" leftmost column, year-scoped so a
// stored position never misplaces another year. Anything else means no
// stored position (-1) and the grid opens on the current month.
function parseHeatmapPos(value, year) {
  var m = /^(\d{4}):(\d{1,2})$/.exec(String(value || ""))
  if (!m || Number(m[1]) !== Number(year)) return -1
  var w = Math.floor(Number(m[2]))
  if (!isFinite(w) || w < 0 || w > 60) return -1
  return w
}

// Node-style exports only so `node --test` can drive these pure functions;
// QML's JS engine never defines `module`, so this guard is inert there.
if (typeof module !== "undefined" && module && module.exports) {
  module.exports = {
    pad2: pad2,
    qmlBrowserAliases: qmlBrowserAliases,
    canonicalApp: canonicalApp,
    SITE_PREFIX: SITE_PREFIX,
    isBrowserApp: isBrowserApp,
    normalizeTitle: normalizeTitle,
    siteForTitle: siteForTitle,
    siteKey: siteKey,
    isSiteKey: isSiteKey,
    defaultSiteRules: defaultSiteRules,
    displayName: displayName,
    parseIgnoredApps: parseIgnoredApps,
    isIgnoredApp: isIgnoredApp,
    parseAppAliases: parseAppAliases,
    aliasApp: aliasApp,
    resolveAppName: resolveAppName,
    filterIgnoredDay: filterIgnoredDay,
    refoldDay: refoldDay,
    ignoredWith: ignoredWith,
    ignoredWithout: ignoredWithout,
    aliasPairs: aliasPairs,
    serializeAliases: serializeAliases,
    aliasesWith: aliasesWith,
    aliasesWithout: aliasesWithout,
    DAILY_GOAL_PRESETS: DAILY_GOAL_PRESETS,
    parseDailyGoalHours: parseDailyGoalHours,
    goalProgress: goalProgress,
    GOAL_LOG_MAX: GOAL_LOG_MAX,
    parseGoalLog: parseGoalLog,
    goalForDay: goalForDay,
    logGoalChange: logGoalChange,
    APP_DETAIL_DAYS: APP_DETAIL_DAYS,
    WEEK_COUNT_OPTIONS: WEEK_COUNT_OPTIONS,
    parseWeekCount: parseWeekCount,
    minKeepDays: minKeepDays,
    storageSummary: storageSummary,
    storageLabel: storageLabel,
    isHexColor: isHexColor,
    normalizeHex: normalizeHex,
    isDayKey: isDayKey,
    isMonthKey: isMonthKey,
    keyToDate: keyToDate,
    themeSwatches: themeSwatches,
    pickSwatch: pickSwatch,
    sanitizeHistory: sanitizeHistory,
    sanitizeDay: sanitizeDay,
    numMs: numMs,
    dayFor: dayFor,
    dayKey: dayKey,
    newDay: newDay,
    fmt: fmt,
    fmtMinutes: fmtMinutes,
    fmtDelta: fmtDelta,
    fmtWords: fmtWords,

    appList: appList,
    expandedAppList: expandedAppList,
    DEFAULT_APP_CATEGORIES: DEFAULT_APP_CATEGORIES,
    APP_CATEGORIES: APP_CATEGORIES,
    categoryNames: categoryNames,
    sanitizeCustomCategories: sanitizeCustomCategories,
    sanitizeHiddenCategories: sanitizeHiddenCategories,
    hiddenCategoriesWith: hiddenCategoriesWith,
    hiddenCategoriesWithout: hiddenCategoriesWithout,
    sanitizeCategoryColors: sanitizeCategoryColors,
    sanitizeCategoryOverrides: sanitizeCategoryOverrides,
    categoryOverridePairs: categoryOverridePairs,
    categoryOverridesWith: categoryOverridesWith,
    categoryOverridesWithout: categoryOverridesWithout,
    customCategoriesWith: customCategoriesWith,
    customCategoriesWithout: customCategoriesWithout,
    appCategory: appCategory,
    categoryColor: categoryColor,
    DONUT_MAX_SLICES: DONUT_MAX_SLICES,
    DONUT_MIN_PCT: DONUT_MIN_PCT,
    totalFor: totalFor,
    prevKey: prevKey,
    relativeDayLabel: relativeDayLabel,
    weekdayLabel: weekdayLabel,
    formatDate: formatDate,
    weekKeys: weekKeys,
    busiestWeekDay: busiestWeekDay,
    weekTrend: weekTrend,
    weekTotal: weekTotal,
    isRecordWeek: isRecordWeek,
    bestWeekOffset: bestWeekOffset,
    pruneDays: pruneDays,
    insights: insights,
    groupedApps: groupedApps,
    APP_CATEGORIES: APP_CATEGORIES,
    appCategory: appCategory,
    categoryColor: categoryColor,
    MAX_DAY_SPANS: MAX_DAY_SPANS,
    axisFracs: axisFracs,
    isSpan: isSpan,
    asSpanArray: asSpanArray,
    spanList: spanList,
    sanitizeSpans: sanitizeSpans,
    appendSpan: appendSpan,
    mergeSpans: mergeSpans,
    splitSpan: splitSpan,
    dayBounds: dayBounds,
    daySpanView: daySpanView,
    dayHourlyView: dayHourlyView,
    fmtClock: fmtClock,
    gapLine: gapLine,
    parseDayView: parseDayView,
    hexToHsl: hexToHsl,
    hslToHex: hslToHex,
    sliceColors: sliceColors,
    insightColors: insightColors,
    arcSegments: arcSegments,
    weekStartMonday: weekStartMonday,
    isoWeekNumber: isoWeekNumber,
    firstDataYear: firstDataYear,
    msUntilNextHour: msUntilNextHour,
    monSunWeeks: monSunWeeks,
    weekRangeLabel: weekRangeLabel,
    scrollableTrendMax: scrollableTrendMax,
    weekView: weekView,
    weekAxisTicks: weekAxisTicks,
    fmtWholeHours: fmtWholeHours,
    mergeYear: mergeYear,
    yearSummary: yearSummary,
    applyRetention: applyRetention,
    monthlyTotals: monthlyTotals,
    yearTotal: yearTotal,
    sanitizeYears: sanitizeYears,
    MIN_ACTIVE_DAY_MS: MIN_ACTIVE_DAY_MS,
    monthCoverage: monthCoverage,
    pctStr: pctStr,
    yearHours: yearHours,
    yearDayTotals: yearDayTotals,
    activeDayCount: activeDayCount,
    streakStats: streakStats,
    longestBreak: longestBreak,
    busiestSpan: busiestSpan,
    mondayKey: mondayKey,
    weekdayNumber: weekdayNumber,
    weekdayPattern: weekdayPattern,
    trackedDays: trackedDays,
    rollupArchive: rollupArchive,
    yearFacts: yearFacts,
    yearFactsFromSummary: yearFactsFromSummary,
    yearView: yearView,
    parseYearGraph: parseYearGraph,
    heatLevel: heatLevel,
    yearHeatmap: yearHeatmap,
    parseHeatmapPos: parseHeatmapPos,
  }
}
