/**
 * AUTOMATED COMPLAINT TRACKER PRO — BASE BACKEND
 * Google Apps Script Edition
 * ------------------------------------------------------------
 * Deploy as Web App:
 *   Execute as:      Me
 *   Who has access:  Anyone (or Anyone with Google account)
 *
 * Script Properties (Project Settings → Script Properties):
 *   SHOPIFY_OAUTH_URL, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET
 *   SHOPIFY_API_URL
 *   POSTEX_TOKEN
 *   (Optional) ORDERS_SPREADSHEET_ID, ORDERS_SHEET_NAME,
 *              ROCKET_TOKEN, ROCKET_CLIENT_ID
 */

// =============================================================================
// CONFIG
// =============================================================================

const POSTEX_BASE_URL       = "https://api.postex.pk/services/integration/api/order/v1";
const DISPATCH_STATUS_MSG   = "departed to postex";

const EXCLUDE_POSTEX_STATUSES_LOWER = {
  "un-assigned by me":             true,
  "booking cancelled by merchant": true,
  "booking cancelled by customer": true,
  "cancelled":                      true,
  "canceled":                       true,
};

function isExcludedComplaintPostexStatus_(status) {
  const normalized = String(status || "").trim().toLowerCase()
    .replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (EXCLUDE_POSTEX_STATUSES_LOWER[normalized]) return true;
  // Cover PostEx spelling/wording variants such as "Cancelled", "Booking Cancelled",
  // "Un-Assigned By Me", and "Unassigned by me".
  if (/(^|\s)(cancelled|canceled)(\s|$)/.test(normalized)) return true;
  if (/\bun[\s-]?assigned\b/.test(normalized)) return true;
  return false;
}

const DB_FILE_NAME       = "complaints_db.json";
const SETTINGS_FILE_NAME = "complaints_settings.json";
const PK_OFFSET_MS       = 5 * 60 * 60 * 1000;

function getProps_() { return PropertiesService.getScriptProperties(); }
function getProp_(k) { return getProps_().getProperty(k) || ""; }

// =============================================================================
// DRIVE JSON HELPERS
// =============================================================================

function readJsonDrive_(fileName, defVal) {
  const props    = getProps_();
  const cacheKey = "FILE_ID__" + fileName;
  let fileId     = props.getProperty(cacheKey);
  let file       = null;

  if (fileId) { try { file = DriveApp.getFileById(fileId); } catch (e) { file = null; } }
  if (!file) {
    const it = DriveApp.getFilesByName(fileName);
    if (it.hasNext()) { file = it.next(); props.setProperty(cacheKey, file.getId()); }
  }
  if (!file) return defVal;

  try {
    const content = file.getBlob().getDataAsString();
    if (!content) return defVal;
    return JSON.parse(content);
  } catch (e) { return defVal; }
}

function writeJsonDrive_(fileName, data) {
  const props    = getProps_();
  const cacheKey = "FILE_ID__" + fileName;
  let fileId     = props.getProperty(cacheKey);
  let file       = null;

  if (fileId) { try { file = DriveApp.getFileById(fileId); } catch (e) { file = null; } }

  const content = JSON.stringify(data, null, 2);

  if (file) file.setContent(content);
  else {
    const nf = DriveApp.createFile(fileName, content, MimeType.PLAIN_TEXT);
    props.setProperty(cacheKey, nf.getId());
  }
}

// =============================================================================
// CITY NORMALIZATION
// =============================================================================

function normalizeCityName_(city) {
  if (city == null) return "";
  return String(city).replace(/\s+/g, " ").trim().toLowerCase();
}

// =============================================================================
// DATE HELPERS
// =============================================================================

function getPKToday_() {
  const now = new Date();
  const pk  = new Date(now.getTime() + PK_OFFSET_MS);
  return new Date(Date.UTC(pk.getUTCFullYear(), pk.getUTCMonth(), pk.getUTCDate()));
}

function toISODate_(d) {
  const y  = d.getUTCFullYear();
  const m  = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return y + "-" + m + "-" + dd;
}

