/**
 * DELAY TRACKER MODULE
 * ============================================================
 * Batch tool: upload an Excel of delayed orders, review, export,
 * and push to Shopify as DELAYED fulfillment events.
 * Reuses getToken(), syncGetFid_(), syncUpdateFulfillment_()
 * from Code.gs / DeliveryStatusSync.gs (same project scope).
 * All functions prefixed delayTracker* to avoid collisions.
 * ============================================================
 */

const DELAY_TRACKER_SINDH_CITIES = new Set([
  'karachi','hyderabad','sukkur','larkana','mirpur khas','nawabshah',
  'shaheed benazirabad','jacobabad','shikarpur','khairpur','ghotki',
  'dadu','jamshoro','badin','thatta','sujawal','matiari','sanghar',
  'tando adam','tando allahyar','tando muhammad khan','umerkot','mithi',
  'kandhkot','kashmore','qambar','shahdadkot','naushahro feroze',
  'moro','pano aqil','rohri','kotri','sehwan','hala','sakrand',
  'shahpur chakar','sinjhoro','khipro','digri','jhudo','kunri',
  'samaro','chhor','daharki','mirpur mathelo','ubauro','ranipur',
  'gambat','kingri','sobhodero','garhi yasin','lakhi','dokri',
  'ratodero','bakrani','mehar','johi','thul','garhi khairo','matli',
  'talhar','tando bago','golarchi','mirpur bathoro','jati','gharo','makli'
]);

// =============================================================================
// PUBLIC — SYNC SELECTED ORDERS TO SHOPIFY AS DELAYED
// =============================================================================

function delayTrackerSyncToShopify(items) {
  try {
    const token = getToken();
    if (!token) return { error: "AUTH FAILED — could not get Shopify token" };

    if (!items || !items.length) return { error: "No orders to sync" };

    const base = getProp_("SHOPIFY_API_URL").replace(/\/+$/, "");
    if (!base) return { error: "SHOPIFY_API_URL not set" };

    const results = [];
    let success = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const cleanName = String(item.id || "").replace(/#/g, "").trim();
      const days = parseInt(item.days, 10) || 0;

      if (!cleanName) {
        results.push({ id: item.id, ok: false, error: "missing order id" });
        continue;
      }

      try {
        // Fetch order by name
        const res = UrlFetchApp.fetch(
          base + "/orders.json?name=" + encodeURIComponent(cleanName) + "&status=any&limit=10",
          { method: "get", headers: { "X-Shopify-Access-Token": token }, muteHttpExceptions: true }
        );

        if (res.getResponseCode() === 429) {
          Utilities.sleep(12000);
          i--;  // retry this item
          continue;
        }
        if (res.getResponseCode() !== 200) {
          results.push({ id: item.id, ok: false, error: "HTTP " + res.getResponseCode() });
          continue;
        }

        const orders = (JSON.parse(res.getContentText()).orders) || [];
        if (!orders.length) {
          results.push({ id: item.id, ok: false, error: "not found" });
          continue;
        }

        let target = null;
        for (let j = 0; j < orders.length; j++) {
          if (String(orders[j].name || "").replace(/#/g, "") === cleanName) {
            target = orders[j];
            break;
          }
        }
        if (!target) target = orders[0];

        const fid = syncGetFid_(target);
        if (!fid) {
          results.push({ id: item.id, ok: false, error: "no active fulfillment" });
          continue;
        }

        const msg = "Report Analysis: Delayed for " + days + " days.";
        const ok = syncUpdateFulfillment_(token, fid, "DELAYED", msg);

        if (ok) {
          success++;
          results.push({ id: item.id, ok: true });
        } else {
          results.push({ id: item.id, ok: false, error: "fulfillmentEventCreate failed" });
        }

        Utilities.sleep(200);
      } catch (e) {
        results.push({ id: item.id, ok: false, error: e.message });
      }
    }

    return { success: success, total: items.length, results: results };
  } catch (e) {
    return { error: e.message };
  }
}

// =============================================================================
// PUBLIC — SINDH CITY CHECK (for client-side fallback / debug)
// =============================================================================

function delayTrackerIsSindh(city) {
  if (!city) return false;
  return DELAY_TRACKER_SINDH_CITIES.has(String(city).trim().toLowerCase());
}