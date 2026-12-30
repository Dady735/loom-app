/**
 * DELIVERY STATUS SYNC MODULE
 * ============================================================
 * Separate file from Code.gs.
 * Reuses getToken() and getProp_() from Code.gs (same project scope).
 * All functions prefixed sync* / SYNC_* to avoid collisions.
 * ============================================================
 */

// =============================================================================
// CONFIG
// =============================================================================

const SYNC_POSTEX_BASE_URL            = "https://api.postex.pk/services/integration/api/order/v1";
const SYNC_DELAY_THRESHOLD_DAYS       = 5;
const SYNC_SINDH_DELAY_THRESHOLD_DAYS = 3;
const SYNC_OFD_DELAY_THRESHOLD_DAYS   = 3;
const SYNC_STALE_THRESHOLD_DAYS       = 2;
const SYNC_BULK_BATCH_SIZE            = 50;
const SYNC_PAGE_LIMIT                 = 250;
const SYNC_MAX_RETRIES                = 3;
const SYNC_RATE_LIMIT_WAIT_S          = 12;
const SYNC_PAGE_DELAY_MS              = 200;
const SYNC_GRAPHQL_DELAY_MS           = 80;

const SYNC_SINDH_CITIES = new Set([
  "karachi",
  "hyderabad","badin","dadu","jamshoro","matiari","sujawal","thatta",
  "tando allahyar","tando muhammad khan","tando jam","tando bago",
  "tando ghulam ali","hala","kotri","sehwan","matli","golarchi","bhan syedabad",
  "sukkur","ghotki","khairpur","naushahro feroze",
  "rohri","mirpur mathelo","daharki","deharki","pano akil","saleh pat",
  "moro","kandiaro","bhiria","halani","gambat","kot diji",
  "mirwah","sobhodero","thari mirwah","faiz ganj","khanpur mahar","obaro",
  "larkana","jacobabad","kashmore","qambar shahdadkot","shikarpur",
  "ratodero","kandhkot","shahdadkot","qamber","miro khan",
  "warah","dokri","nasirabad","chanda","garhi yasin","lakhi ghulam shah",
  "tangwani","ubauro","thul","garhi khairo","mehar","johi","khairpur nathan shah",
  "mirpur khas","tharparkar","mithi","umerkot","sanghar",
  "shahdadpur","sinjhoro","khipro","tando adam","pithoro","samaro","kunri",
  "nagarparkar","chachro","diplo","islamkot","chhor","jhudo","sindhri","digri",
  "shaheed benazirabad","nawabshah"
]);

const SYNC_POSTEX_STATUS_MAP = {
  "Booked":"IN_TRANSIT","PostEx WareHouse":"IN_TRANSIT",
  "Picked By PostEx":"IN_TRANSIT","En-Route to PostEx warehouse":"IN_TRANSIT",
  "At PostEx. PostEx warehouse":"IN_TRANSIT",
  "En-Route to Lahore warehouse":"IN_TRANSIT",
  "En-Route to Islamabad warehouse":"IN_TRANSIT",
  "Out For Delivery":"OUT_FOR_DELIVERY","Delivered":"DELIVERED",
  "Attempted":"ATTEMPTED_DELIVERY","Delivery Under Review":"ATTEMPTED_DELIVERY",
  "Waiting for Return":"FAILURE","Return Process Initiated":"FAILURE",
  "Return Requested":"FAILURE","Returned":"FAILURE","Out For Return":"FAILURE"
};

const SYNC_SHIPMENT_STATUS_MAP = {
  "pending":"LABEL_PURCHASED","label_printed":"LABEL_PRINTED",
  "picked":"CONFIRMED","packed":"CONFIRMED","ready":"CONFIRMED",
  "confirmed":"CONFIRMED","carrier_picked_up":"IN_TRANSIT",
  "in_transit":"IN_TRANSIT","out_for_delivery":"OUT_FOR_DELIVERY",
  "delivered":"DELIVERED","attempted_delivery":"ATTEMPTED_DELIVERY",
  "failure":"FAILURE"
};

const SYNC_SKIP_STATUSES         = new Set(["DELIVERED"]);
const SYNC_RETURN_MESSAGES       = ["return process initiated"];
const SYNC_DELAY_MESSAGES        = ["departed to postex. warehouse","departed to postex warehouse"];
const SYNC_DELAY_BLOCK_MESSAGES  = [
  "delivered to customer","waiting for return","return process initiated",
  "returned at merchant warehouse","return requested"
];
const SYNC_OFD_MESSAGES = ["out for delivery"];
const SYNC_VALID_ENUMS = new Set([
  "LABEL_PURCHASED","LABEL_PRINTED","CONFIRMED","IN_TRANSIT",
  "OUT_FOR_DELIVERY","DELIVERED","ATTEMPTED_DELIVERY","FAILURE","DELAYED"
]);

// =============================================================================
// HELPERS
// =============================================================================

function syncParseTs_(tsStr) {
  if (tsStr == null) return null;
  const s = String(tsStr).trim();
  if (!s) return null;

  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = parseFloat(s);
    return new Date(n > 1e12 ? n : n * 1000);
  }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;

  const tzMatch = s.match(/([+-])(\d{2}):?(\d{2})$/);
  let offsetMin = 0;
  if (tzMatch) {
    const sign = tzMatch[1] === "-" ? -1 : 1;
    offsetMin = sign * (parseInt(tzMatch[2],10)*60 + parseInt(tzMatch[3],10));
  }
  const utcMs = Date.UTC(+m[1], +m[2]-1, +m[3], +m[4], +m[5], +m[6]) - offsetMin*60000;
  return new Date(utcMs);
}

// FIX: Calendar din ginna (PK date), ghante nahi.
// Pehle: dd = (now - ts)/86400000 fractional tha, is liye raat ko departed
// order 5 din pure hone ke baad calendar Age 6 par dikhta tha.
// Ab: sirf PK date ka farq gina jata hai, time ignore hota hai.
function syncPKDateStr_(d) {
  return Utilities.formatDate(d, "Asia/Karachi", "yyyy-MM-dd");
}
function syncCalendarDays_(ts) {
  const todayStr = Utilities.formatDate(new Date(), "Asia/Karachi", "yyyy-MM-dd");
  const tsStr = syncPKDateStr_(ts);
  const a = new Date(todayStr + "T00:00:00Z");
  const b = new Date(tsStr + "T00:00:00Z");
  return Math.round((a - b) / 86400000);
}