function parseToDateLogic_(tsStr) {
  if (!tsStr) return null;
  const s = String(tsStr).trim();

  // Epoch (ms ya seconds) — PK date nikalo, UTC date nahi
  if (/^\d+$/.test(s)) {
    const n = parseInt(s, 10);
    const d = new Date(n > 1e12 ? n : n * 1000);
    if (isNaN(d.getTime())) return null;
    return Utilities.formatDate(d, "Asia/Karachi", "yyyy-MM-dd");
  }

  // ISO / datetime string — timezone respect karke PK date nikalo
  // Pehle wala code sirf "YYYY-MM-DD" substring utha leta tha,
  // is se raat 12 baje ke aas-paas 1 din ka farq aa jata tha.
  const d2 = new Date(s);
  if (!isNaN(d2.getTime())) {
    return Utilities.formatDate(d2, "Asia/Karachi", "yyyy-MM-dd");
  }

  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + "-" + m[2] + "-" + m[3];

  return null;
}

function daysBetween_(isoLater, isoEarlier) {
  const a = new Date(isoLater   + "T00:00:00Z");
  const b = new Date(isoEarlier + "T00:00:00Z");
  return Math.round((a - b) / 86400000);
}

// =============================================================================
// DATABASE (COMPLAINTS)
// =============================================================================

function loadDb() {
  const data = readJsonDrive_(DB_FILE_NAME, {});
  if (!data || typeof data !== "object") return {};

  let migrated = false;

  Object.keys(data).forEach(k => {
    const val = data[k];
    if (val && typeof val === "object" && !("complaint_date" in val)) {
      const oldDate = val.date || "";
      if (oldDate) {
        const parsed = parseToDateLogic_(oldDate);
        if (parsed) { data[k] = { complaint_date: parsed }; migrated = true; }
        else        { delete data[k]; migrated = true; }
      } else        { delete data[k]; migrated = true; }
    }
  });

  if (migrated) writeJsonDrive_(DB_FILE_NAME, data);
  return data;
}

function saveDb(db) { writeJsonDrive_(DB_FILE_NAME, db); }

// =============================================================================
// SETTINGS (CITY LIMITS)
// =============================================================================

const DEFAULT_CITY_LIMIT_DAYS = 5; // Non-added cities ke liye default — ek dafa set karo, har city add karne ki zaroorat nahi

function loadSettings() {
  const data = readJsonDrive_(SETTINGS_FILE_NAME, { city_limits: {}, default_limit: DEFAULT_CITY_LIMIT_DAYS });
  if (!data || typeof data !== "object") return { city_limits: {}, default_limit: DEFAULT_CITY_LIMIT_DAYS };
  if (!data.city_limits || typeof data.city_limits !== "object") data.city_limits = {};
  let dl = parseInt(data.default_limit, 10);
  if (isNaN(dl) || dl < 0) dl = DEFAULT_CITY_LIMIT_DAYS;
  data.default_limit = dl;
  return data;
}

function saveSettingsFile_(s) { writeJsonDrive_(SETTINGS_FILE_NAME, s); }

function getSettings() { return loadSettings(); }

function saveSettings(cityLimits, defaultLimit) {
  const clean = {};
  if (cityLimits && typeof cityLimits === "object") {
    Object.keys(cityLimits).forEach(k => {
      const name = String(k).trim();
      if (!name) return;
      let days = parseInt(cityLimits[k], 10);
      if (isNaN(days) || days < 0) days = 0;
      clean[name] = days;
    });
  }
  let dl = parseInt(defaultLimit, 10);
  if (isNaN(dl) || dl < 0) dl = DEFAULT_CITY_LIMIT_DAYS;
  saveSettingsFile_({ city_limits: clean, default_limit: dl });
  // City limits badli hain — purana cache snapshot ab ghalat ho sakta hai
  try { invalidateDashboardCache_(); } catch (e) {}
  return "Success";
}

// =============================================================================
// SHOPIFY AUTH
// =============================================================================

