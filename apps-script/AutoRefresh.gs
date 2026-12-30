/**
 * AUTO REFRESH — 1-HOUR BACKGROUND SYNC
 * ============================================================
 * Dashboard kholne par wait khatam karne ke liye.
 *
 * Kaise kaam karta hai:
 *   Har 1 hour mein background mein (dashboard band ho tab bhi):
 *     1. Complaint Tracker snapshot refresh  → dashboard_cache.json
 *        (dashboard khulne par ye file instant read hoti hai)
 *     2. Delivery Status Sync (PostEx→Shopify) → Shopify statuses fresh
 *   Sab syncs ek hi cadence (1 hour) par hain — Delivery Status Sync bhi hourly hai.
 *
 * SETUP (sirf ek dafa):
 *   Apps Script editor mein function "autoRefreshInstall" Run karein.
 *   Phir "autoRefreshRunNow" ek dafa Run karein taake pehla snapshot ban jaye.
 *   Phir Web App REDEPLOY karein (Deploy → Manage deployments → Edit → New version).
 *
 * Status check:  "autoRefreshStatus" Run karein (Logger mein result aayega).
 * Band karna ho: "autoRefreshRemove" Run karein.
 * ============================================================
 */

const AUTO_REFRESH_COMPLAINT_HANDLER = "autoRefreshComplaintCron";
const AUTO_REFRESH_LAST_KEY          = "AUTO_REFRESH_COMPLAINT_LAST";

// =============================================================================
// CRON HANDLER — har 1 hour (trigger se chalta hai, dashboard se nahi)
// =============================================================================

function autoRefreshComplaintCron() {
  const startedAt = new Date().toISOString();
  let result;
  try {
    result = refreshComplaintCache_();
  } catch (e) {
    result = { ok: false, error: e.message };
  }

  const record = {
    started_at:  startedAt,
    finished_at: new Date().toISOString(),
    ok:          !!result.ok,
    skipped:     !!result.skipped,
    count:       result.count != null ? result.count : null,
    error:       result.error || null,
  };
  try {
    PropertiesService.getScriptProperties()
      .setProperty(AUTO_REFRESH_LAST_KEY, JSON.stringify(record));
  } catch (e) {}

  if (record.ok) {
    Logger.log("✅ Auto-refresh (complaint cache): " + record.count + " delayed orders saved");
  } else if (record.skipped) {
    Logger.log("⏭️ Auto-refresh skipped — pehle wala refresh abhi chal raha hai");
  } else {
    Logger.log("❌ Auto-refresh failed: " + (record.error || "unknown"));
  }
}

// =============================================================================
// CACHE REFRESH — live fetch + Drive snapshot save
// =============================================================================

function refreshComplaintCache_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    return { ok: false, skipped: true };
  }
  try {
    const live = getDashboardDataLive_();
    if (!Array.isArray(live)) {
      // Auth/API error — purana achha cache mat kharab karo
      return { ok: false, error: (live && live.error) || "Live fetch failed" };
    }
    const cachedAt = saveDashboardCache_(live);
    return { ok: true, count: live.length, cachedAt: cachedAt };
  } finally {
    lock.releaseLock();
  }
}

// =============================================================================
// PUBLIC — Install / Remove / Status / Manual Run (editor se Run karein)
// =============================================================================

/**
 * EK DAFA RUN KAREIN — saare 1-hour triggers laga deta hai.
 */
function autoRefreshInstall() {
  // 1) Complaint cache trigger (naya)
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === AUTO_REFRESH_COMPLAINT_HANDLER) {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger(AUTO_REFRESH_COMPLAINT_HANDLER)
    .timeBased()
    .everyHours(1)
    .create();

  // 2) Delivery Status Sync → 1 hour (pehle jaisa)
  syncInstallHourlyTrigger();

  const msg =
    "✅ 1-hour auto refresh ON:\n" +
    "  • Complaint dashboard cache — har 1 hour\n" +
    "  • Delivery Status Sync — har 1 hour\n" +
    "Ab 'autoRefreshRunNow' ek dafa Run karein taake pehla snapshot ban jaye.";
  Logger.log(msg);
  return msg;
}

/** Saare auto-refresh triggers hata deta hai (band karne ke liye). */
function autoRefreshRemove() {
  const handlers = [
    AUTO_REFRESH_COMPLAINT_HANDLER,
    "syncHourlyCron",
    // Purane Orders triggers (agar pehle lage hon to saaf karne ke liye)
    "ordersHourlySync",
    "ordersHourlyFullSync",
  ];
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(t => {
    if (handlers.indexOf(t.getHandlerFunction()) !== -1) {
      ScriptApp.deleteTrigger(t);
      removed++;
    }
  });
  const msg = "Removed " + removed + " trigger(s) — auto refresh band ho gaya.";
  Logger.log(msg);
  return msg;
}

/** Status — triggers lage hain ya nahi, aakhri refresh kab hua. */
function autoRefreshStatus() {
  const props = PropertiesService.getScriptProperties();
  const triggers = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());

  let last = null;
  try { last = JSON.parse(props.getProperty(AUTO_REFRESH_LAST_KEY) || "null"); } catch (e) {}

  const meta = getDashboardMeta();

  const out = {
    complaint_trigger: triggers.indexOf(AUTO_REFRESH_COMPLAINT_HANDLER) !== -1 ? "installed (1 hour)" : "NOT installed",
    sync_trigger:      triggers.indexOf("syncHourlyCron") !== -1 ? "installed (1 hour)" : "NOT installed",
    cache_cached_at:   meta.cachedAt || "(never — autoRefreshRunNow run karein)",
    cache_age_min:     meta.ageMin,
    last_run:          last ? last.finished_at : "(never)",
    last_ok:           last ? last.ok : null,
    last_error:        last ? last.error : null,
  };
  Logger.log("=== AUTO REFRESH STATUS ===");
  Logger.log(JSON.stringify(out, null, 2));
  return out;
}

/**
 * PUBLIC — Dashboard ke "Refresh" button ke liye.
 * Abhi live fetch karke cache update karta hai aur fresh rows wapas deta hai.
 * (Editor se bhi Run kar sakte hain — pehla snapshot banane ke liye.)
 */
function autoRefreshRunNow() {
  const result = refreshComplaintCache_();
  if (!result.ok) {
    return { ok: false, error: result.error || "Refresh already running — thoda wait karein", skipped: !!result.skipped };
  }
  const snap = readDashboardCache_();
  return {
    ok: true,
    rows: snap ? snap.rows : [],
    cachedAt: result.cachedAt,
    count: result.count,
  };
}