// ---- Reasoning helpers (Single Tracking timeline ke liye) ----
function syncFormatPK_(ts) {
  if (!ts) return "";
  try { return Utilities.formatDate(ts, "Asia/Karachi", "dd MMM yyyy, h:mm a") + " PKT"; }
  catch (e) { return String(ts); }
}
function syncBuildReasoning_(postexStatus, hist, city, rr) {
  const sindh = syncIsSindh_(city);
  const thresh = sindh ? SYNC_SINDH_DELAY_THRESHOLD_DAYS : SYNC_DELAY_THRESHOLD_DAYS;
  const regionLabel = sindh ? "Sindh" : "Other";
  const todayStr = Utilities.formatDate(new Date(), "Asia/Karachi", "yyyy-MM-dd");
  const steps = [];

  // Step 1: City & threshold
  steps.push({
    title: "City aur Limit check",
    detail: "City: " + (city || "N/A") + " -> " + regionLabel + " region, Limit: " + thresh + " din" + (sindh ? " (Sindh special)" : " (Non-Sindh / Other)"),
    outcome: "info"
  });

  // Block check
  let blocked = false, blockMsg = "";
  if (hist && hist.length) {
    for (let i = 0; i < hist.length; i++) {
      const m = (hist[i].transactionStatusMessage || "").toLowerCase();
      if (!m) continue;
      for (let b = 0; b < SYNC_DELAY_BLOCK_MESSAGES.length; b++) {
        if (m.indexOf(SYNC_DELAY_BLOCK_MESSAGES[b]) !== -1) { blocked = true; blockMsg = hist[i].transactionStatusMessage || ""; break; }
      }
      if (blocked) break;
    }
  }
  steps.push({
    title: "Delivered / Return block check",
    detail: blocked ? ("History mein yeh message mila: \"" + blockMsg + "\" — is liye DELAYED check rok diya gaya") : "History mein Delivered / Return wala message nahi mila — DELAYED check aage badha",
    outcome: blocked ? "skip" : "pass"
  });

  // Departed check
  let departed = null, departedAge = null, departedDateStr = "";
  if (!blocked && hist && hist.length) {
    for (let i = 0; i < hist.length; i++) {
      const msg = hist[i].transactionStatusMessage || "";
      const ml = msg.toLowerCase();
      let isDep = false;
      for (let k = 0; k < SYNC_DELAY_MESSAGES.length; k++) {
        if (ml.indexOf(SYNC_DELAY_MESSAGES[k]) !== -1) { isDep = true; break; }
      }
      if (!isDep) continue;
      const ts = syncParseTs_(hist[i].updatedAt);
      if (!ts) continue;
      departed = { msg: msg, time: hist[i].updatedAt || "", ts: ts };
      departedAge = syncCalendarDays_(ts);
      departedDateStr = syncPKDateStr_(ts);
      break;
    }
  }
  if (blocked) {
    steps.push({ title: "Departed (PostEx ko diya) check", detail: "Block ki wajah se check nahi hua", outcome: "skip" });
  } else if (departed) {
    const pass = departedAge >= thresh;
    steps.push({
      title: "Departed (PostEx ko diya) check",
      detail: "\"" + departed.msg + "\" — " + syncFormatPK_(departed.ts) + " (" + departedDateStr + ") | Aaj: " + todayStr + " | Age: " + departedAge + " din | Limit: " + thresh + " din | " + (pass ? (departedAge + " >= " + thresh + " hai, is liye DELAYED") : (departedAge + " < " + thresh + " hai, abhi DELAYED nahi")),
      outcome: pass ? "pass" : "fail"
    });
  } else {
    steps.push({ title: "Departed (PostEx ko diya) check", detail: "History mein 'Departed to PostEx' wala event nahi mila", outcome: "fail" });
  }

  // Stale check
  let staleDays = null, latestTs = null, latestMsg = "";
  if (hist && hist.length) {
    hist.forEach(function(e) {
      const ts2 = syncParseTs_(e.updatedAt);
      if (ts2 && (!latestTs || ts2 > latestTs)) { latestTs = ts2; latestMsg = e.transactionStatusMessage || ""; }
    });
    if (latestTs) staleDays = syncCalendarDays_(latestTs);
  }
  if (blocked) {
    steps.push({ title: "Stale (koi movement nahi) check", detail: "Block ki wajah se check nahi hua", outcome: "skip" });
  } else if (latestTs) {
    const pass = staleDays >= SYNC_STALE_THRESHOLD_DAYS;
    steps.push({
      title: "Stale (koi movement nahi) check",
      detail: "Aakhri movement: \"" + latestMsg + "\" — " + syncFormatPK_(latestTs) + " | " + staleDays + " din pehle | Stale limit: " + SYNC_STALE_THRESHOLD_DAYS + " din | " + (pass ? (staleDays + " >= " + SYNC_STALE_THRESHOLD_DAYS + ", is liye DELAYED (STALE)") : (staleDays + " < " + SYNC_STALE_THRESHOLD_DAYS + ", stale nahi")),
      outcome: pass ? "pass" : "fail"
    });
  } else {
    steps.push({ title: "Stale (koi movement nahi) check", detail: "History khali hai", outcome: "fail" });
  }

  // Final decision
  steps.push({
    title: "Final faisla (Shopify status)",
    detail: "PostEx status: \"" + (postexStatus || "N/A") + "\" -> Shopify: " + rr[0] + " | Rule: " + rr[2] + " | Message: " + rr[1],
    outcome: (rr[0] === "DELAYED" ? "pass" : "info")
  });

  return {
    city: city || "",
    sindh: sindh,
    region: regionLabel,
    threshold: thresh,
    today: todayStr,
    departed: departed ? { msg: departed.msg, time: departed.time, pkTime: syncFormatPK_(departed.ts), date: departedDateStr, ageDays: departedAge } : null,
    latest: latestTs ? { msg: latestMsg, pkTime: syncFormatPK_(latestTs), date: syncPKDateStr_(latestTs), daysAgo: staleDays } : null,
    staleDays: staleDays,
    blocked: blocked,
    blockMsg: blockMsg,
    steps: steps
  };
}

function syncIsSindh_(city) {
  if (!city) return false;
  return SYNC_SINDH_CITIES.has(String(city).trim().toLowerCase());
}

function syncGetStaleness_(hist) {
  if (!hist || !hist.length) return null;
  let latest = null;
  const now = Date.now();
  hist.forEach(e => {
    const t = syncParseTs_(e.updatedAt);
    if (t && (!latest || t > latest)) latest = t;
  });
  return latest ? (now - latest.getTime()) / 86400000 : null;
}