function getToken() {
  const cache  = CacheService.getScriptCache();
  const cached = cache.get("shopify_token");
  if (cached) return cached;

  const url          = getProp_("SHOPIFY_OAUTH_URL");
  const clientId     = getProp_("SHOPIFY_CLIENT_ID");
  const clientSecret = getProp_("SHOPIFY_CLIENT_SECRET");

  if (!url || !clientId || !clientSecret) {
    console.error("getToken: SHOPIFY_OAUTH_URL / SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET missing in Script Properties");
    return null;
  }

  let res;
  try {
    res = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({
        client_id:     clientId,
        client_secret: clientSecret,
        grant_type:    "client_credentials",
      }),
      muteHttpExceptions: true,
    });
  } catch (e) {
    console.error("getToken exception: " + e.message);
    return null;
  }

  const code = res.getResponseCode();

  if (code === 200) {
    let json;
    try { json = JSON.parse(res.getContentText()); }
    catch (e) { console.error("getToken: invalid JSON response"); return null; }

    const token = json.access_token;
    if (!token) {
      console.error("getToken: response has no access_token → " + res.getContentText());
      return null;
    }

    cache.put("shopify_token", token, 3000);
    return token;
  }

  console.error("getToken failed HTTP " + code + " → " + res.getContentText());
  return null;
}

// =============================================================================
// POSTEX BULK TRACKING (parallel)
// =============================================================================

function bulkTrackPostex(tns) {
  const out   = {};
  const token = getProp_("POSTEX_TOKEN");
  if (!token || !tns.length) return out;

  const requests = [];
  for (let i = 0; i < tns.length; i += 50) {
    const batch = tns.slice(i, i + 50);
    requests.push({
      url: POSTEX_BASE_URL + "/track-bulk-order?TrackingNumbers=" + encodeURIComponent(batch.join(",")),
      method: "get",
      headers: { token: token },
      muteHttpExceptions: true,
    });
  }

  for (let i = 0; i < requests.length; i += 20) {
    const slice = requests.slice(i, i + 20);
    let responses;
    try { responses = UrlFetchApp.fetchAll(slice); } catch (e) { continue; }
    responses.forEach(res => {
      if (res.getResponseCode() !== 200) return;
      try {
        const body = JSON.parse(res.getContentText());
        (body.dist || []).forEach(item => {
          const tr = item.trackingResponse;
          if (tr) out[String(item.trackingNumber)] = tr;
        });
      } catch (e) {}
    });
  }

  return out;
}

// =============================================================================
// DASHBOARD DATA (COMPLAINT TRACKER) — LIVE FETCH (background cron ke liye)
// =============================================================================
// NOTE: Dashboard khulne par ye function DIRECT nahi chalta.
// Dashboard pehle Drive snapshot (dashboard_cache.json) se instant data deta hai.
// Ye live function sirf background 1-hour cron (AutoRefresh.gs) aur pehli dafa
// (jab cache bilkul na ho) chalta hai.