function syncGetOfdAge_(hist) {
  if (!hist || !hist.length) return null;
  let latest = null;
  const now = Date.now();
  hist.forEach(e => {
    const m = e.transactionStatusMessage || "";
    if (!m) return;
    const ml = m.toLowerCase();
    if (!SYNC_OFD_MESSAGES.some(t => ml.indexOf(t) !== -1)) return;
    const t = syncParseTs_(e.updatedAt);
    if (t && (!latest || t > latest)) latest = t;
  });
  return latest ? (now - latest.getTime()) / 86400000 : null;
}

function syncApplyRules_(postexStatus, hist, city) {
  function trunc(m, ml) { ml = ml || 200; return m.length <= ml ? m : m.slice(0, ml-3) + "..."; }

  if (hist && hist.length) {
    let blocked = false;
    for (let i = 0; i < hist.length; i++) {
      const m = (hist[i].transactionStatusMessage || "").toLowerCase();
      if (!m) continue;
      if (SYNC_DELAY_BLOCK_MESSAGES.some(b => m.indexOf(b) !== -1)) { blocked = true; break; }
    }
    if (!blocked) {
      const sindh  = syncIsSindh_(city);
      const thresh = sindh ? SYNC_SINDH_DELAY_THRESHOLD_DAYS : SYNC_DELAY_THRESHOLD_DAYS;
      const now    = Date.now();
      for (let i = 0; i < hist.length; i++) {
        const msg = hist[i].transactionStatusMessage || "";
        if (!msg) continue;
        const ml = msg.toLowerCase();
        if (!SYNC_DELAY_MESSAGES.some(t => ml.indexOf(t) !== -1)) continue;
        const ts = syncParseTs_(hist[i].updatedAt);
        if (!ts) continue;
        const dd = syncCalendarDays_(ts); // calendar din, fractional nahi
        if (dd >= thresh) {
          const reg = sindh ? "Sindh" : "Other";
          return ["DELAYED",
                  trunc("DELAYED: " + msg + " (" + Math.round(dd) + "d, " + reg + " " + thresh + "d)"),
                  "DELAYED"];
        }
      }
      const st = syncGetStaleness_(hist);
      if (st != null && st >= SYNC_STALE_THRESHOLD_DAYS) {
        return ["DELAYED", trunc("DELAYED: '" + postexStatus + "' " + Math.round(st) + "d stale"), "STALE"];
      }
    }
  }
  if (hist && hist.length) {
    for (let i = 0; i < hist.length; i++) {
      const m = hist[i].transactionStatusMessage || "";
      if (!m) continue;
      const ml = m.toLowerCase();
      if (SYNC_RETURN_MESSAGES.some(t => ml.indexOf(t) !== -1)) {
        return ["FAILURE", trunc("FAILED: " + m), "HISTORY"];
      }
    }
  }
  if (postexStatus === "Delivered") return ["DELIVERED", "PostEx: Delivered", "STATUS"];
  if (postexStatus === "Attempted") return ["ATTEMPTED_DELIVERY", "PostEx: Attempted", "ACTION"];
  if (postexStatus === "Out For Delivery") {
    const oa = syncGetOfdAge_(hist);
    if (oa != null && oa >= SYNC_OFD_DELAY_THRESHOLD_DAYS) {
      return ["ATTEMPTED_DELIVERY", trunc("OFD " + Math.round(oa) + "d -> attempted"), "ACTION"];
    }
    return ["OUT_FOR_DELIVERY", "PostEx: OFD", "ACTION"];
  }
  let ss = SYNC_POSTEX_STATUS_MAP[postexStatus];
  if (!ss) {
    const sl = String(postexStatus || "").toLowerCase();
    if ((sl.indexOf("en-route to") !== -1 || sl.indexOf("en route to") !== -1) &&
        sl.indexOf("warehouse") !== -1) {
      return ["IN_TRANSIT", trunc("PostEx: " + postexStatus), "MAPPED"];
    }
    ss = "IN_TRANSIT";
  }
  return [ss, trunc("PostEx: " + postexStatus), "MAPPED"];
}

function syncExtractPostex_(order) {
  const na = order.note_attributes || [];
  let cn = null, tn = null;
  na.forEach(a => {
    if (a.name === "hxs_courier_name")           cn = a.value;
    else if (a.name === "hxs_courier_tracking")  tn = a.value;
  });
  if (cn && cn.indexOf("PostEx") !== -1 && tn) return [tn, cn];

  const ffs = order.fulfillments || [];
  if (ffs.length) {
    const f  = ffs[0];
    const tc = f.tracking_company || "";
    const ft = f.tracking_number  || "";
    if (ft && tc.indexOf("PostEx") !== -1) return [ft, tc];
  }
  return null;
}

function syncGetShipmentStatus_(order) {
  const ffs = order.fulfillments || [];
  if (!ffs.length) return "UNKNOWN";
  const ss = ffs[0].shipment_status;
  return ss ? (SYNC_SHIPMENT_STATUS_MAP[ss] || "UNKNOWN") : "UNKNOWN";
}

function syncGetFid_(order) {
  const ffs = order.fulfillments || [];
  if (!ffs.length) return null;
  const active = ffs.filter(f => f.status !== "cancelled");
  if (active.length) {
    const fid = active[active.length - 1].id;
    if (fid != null) return String(fid);
  }
  const fid2 = ffs[0].id;
  return fid2 != null ? String(fid2) : null;
}

// =============================================================================
// FETCH / API
// =============================================================================

function syncFetchOrders_(token, minDt, maxDt, logs) {
  const base = getProp_("SHOPIFY_API_URL").replace(/\/+$/, "");
  const hdr  = { "X-Shopify-Access-Token": token };
  let url = base + "/orders.json" +
            "?limit=" + SYNC_PAGE_LIMIT +
            "&status=any&fulfillment_status=fulfilled" +
            "&created_at_min=" + encodeURIComponent(minDt) +
            "&created_at_max=" + encodeURIComponent(maxDt);

  const all = [];
  let guard = 0;

  while (url && guard < 60) {
    guard++;
    let res = null;
    for (let att = 0; att <= SYNC_MAX_RETRIES; att++) {
      try {
        res = UrlFetchApp.fetch(url, { method: "get", headers: hdr, muteHttpExceptions: true });
        if (res.getResponseCode() === 429) { Utilities.sleep(SYNC_RATE_LIMIT_WAIT_S * 1000); continue; }
        break;
      } catch (e) { Utilities.sleep(SYNC_RATE_LIMIT_WAIT_S * 1000); }
    }
    if (!res || res.getResponseCode() !== 200) {
      logs.push("Fetch error HTTP " + (res ? res.getResponseCode() : "?"));
      return all;
    }

    const orders = (JSON.parse(res.getContentText()).orders) || [];
    all.push.apply(all, orders);
    if (orders.length) logs.push("  Page: +" + orders.length + " (total " + all.length + ")");

    const hs = res.getAllHeaders();
    let linkHeader = "";
    Object.keys(hs).forEach(k => {
      if (k.toLowerCase() === "link") linkHeader = Array.isArray(hs[k]) ? hs[k][0] : hs[k];
    });

    url = null;
    if (linkHeader && linkHeader.indexOf('rel="next"') !== -1) {
      linkHeader.split(",").forEach(p => {
        if (p.indexOf('rel="next"') !== -1) {
          const m = p.match(/<([^>]+)>/);
          if (m) url = m[1];
        }
      });
    }
    Utilities.sleep(SYNC_PAGE_DELAY_MS);
  }
  return all;
}