function getDashboardDataLive_() {
  const token = getToken();
  if (!token) return { error: "Shopify Auth Error — could not get access token." };

  const db       = loadDb();
  const todayISO = toISODate_(getPKToday_());
  const minDate  = new Date(Date.now() - 200 * 86400000).toISOString();

  // City limits + Default limit (non-added cities ke liye)
  const settings = loadSettings();
  const rawLimits = settings.city_limits || {};
  let defaultLimit = parseInt(settings.default_limit, 10);
  if (isNaN(defaultLimit) || defaultLimit < 0) defaultLimit = DEFAULT_CITY_LIMIT_DAYS;
  const cityLimits = {};
  Object.keys(rawLimits).forEach(k => {
    const nk = normalizeCityName_(k);
    if (!nk) return;
    let v = parseInt(rawLimits[k], 10);
    if (isNaN(v) || v < 0) v = 0;
    cityLimits[nk] = v;
  });

  const SHOPIFY_BASE_URL = getProp_("SHOPIFY_API_URL").replace(/\/+$/, "");
  if (!SHOPIFY_BASE_URL) return { error: "SHOPIFY_API_URL is not set in Script Properties." };

  const headers = { "X-Shopify-Access-Token": token };

  let url = SHOPIFY_BASE_URL + "/orders.json" +
            "?limit=250&status=any&fulfillment_status=fulfilled" +
            "&fields=id,name,fulfillments" +
            "&created_at_min=" + encodeURIComponent(minDate);

  const delayedTns = [];
  const seen = {};
  let guard = 0;

  while (url && guard < 120) {
    guard++;

    let res;
    try {
      res = UrlFetchApp.fetch(url, { method: "get", headers: headers, muteHttpExceptions: true });
    } catch (e) { break; }

    const code = res.getResponseCode();
    if (code === 401) return { error: "Shopify Auth Failed — invalid token." };
    if (code !== 200) break;

    let body;
    try { body = JSON.parse(res.getContentText()); } catch (e) { break; }

    (body.orders || []).forEach(o => {
      (o.fulfillments || []).forEach(f => {
        if (f.shipment_status === "delayed" && f.tracking_number) {
          const tn = String(f.tracking_number).trim();
          if (!seen[tn]) { seen[tn] = 1; delayedTns.push(tn); }
        }
      });
    });

    const hs = res.getAllHeaders();
    let linkHeader = "";
    Object.keys(hs).forEach(k => {
      if (k.toLowerCase() === "link") linkHeader = Array.isArray(hs[k]) ? hs[k][0] : hs[k];
    });

    url = null;
    if (linkHeader && linkHeader.indexOf('rel="next"') !== -1) {
      linkHeader.split(",").forEach(part => {
        if (part.indexOf('rel="next"') !== -1) {
          const m = part.match(/<([^>]+)>/);
          if (m) url = m[1];
        }
      });
    }

    Utilities.sleep(80);
  }

  if (!delayedTns.length) return [];

  const postexData = bulkTrackPostex(delayedTns);

  const finalList = [];

  Object.keys(postexData).forEach(tn => {
    const tr     = postexData[tn];
    const ps_raw = tr.transactionStatus || "?";
    const hist   = tr.transactionStatusHistory || [];
    const ps     = hist.length
      ? (hist[hist.length - 1].transactionStatusMessage || ps_raw)
      : ps_raw;

    if (isExcludedComplaintPostexStatus_(ps) ||
        isExcludedComplaintPostexStatus_(ps_raw)) return;

    // Find "departed to postex"
    let startEvent = null;
    for (let i = 0; i < hist.length; i++) {
      const msg = String(hist[i].transactionStatusMessage || "").toLowerCase();
      if (msg.indexOf(DISPATCH_STATUS_MSG) !== -1) { startEvent = hist[i]; break; }
    }

    let ageStr = "NOT DEPARTED";
    let ageVal = -1;

    if (startEvent) {
      const sd = parseToDateLogic_(startEvent.updatedAt);
      if (sd) {
        const diff = daysBetween_(todayISO, sd);
        ageStr = diff + " Days";
        ageVal = diff;
      }
    }

    let city = tr.cityName || "N/A";
    if (!city) city = "N/A";
    city = String(city).trim();

    // City delay gate — non-added city par Default Limit lagti hai,
    // is liye har city alag se add karne ki zaroorat nahi.
    // FIX: pehle "ageVal <= limit" tha, matlab limit 5 par Age 6 par dikhta tha.
    // Ab "ageVal < limit" hai, matlab limit 5 par Age 5 par hi dikhega.
    const cityKey = normalizeCityName_(city);
    const limit   = (cityLimits[cityKey] !== undefined) ? cityLimits[cityKey] : defaultLimit;
    if (ageVal !== -1 && ageVal < limit) return;

    // Complaint group
    const complaint = db[String(tn)];
    let group = "NEW";
    if (complaint && complaint.complaint_date) {
      try {
        const cDate = String(complaint.complaint_date).slice(0, 10);
        group = daysBetween_(todayISO, cDate) + " Days";
      } catch (e) { group = "NEW"; }
    }

    finalList.push({
      Tracking: String(tn),
      City:     city,
      Status:   ps,
      Age:      ageStr,
      AgeVal:   ageVal,
      Group:    group,
      Address:  tr.deliveryAddress || "N/A",
    });
  });

  return finalList;
}

// =============================================================================
// DASHBOARD CACHE — 1-HOUR AUTO REFRESH (dashboard khulne par wait khatam)
// =============================================================================
// Dashboard har dafa Shopify+PostEx se live fetch NAHI karta.
// Background cron (autoRefreshComplaintCron, har 1 hour) live data fetch karke
// Drive file "dashboard_cache.json" mein save karta hai.
// Dashboard khulne par sirf ye file read hoti hai — 1 second mein data ready.

const DASHBOARD_CACHE_FILE      = "dashboard_cache.json";
const DASHBOARD_CACHE_AT_KEY    = "DASHBOARD_CACHE_AT";
const DASHBOARD_CACHE_STALE_MIN = 65; // 1-hour cron + thoda margin

function saveDashboardCache_(rows) {
  const cachedAt = new Date().toISOString();
  writeJsonDrive_(DASHBOARD_CACHE_FILE, { cachedAt: cachedAt, rows: rows });
  getProps_().setProperty(DASHBOARD_CACHE_AT_KEY, cachedAt);
  return cachedAt;
}

function readDashboardCache_() {
  const data = readJsonDrive_(DASHBOARD_CACHE_FILE, null);
  if (!data || !Array.isArray(data.rows)) return null;
  return data;
}

/**
 * Cache khatam kar do — agla dashboard open live fetch karega.
 * (Settings/city-limit change ke baad purana snapshot ghalat ho sakta hai.)
 */
function invalidateDashboardCache_() {
  try { writeJsonDrive_(DASHBOARD_CACHE_FILE, { cachedAt: "", rows: null }); } catch (e) {}
  try { getProps_().deleteProperty(DASHBOARD_CACHE_AT_KEY); } catch (e) {}
}

/**
 * PUBLIC — Dashboard isi ko call karta hai.
 * Cache ho to INSTANT wapas (koi wait nahi).
 * Cache na ho (pehli dafa) to ek dafa live fetch + cache save.
 * Return: Array (purana format — frontend ko kuch nahi badalna)
 */
function getDashboardData() {
  const snap = readDashboardCache_();
  if (snap) return snap.rows;

  const live = getDashboardDataLive_();
  if (Array.isArray(live)) {
    try { saveDashboardCache_(live); } catch (e) {}
    return live;
  }
  return live; // { error: ... } pass-through
}

/**
 * PUBLIC — Frontend badge ke liye: "Last updated X min ago • Auto-refresh in Y min"
 * Sirf Script Properties read karta hai — bahut tez, rows download nahi hotin.
 */
function getDashboardMeta() {
  const cachedAt = getProp_(DASHBOARD_CACHE_AT_KEY);
  let ageMin = null;
  if (cachedAt) {
    const ms = Date.now() - new Date(cachedAt).getTime();
    if (!isNaN(ms)) ageMin = Math.max(0, Math.round(ms / 60000));
  }
  let installed = false;
  try {
    installed = ScriptApp.getProjectTriggers()
      .some(t => t.getHandlerFunction() === "autoRefreshComplaintCron");
  } catch (e) {}
  return {
    cachedAt: cachedAt || "",
    ageMin: ageMin,
    stale: ageMin === null || ageMin > DASHBOARD_CACHE_STALE_MIN,
    autoRefreshInstalled: installed,
    intervalMin: 30,
  };
}

/**
 * Complaint add/delete/reset ke baad cache snapshot mein Group update kar do,
 * taake user ko agle 1-hour refresh ka wait na karna pade.
 * (Cache update fail ho to bhi complaint save nahi rukti.)
 */
function updateDashboardCacheGroup_(tns, action, dateStr) {
  const snap = readDashboardCache_();
  if (!snap) return;
  const todayISO = toISODate_(getPKToday_());
  let changed = false;
  snap.rows.forEach(r => {
    if (tns.indexOf(String(r.Tracking)) === -1) return;
    if (action === "add") {
      const d = (dateStr && dateStr !== "") ? String(dateStr).slice(0, 10) : todayISO;
      r.Group = daysBetween_(todayISO, d) + " Days";
      changed = true;
    } else if (action === "reset") {
      r.Group = "0 Days";
      changed = true;
    } else if (action === "delete") {
      r.Group = "NEW";
      changed = true;
    }
  });
  if (changed) saveDashboardCache_(snap.rows);
}