function syncBulkTrack_(tns, logs) {
  const token = getProp_("POSTEX_TOKEN");
  const out = {};
  if (!token) return out;

  for (let i = 0; i < tns.length; i += SYNC_BULK_BATCH_SIZE) {
    const batch = tns.slice(i, i + SYNC_BULK_BATCH_SIZE);
    const bnum  = Math.floor(i / SYNC_BULK_BATCH_SIZE) + 1;
    try {
      const res = UrlFetchApp.fetch(
        SYNC_POSTEX_BASE_URL + "/track-bulk-order?TrackingNumbers=" +
        encodeURIComponent(batch.join(",")),
        { method: "get", headers: { token: token }, muteHttpExceptions: true }
      );
      if (res.getResponseCode() === 200) {
        const body = JSON.parse(res.getContentText());
        (body.dist || []).forEach(item => {
          const tr = item.trackingResponse;
          if (tr) out[item.trackingNumber || ""] = tr;
        });
      }
      logs.push("  Batch " + bnum + ": " + Object.keys(out).length + " tracked");
    } catch (e) { logs.push("  Batch " + bnum + " error: " + e.message); }
    if (i + SYNC_BULK_BATCH_SIZE < tns.length) Utilities.sleep(500);
  }
  return out;
}

function syncUpdateFulfillment_(token, fid, status, message) {
  if (!SYNC_VALID_ENUMS.has(status)) return false;

  let msg = String(message)
    .replace(/\\/g, "\\\\").replace(/"/g, '\\"')
    .replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
  if (msg.length > 200) msg = msg.slice(0, 197) + "...";

  const happened = Utilities.formatDate(new Date(), "Asia/Karachi", "yyyy-MM-dd'T'HH:mm:ssXXX");
  const mutation =
    'mutation{fulfillmentEventCreate(fulfillmentEvent:{' +
    'fulfillmentId:"gid://shopify/Fulfillment/' + fid + '",' +
    'status:' + status + ',happenedAt:"' + happened + '",message:"' + msg + '"' +
    '}){fulfillmentEvent{id status}userErrors{field message}}}';

  const base = getProp_("SHOPIFY_API_URL").replace(/\/+$/, "");

  for (let att = 0; att <= SYNC_MAX_RETRIES; att++) {
    try {
      const res = UrlFetchApp.fetch(base + "/graphql.json", {
        method: "post",
        contentType: "application/json",
        headers: { "X-Shopify-Access-Token": token },
        payload: JSON.stringify({ query: mutation }),
        muteHttpExceptions: true
      });
      if (res.getResponseCode() === 429) { Utilities.sleep(SYNC_RATE_LIMIT_WAIT_S * 1000); continue; }
      if (res.getResponseCode() !== 200) return false;

      const d = JSON.parse(res.getContentText());
      if (d.errors) return false;
      const ue = (((d.data || {}).fulfillmentEventCreate || {}).userErrors) || [];
      return ue.length === 0;
    } catch (e) { Utilities.sleep(SYNC_RATE_LIMIT_WAIT_S * 1000); }
  }
  return false;
}

// =============================================================================
// PUBLIC — MAIN SYNC
// =============================================================================

function syncRunSync(days) {
  days = parseInt(days, 10) || 90;

  const logs = [];
  function LOG(m) {
    const ts = Utilities.formatDate(new Date(), "Asia/Karachi", "HH:mm:ss");
    logs.push("[" + ts + "] " + m);
  }

  const t0 = Date.now();
  const result = {
    updated: 0, skipped: 0, errors: 0,
    breakdown: {}, elapsed: 0, active: 0,
    csv_row_count: 0, csv_rows: [], logs: logs
  };

  try {
    LOG("Sync: " + days + " days");
    const token = getToken();
    if (!token) { LOG("FATAL: No token"); result.error = "AUTH FAILED"; return result; }

    const now   = new Date();
    const minDt = new Date(now.getTime() - days * 86400000).toISOString();
    const maxDt = now.toISOString();
    LOG("Fetching orders...");

    const orders = syncFetchOrders_(token, minDt, maxDt, logs);
    LOG("Fetched: " + orders.length + " orders");

    const active = [];
    orders.forEach(o => {
      if (!syncExtractPostex_(o)) return;
      if (SYNC_SKIP_STATUSES.has(syncGetShipmentStatus_(o))) return;
      if (!syncGetFid_(o)) return;
      active.push(o);
    });
    LOG("Active PostEx: " + active.length);
    result.active = active.length;

    if (!active.length) {
      result.elapsed = Math.round((Date.now() - t0) / 1000);
      result.msg = "No active orders";
      return result;
    }

    const tns = active.map(o => syncExtractPostex_(o)[0]).filter(Boolean);
    LOG("Bulk tracking " + tns.length + "...");
    const tdata = syncBulkTrack_(tns, logs);
    LOG("PostEx data: " + Object.keys(tdata).length);

    const csvRows = [];
    const bd      = {};

    for (let i = 0; i < active.length; i++) {
      const o     = active[i];
      const pi    = syncExtractPostex_(o);
      if (!pi) continue;
      const tn    = pi[0];
      const oname = o.name || "?";
      const ti    = tdata[tn];

      if (!ti) {
        result.skipped++;
        csvRows.push({ order: oname, tracking: tn, postex_status: "N/A",
                       shopify_status: "N/A", message: "No data", rule: "SKIP" });
        continue;
      }

      const ps   = ti.transactionStatus || "";
      const hist = ti.transactionStatusHistory || [];
      const city = ti.city || "";

      let departed = false;
      for (let k = 0; k < hist.length; k++) {
        const m = (hist[k].transactionStatusMessage || "").toLowerCase();
        if (SYNC_DELAY_MESSAGES.some(t => m.indexOf(t) !== -1)) { departed = true; break; }
      }

      if (!departed) {
        const cs = syncGetShipmentStatus_(o);
        if (cs === "LABEL_PURCHASED") { result.skipped++; continue; }
        const fid = syncGetFid_(o);
        if (fid) {
          const ok = syncUpdateFulfillment_(token, fid, "LABEL_PURCHASED", "NOT_DEPARTED: " + ps);
          if (ok) { result.updated++; bd["FIX_LABEL"] = (bd["FIX_LABEL"] || 0) + 1; }
          else result.errors++;
        } else result.skipped++;
        continue;
      }

      const rr = syncApplyRules_(ps, hist, city);
      const ss = rr[0], msg = rr[1], rule = rr[2];
      const cs = syncGetShipmentStatus_(o);
      const fid = syncGetFid_(o);
      if (!fid) { result.errors++; continue; }

      if (ss === cs) {
        result.skipped++;
        csvRows.push({ order: oname, tracking: tn, postex_status: ps,
                       shopify_status: ss, message: msg, rule: rule + "(skip)" });
        continue;
      }

      const ok = syncUpdateFulfillment_(token, fid, ss, msg);
      if (ok) {
        result.updated++;
        let bk = "MAPPED";
        if (ss === "FAILURE") bk = "FAILED";
        else if (ss === "ATTEMPTED_DELIVERY") bk = "ATTEMPTED";
        else if (rule === "DELAYED") bk = "DELAYED";
        else if (rule === "STALE")   bk = "STALE";
        else if (ss === "DELIVERED") bk = "DELIVERED";
        bd[bk] = (bd[bk] || 0) + 1;
        csvRows.push({ order: oname, tracking: tn, postex_status: ps,
                       shopify_status: ss, message: msg, rule: rule });
        Utilities.sleep(SYNC_GRAPHQL_DELAY_MS);
      } else {
        result.errors++;
      }
    }

    result.breakdown     = bd;
    result.csv_row_count = csvRows.length;
    result.csv_rows      = csvRows;
    result.elapsed       = Math.round((Date.now() - t0) / 1000);
    LOG("DONE: " + result.elapsed + "s | Upd:" + result.updated +
        " Skip:" + result.skipped + " Err:" + result.errors);

  } catch (e) {
    LOG("FATAL: " + e.message);
    result.error = e.message;
  }
  return result;
}

// =============================================================================
// PUBLIC — SINGLE TRACKING
// =============================================================================

function syncTrackSingle(tn) {
  try {
    const res = UrlFetchApp.fetch(
      SYNC_POSTEX_BASE_URL + "/track-order/" + encodeURIComponent(tn),
      { method: "get", headers: { token: getProp_("POSTEX_TOKEN") }, muteHttpExceptions: true }
    );
    if (res.getResponseCode() !== 200) return { error: "HTTP " + res.getResponseCode() };

    const d = JSON.parse(res.getContentText()).dist;
    if (!d) return { error: "No data" };

    const hist = d.transactionStatusHistory || [];
    const city = d.city || d.cityName || "";
    const rr   = syncApplyRules_(d.transactionStatus || "", hist, city);
    const reasoning = syncBuildReasoning_(d.transactionStatus || "", hist, city, rr);

    // Full timeline — sab events, newest pehle, har event ke saath reasoning note
    const historyFull = hist.slice().reverse().map(function(h) {
      const msg = h.transactionStatusMessage || "";
      const ml = msg.toLowerCase();
      const ts = syncParseTs_(h.updatedAt);
      const ageDays = ts ? syncCalendarDays_(ts) : null;
      let isDeparted = false;
      for (let k = 0; k < SYNC_DELAY_MESSAGES.length; k++) {
        if (ml.indexOf(SYNC_DELAY_MESSAGES[k]) !== -1) { isDeparted = true; break; }
      }
      let isBlockedMsg = false;
      for (let b = 0; b < SYNC_DELAY_BLOCK_MESSAGES.length; b++) {
        if (ml.indexOf(SYNC_DELAY_BLOCK_MESSAGES[b]) !== -1) { isBlockedMsg = true; break; }
      }
      let isOFD = false;
      for (let o = 0; o < SYNC_OFD_MESSAGES.length; o++) {
        if (ml.indexOf(SYNC_OFD_MESSAGES[o]) !== -1) { isOFD = true; break; }
      }
      let note = "";
      if (isDeparted && reasoning.departed && reasoning.departed.msg === msg) {
        note = reasoning.departed.ageDays >= reasoning.threshold
          ? "Yeh wohi event hai jis se Age gini jati hai. Age " + reasoning.departed.ageDays + " din, Limit " + reasoning.threshold + " din — is liye DELAYED"
          : "Yeh wohi event hai jis se Age gini jati hai. Age " + reasoning.departed.ageDays + " din, Limit " + reasoning.threshold + " din — abhi DELAYED nahi";
      } else if (isBlockedMsg) {
        note = "Yeh message DELAYED check ko rokta hai (Delivered / Return)";
      } else if (isOFD) {
        note = "Out For Delivery wala event";
      }
      return {
        msg: msg,
        time: h.updatedAt || "",
        pkTime: ts ? syncFormatPK_(ts) : (h.updatedAt || ""),
        date: ts ? syncPKDateStr_(ts) : "",
        ageDays: ageDays,
        isDeparted: isDeparted,
        isBlockedMsg: isBlockedMsg,
        isOFD: isOFD,
        note: note
      };
    });

    return {
      tracking: String(tn),
      status:  d.transactionStatus,
      name:    d.customerName,
      phone:   d.customerPhone,
      address: d.deliveryAddress,
      cod:     d.invoicePayment,
      city:    city,
      sindh:   reasoning.sindh,
      shopify_status: rr[0],
      rule: rr[2],
      message: rr[1],
      reasoning: reasoning,
      history: historyFull,
      historyCount: historyFull.length
    };
  } catch (e) { return { error: e.message }; }
}

// =============================================================================
// PUBLIC — REVIEWED MANUAL OVERRIDE
// =============================================================================

const SYNC_OVERRIDE_REVIEW_TTL_S = 300;
const SYNC_OVERRIDE_STAFF_PROPERTY = "SYNC_OVERRIDE_ALLOWED_EMAILS";
const SYNC_OVERRIDE_CACHE_PREFIX = "sync-reviewed-override-v1:";
const SYNC_OVERRIDE_TARGETS = new Set([
  "FAILURE", "DELIVERED", "OUT_FOR_DELIVERY", "IN_TRANSIT", "ATTEMPTED_DELIVERY", "DELAYED"
]);

function syncOverrideStaff_() {
  const raw = PropertiesService.getScriptProperties().getProperty(SYNC_OVERRIDE_STAFF_PROPERTY) || "";
  const staff = raw.toLowerCase().split(/[\s,;]+/).filter(Boolean);
  if (!staff.length) {
    return { error: "Manual Override is not set up. Ask your admin to set SYNC_OVERRIDE_ALLOWED_EMAILS." };
  }
  // The effective user may be the deployer for every request. Never use it to authorize visitors.
  const email = String(Session.getActiveUser().getEmail() || "").trim().toLowerCase();
  if (!email) return { error: "Could not verify your Google account. Ask your admin to check the web app’s identity settings." };
  if (staff.indexOf(email) === -1) return { error: "Your Google account is not authorized for Manual Override." };
  return { email: email };
}

function syncOverrideNameKey_(value) {
  if (typeof value !== "string") return "";
  const key = value.trim().replace(/^#/, "");
  return key && key.length <= 100 && !/[\x00-\x1f\x7f]/.test(key) ? key : "";
}

function syncOverrideId_(value) {
  if (typeof value !== "string" && (typeof value !== "number" || !Number.isSafeInteger(value))) return "";
  const id = String(value);
  return /^[1-9]\d{0,19}$/.test(id) ? id : "";
}

function syncOverrideText_(value, max) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, max) : "";
}