// =============================================================================
// COMPLAINT MANAGEMENT
// =============================================================================

function manageComplaint(action, tn, dateStr) {
  const db  = loadDb();
  const tns = Array.isArray(tn)
    ? tn.map(t => String(t).trim())
    : [String(tn).trim()];

  const todayISO = toISODate_(getPKToday_());

  tns.forEach(t => {
    if (action === "add") {
      // SAFETY: Already tracked order ko Bulk Track se dobara overwrite mat karo.
      // Bulk Track dateStr=null bhejta hai, is liye already tracked ho to skip karo.
      // Individual edit (dropdown se date badalna) dateStr bhejta hai, woh allowed hai.
      if (db[t] && db[t].complaint_date && (!dateStr || dateStr === "")) {
        return; // skip this one, date reset mat karo
      }
      db[t] = {
        complaint_date: (dateStr && dateStr !== "")
          ? String(dateStr).slice(0, 10)
          : todayISO,
      };
    } else if (action === "delete") {
      if (db[t]) delete db[t];
    } else if (action === "reset") {
      if (db[t]) db[t] = { complaint_date: todayISO };
    }
  });

  saveDb(db);
  // Cache snapshot mein bhi Group update kar do — dashboard foran sahi dikhe
  try { updateDashboardCacheGroup_(tns, action, dateStr); } catch (e) {}
  return "Success";
}

// =============================================================================
// DEBUG HELPER (run from editor to test auth)
// =============================================================================

function debugShopifyToken() {
  const url          = getProp_("SHOPIFY_OAUTH_URL");
  const clientId     = getProp_("SHOPIFY_CLIENT_ID");
  const clientSecret = getProp_("SHOPIFY_CLIENT_SECRET");

  Logger.log("OAUTH_URL     : " + (url          ? "✅ " + url : "❌ MISSING"));
  Logger.log("CLIENT_ID     : " + (clientId     ? "✅ " + clientId.slice(0,12) + "…" : "❌ MISSING"));
  Logger.log("CLIENT_SECRET : " + (clientSecret ? "✅ len=" + clientSecret.length : "❌ MISSING"));

  if (!url || !clientId || !clientSecret) return;

  const res = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({
      client_id:     clientId,
      client_secret: clientSecret,
      grant_type:    "client_credentials",
    }),
    muteHttpExceptions: true,
  });

  Logger.log("HTTP Status: " + res.getResponseCode());
  Logger.log("Response   : " + res.getContentText());
}

// =============================================================================
// WEB APP ENTRY POINT
// =============================================================================

function doGet() {
  // The uploaded dashboard is self-contained. Keep one web-app entry point so
  // every module opens through the single Index.html dashboard.
  return HtmlService
    .createTemplateFromFile("Index")
    .evaluate()
    .setTitle("ShipmentFlow Dashboard")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag("viewport", "width=device-width, initial-scale=1");
}

/**
 * Include helper for optional HTML partials.
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

// =============================================================================
// DASHBOARD LOGO (shared — jahan bhi dashboard khule, wahi logo dikhe)
// =============================================================================

/**
 * Server par save kiya hua logo return karta hai (ya null agar koi logo nahi).
 */
function getDashboardLogo() {
  try {
    const o = readJsonDrive_('dashboard_logo.json', null);
    return (o && o.dataUrl) ? o : null;
  } catch (e) { return {error: String(e)}; }
}

/**
 * Logo Drive file "dashboard_logo.json" me save karta hai — saari devices par dikhega.
 */
function setDashboardLogo(dataUrl, fit, zoom) {
  if (!dataUrl || typeof dataUrl !== 'string' || dataUrl.indexOf('data:image/') !== 0) return {error: 'Invalid logo data'};
  writeJsonDrive_('dashboard_logo.json', {dataUrl: dataUrl, fit: fit || 'cover', zoom: parseFloat(zoom) || 1, updatedAt: new Date().toISOString()});
  return {success: true};
}

/**
 * Server par save kiya hua logo hata deta hai (default S / SF wapis).
 */
function removeDashboardLogo() {
  writeJsonDrive_('dashboard_logo.json', {});
  return {success: true};
}