function syncOverrideContext_() {
  const token = getToken();
  const base = String(getProp_("SHOPIFY_API_URL") || "").trim().replace(/\/+$/, "");
  if (!token || !/^https:\/\/[^/]+\//i.test(base)) {
    return { error: "Shopify credentials or the Admin API URL are not configured." };
  }
  return { token: token, base: base };
}

function syncOverrideShopify_(ctx, path, payload) {
  const opts = {
    method: payload ? "post" : "get",
    headers: { "X-Shopify-Access-Token": ctx.token },
    muteHttpExceptions: true,
    followRedirects: false
  };
  if (payload) {
    opts.contentType = "application/json";
    opts.payload = JSON.stringify(payload);
  }
  const response = UrlFetchApp.fetch(ctx.base + path, opts);
  const code = response.getResponseCode();
  return { code: code, body: code === 200 ? JSON.parse(response.getContentText()) : null };
}

function syncOverrideLookup_(ctx, orderKey) {
  // GraphQL name search produces candidates only. The code below checks an exact name match.
  function quote(s) { return '"' + s.replace(/[\\"]/g, "\\$&") + '"'; }
  const search = "(name:" + quote("#" + orderKey) + " OR name:" + quote(orderKey) + ")";
  const response = syncOverrideShopify_(ctx, "/graphql.json", {
    query: "query FindOrderForOverride($search: String!) { orders(first: 25, query: $search) { nodes { id name } pageInfo { hasNextPage } } }",
    variables: { search: search }
  });
  if (response.code !== 200) return { error: "Shopify order lookup failed (HTTP " + response.code + ")." };
  const body = response.body || {};
  const rows = body.data && body.data.orders;
  if ((body.errors && body.errors.length) || !rows || !Array.isArray(rows.nodes) || !rows.pageInfo) {
    return { error: "Shopify could not verify this order. No changes were made." };
  }
  if (rows.pageInfo.hasNextPage !== false) {
    return { error: "Shopify returned too many possible orders. Enter the exact order name, including any prefix or suffix." };
  }
  const matches = rows.nodes.filter(row => row && syncOverrideNameKey_(row.name) === orderKey);
  if (!matches.length) return { error: "No exact Shopify order match. Check the order number; nothing was changed." };
  if (matches.length !== 1) return { error: "Order name matches more than one Shopify order. Nothing was changed." };
  const id = /^gid:\/\/shopify\/Order\/([1-9]\d{0,19})$/.exec(String(matches[0].id || ""));
  return id ? { id: id[1], name: matches[0].name.trim() } : { error: "Shopify did not return a valid order ID." };
}

function syncOverrideReadOrder_(ctx, orderId) {
  if (!syncOverrideId_(orderId)) return { error: "Invalid Shopify order reference." };
  const response = syncOverrideShopify_(ctx, "/orders/" + orderId + ".json");
  if (response.code !== 200) return { error: "Could not read Shopify order details (HTTP " + response.code + ")." };
  const order = response.body && response.body.order;
  // Prefer the full GraphQL ID when a REST numeric ID could lose precision in JSON parsing.
  const gid = order && /^gid:\/\/shopify\/Order\/([1-9]\d{0,19})$/.exec(String(order.admin_graphql_api_id || ""));
  if (!order || (gid ? gid[1] : syncOverrideId_(order.id)) !== orderId) {
    return { error: "Shopify returned inconsistent order details. Nothing was changed." };
  }
  if (order.cancelled_at) return { error: "This Shopify order has been cancelled; its status cannot be overridden here." };
  return { order: order };
}

function syncOverrideShipments_(order) {
  const rows = Array.isArray(order.fulfillments) ? order.fulfillments : [];
  return rows.filter(f => f && !/^cancell?ed$/i.test(String(f.status || "").trim())).map(f => {
    const gid = /^gid:\/\/shopify\/Fulfillment\/([1-9]\d{0,19})$/.exec(String(f.admin_graphql_api_id || ""));
    const id = gid ? gid[1] : syncOverrideId_(f.id);
    const rawTracking = (Array.isArray(f.tracking_numbers) ? f.tracking_numbers : []).concat([f.tracking_number]);
    // Tracking is a verification identifier, so keep its full value rather than a truncated label.
    const tracking = Array.from(new Set(rawTracking.map(v => typeof v === "string" ? v.trim() : "").filter(Boolean))).sort();
    // Show the fulfillment’s own status, not the batch engine’s normalized alias.
    const state = syncOverrideText_(f.shipment_status, 80).toUpperCase() || "UNKNOWN";
    return {
      id: id,
      courier: syncOverrideText_(f.tracking_company, 100),
      tracking: tracking,
      status: state,
      updatedAt: syncOverrideText_(f.updated_at, 80)
    };
  }).filter(f => f.id).sort((a, b) => a.id.localeCompare(b.id));
}

function syncOverrideView_(order) {
  const shipping = order.shipping_address || {};
  const customer = order.customer || {};
  const fullName = [customer.first_name, customer.last_name].map(n => syncOverrideText_(n, 80)).filter(Boolean).join(" ");
  const phone = [shipping.phone, order.phone, customer.phone]
    .map(value => typeof value === "string" ? value.trim() : "")
    .find(Boolean) || "";
  const added = new Date(order.created_at || "");
  const lines = Array.isArray(order.line_items) ? order.line_items.filter(Boolean) : [];
  const note = Array.isArray(order.note_attributes) ? order.note_attributes : [];
  const noteTracking = note.find(a => a && a.name === "hxs_courier_tracking");
  return {
    order: {
      name: syncOverrideText_(order.name, 104),
      customer: fullName || syncOverrideText_(shipping.name, 160),
      phone: phone,
      shippingCity: [shipping.city, shipping.province].map(n => syncOverrideText_(n, 80)).filter(Boolean).join(", "),
      placedAt: Number.isFinite(added.getTime()) ? Utilities.formatDate(added, "Asia/Karachi", "dd MMM yyyy, h:mm a") + " PKT" : "",
      total: syncOverrideText_(order.current_total_price ?? order.total_price, 40),
      currency: syncOverrideText_(order.currency, 12),
      paymentStatus: syncOverrideText_(order.financial_status, 60),
      fulfillmentStatus: syncOverrideText_(order.fulfillment_status, 60),
      noteTracking: syncOverrideText_(noteTracking && noteTracking.value, 120),
      items: lines.slice(0, 8).map(item => ({
        name: syncOverrideText_(item.name || item.title, 140) || "Item",
        quantity: Number.isSafeInteger(item.quantity) && item.quantity > 0 ? item.quantity : null
      })),
      moreItems: Math.max(0, lines.length - 8)
    },
    shipments: syncOverrideShipments_(order)
  };
}

function syncOverrideFingerprint_(view) {
  const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(view), Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(hash);
}

/** Step 1: read only. The return value contains only the fields needed for human review. */
function syncPreviewManualOverride(orderName, status) {
  try {
    const staff = syncOverrideStaff_();
    if (staff.error) return staff;
    const key = syncOverrideNameKey_(orderName);
    if (!key) return { error: "Enter an exact Shopify order number or name." };
    if (!SYNC_OVERRIDE_TARGETS.has(status)) return { error: "Choose a supported target status." };
    const ctx = syncOverrideContext_();
    if (ctx.error) return ctx;
    const match = syncOverrideLookup_(ctx, key);
    if (match.error) return match;
    const read = syncOverrideReadOrder_(ctx, match.id);
    if (read.error) return read;
    const view = syncOverrideView_(read.order);
    if (view.order.name !== match.name || syncOverrideNameKey_(view.order.name) !== key) {
      return { error: "The order name changed during lookup. Review the order again." };
    }
    // Still show the order if no shipment can be verified, but do not grant a write permit.
    const canReview = view.shipments.some(f => f.tracking.length && f.status !== status);
    let reviewKey = "";
    if (canReview) {
      const cache = CacheService.getScriptCache();
      reviewKey = Utilities.getUuid();
      cache.put(SYNC_OVERRIDE_CACHE_PREFIX + reviewKey, JSON.stringify({
        orderId: match.id, orderName: view.order.name, status: status, by: staff.email, shop: ctx.base,
        hash: syncOverrideFingerprint_(view), expiresAt: Date.now() + SYNC_OVERRIDE_REVIEW_TTL_S * 1000
      }), SYNC_OVERRIDE_REVIEW_TTL_S);
    }
    return {
      success: true,
      reviewKey: reviewKey,
      expiresInSeconds: canReview ? SYNC_OVERRIDE_REVIEW_TTL_S : 0,
      order: view.order,
      shipments: view.shipments.map(f => ({id: f.id, courier: f.courier, tracking: f.tracking, status: f.status})),
      targetStatus: status
    };
  } catch (e) {
    return { error: "Could not load the Shopify order for review. Check the app permissions and try again." };
  }
}

function syncWriteReviewedOverride_(ctx, fulfillmentId, status) {
  // Don't blindly retry a write after a network failure; Shopify may have created the event already.
  const unknown = { error: "Shopify did not confirm the update. Check the shipment in Shopify before trying again.", uncertain: true };
  try {
    const res = syncOverrideShopify_(ctx, "/graphql.json", {
      query: "mutation ApplyReviewedOverride($event: FulfillmentEventInput!) { fulfillmentEventCreate(fulfillmentEvent: $event) { fulfillmentEvent { id status } userErrors { message } } }",
      variables: { event: {
        fulfillmentId: "gid://shopify/Fulfillment/" + fulfillmentId,
        status: status,
        happenedAt: new Date().toISOString(),
        message: "Manual override: " + status
      } }
    });
    if (res.code >= 500) return unknown;
    if (res.code !== 200) return { error: "Shopify did not accept the update (HTTP " + res.code + "). Review again before retrying." };
    const body = res.body || {};
    const result = body.data && body.data.fulfillmentEventCreate;
    const userErrors = result && result.userErrors;
    if (Array.isArray(userErrors) && userErrors.length) {
      return { error: "Shopify rejected the change: " + (syncOverrideText_(userErrors[0].message, 180) || "event not accepted") };
    }
    const event = result && result.fulfillmentEvent;
    if ((body.errors && body.errors.length) || !event || !event.id || event.status !== status) return unknown;
    return { success: true, eventId: event.id };
  } catch (e) { return unknown; }
}

/** Step 2: write only with an unexpired, one-use preview for this staff member and shipment. */
function syncManualOverride(reviewKey, selectedFulfillmentId) {
  let lock = null;
  let locked = false;
  try {
    const staff = syncOverrideStaff_();
    if (staff.error) return staff;
    if (typeof reviewKey !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reviewKey)) {
      return { error: "Review the order before confirming an override." };
    }
    const selectedId = syncOverrideId_(selectedFulfillmentId);
    if (!selectedId) return { error: "Select the shipment you want to update." };
    lock = LockService.getScriptLock();
    locked = lock.tryLock(5000);
    if (!locked) return { error: "A sync or override is running. Wait for it to finish, then review the order again." };
    const cache = CacheService.getScriptCache();
    const cacheKey = SYNC_OVERRIDE_CACHE_PREFIX + reviewKey;
    const raw = cache.get(cacheKey);
    const review = raw ? JSON.parse(raw) : null;
    if (!review || review.by !== staff.email || review.expiresAt <= Date.now() || !SYNC_OVERRIDE_TARGETS.has(review.status)) {
      return { error: "This review has expired or is no longer available. Open a new review; nothing was changed." };
    }
    const ctx = syncOverrideContext_();
    if (ctx.error) return ctx;
    if (ctx.base !== review.shop) return { error: "The Shopify configuration changed. Open a new review." };
    const read = syncOverrideReadOrder_(ctx, review.orderId);
    if (read.error) return read;
    const view = syncOverrideView_(read.order);
    if (view.order.name !== review.orderName || syncOverrideFingerprint_(view) !== review.hash) {
      return { error: "Order or shipment details changed after preview. Open a new review; nothing was changed." };
    }
    const matched = view.shipments.filter(f => f.id === selectedId);
    if (matched.length !== 1 || !matched[0].tracking.length) {
      return { error: "This shipment is not uniquely verifiable with its tracking number. Nothing was changed." };
    }
    const shipment = matched[0];
    if (shipment.status === review.status) return { error: "This shipment already has the requested status." };
    if (review.expiresAt <= Date.now()) return { error: "Review expired. Open a new review; nothing was changed." };
    cache.remove(cacheKey);
    const write = syncWriteReviewedOverride_(ctx, shipment.id, review.status);
    if (!write.success) return write;
    return {
      success: true, order: view.order.name, status: review.status,
      fulfillmentId: shipment.id, tracking: shipment.tracking, eventId: write.eventId
    };
  } catch (e) {
    return { error: "The override could not be completed. Check the shipment in Shopify before retrying." };
  } finally {
    if (lock && locked) lock.releaseLock();
  }
}

// =============================================================================
// HOURLY CRON — Auto sync every hour
// =============================================================================

const SYNC_CRON_HANDLER         = "syncHourlyCron";
const SYNC_CRON_DAYS            = 180;            // rolling window each hour
const SYNC_CRON_LAST_RESULT_KEY = "SYNC_CRON_LAST_RESULT";
const SYNC_CRON_LOCK_KEY        = "SYNC_CRON_LOCK";

// -----------------------------------------------------------------------------
// PUBLIC — Install / Remove / Status (run from editor)
// -----------------------------------------------------------------------------

function syncInstallHourlyTrigger() {
  // Remove any existing one first
  syncRemoveHourlyTrigger();

  ScriptApp.newTrigger(SYNC_CRON_HANDLER)
    .timeBased()
    .everyHours(1)
    .create();

  return "✅ Hourly trigger installed — " + SYNC_CRON_HANDLER + " will run every hour";
}

function syncRemoveHourlyTrigger() {
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === SYNC_CRON_HANDLER) {
      ScriptApp.deleteTrigger(t);
      removed++;
    }
  });
  return removed > 0 ? "Removed " + removed + " trigger(s)" : "No trigger found";
}

function syncHourlyStatus() {
  const triggers = ScriptApp.getProjectTriggers();
  const installed = triggers.some(t => t.getHandlerFunction() === SYNC_CRON_HANDLER);
  const props = PropertiesService.getScriptProperties();
  const lastRaw = props.getProperty(SYNC_CRON_LAST_RESULT_KEY);

  let last = null;
  if (lastRaw) {
    try { last = JSON.parse(lastRaw); } catch (e) {}
  }

  return {
    installed: installed,
    handler:   SYNC_CRON_HANDLER,
    every:     "1 hour",
    days_window: SYNC_CRON_DAYS,
    last_run:  last ? last.finished_at : "(never)",
    last_summary: last ? {
      updated: last.updated,
      skipped: last.skipped,
      errors:  last.errors,
      active:  last.active,
      elapsed: last.elapsed
    } : null,
    last_error: last && last.error ? last.error : null,
  };
}

// -----------------------------------------------------------------------------
// CRON HANDLER — the actual function that runs every hour
// -----------------------------------------------------------------------------

function syncHourlyCron() {
  const lock = LockService.getScriptLock();

  // Prevent overlap — if previous run hasn't finished, skip this hour
  if (!lock.tryLock(10000)) {
    console.log("⏭️ Previous sync still running — skipping this hour");
    return;
  }

  const startedAt = new Date().toISOString();

  try {
    console.log("🕐 Hourly sync started at " + startedAt);

    const result = syncRunSync(SYNC_CRON_DAYS);

    const record = {
      started_at:  startedAt,
      finished_at: new Date().toISOString(),
      updated:     result.updated  || 0,
      skipped:     result.skipped  || 0,
      errors:      result.errors   || 0,
      active:      result.active   || 0,
      elapsed:     result.elapsed  || 0,
      breakdown:   result.breakdown || {},
      error:       result.error || null,
    };

    PropertiesService.getScriptProperties()
      .setProperty(SYNC_CRON_LAST_RESULT_KEY, JSON.stringify(record));

    console.log("✅ Sync done — updated:" + record.updated +
                " skipped:" + record.skipped +
                " errors:" + record.errors +
                " in " + record.elapsed + "s");
  } catch (e) {
    console.error("❌ Hourly sync failed: " + e.message);

    // Still record the failure
    const record = {
      started_at:  startedAt,
      finished_at: new Date().toISOString(),
      updated: 0, skipped: 0, errors: 1, active: 0, elapsed: 0,
      error: e.message,
    };
    PropertiesService.getScriptProperties()
      .setProperty(SYNC_CRON_LAST_RESULT_KEY, JSON.stringify(record));
  } finally {
    lock.releaseLock();
  }
}

// -----------------------------------------------------------------------------
// MANUAL TEST — Run this once from editor to make sure it works
// -----------------------------------------------------------------------------

function syncTestCron() {
  const r = syncHourlyStatus();
  Logger.log("=== CRON STATUS ===");
  Logger.log("Installed:    " + r.installed);
  Logger.log("Last run:     " + r.last_run);
  Logger.log("Last summary: " + JSON.stringify(r.last_summary));
  Logger.log("Last error:   " + (r.last_error || "(none)"));

  Logger.log("");
  Logger.log("=== RUNNING SYNC NOW (this may take a few minutes) ===");
  const t0 = Date.now();
  syncHourlyCron();
  Logger.log("Done in " + Math.round((Date.now() - t0) / 1000) + "s");
  Logger.log("Check status again: " + JSON.stringify(syncHourlyStatus()));
}

// =============================================================================
// PUBLIC — TOKEN CHECK
// =============================================================================

function syncCheckToken() {
  const t = getToken();
  return { success: !!t, preview: t ? t.slice(0, 12) + "…" : null };
}