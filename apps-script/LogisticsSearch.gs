/**
 * LOGISTICS SEARCHING BACKEND
 * ============================================================
 * Shopify + PostEx + Rocket courier search by any identifier.
 * Reuses getToken() and getProp_() from Code.gs (same project scope).
 * All functions prefixed search* / SEARCH_* to avoid collisions.
 * ============================================================
 */

const SEARCH_POSTEX_BASE_URL   = "https://api.postex.pk/services/integration/api/order/v1";
const SEARCH_ROCKET_TRACK_URL  = "https://client.rocketcourier.pk/trackingapi";
const SEARCH_ROCKET_CHARGE_URL = "https://client.rocketcourier.pk/charges";
// -----------------------------------------------------------------------------
// CREDENTIALS — Script Properties only. No secrets are stored in this file.
// Set them in the Apps Script editor:
//   Project Settings (gear icon) → Script Properties → Add script property
//     ROCKET_TOKEN      = <your Rocket courier API token>
//     ROCKET_CLIENT_ID  = <your Rocket client id>
// -----------------------------------------------------------------------------
const SEARCH_ROCKET_CREDS_ERROR =
  "Rocket credentials missing — set ROCKET_TOKEN and ROCKET_CLIENT_ID in " +
  "Project Settings → Script Properties.";

/**
 * Reads the Rocket credentials from Script Properties.
 * Returns { token, clientId, ok, error }.
 */
function searchRocketCreds_() {
  const props    = PropertiesService.getScriptProperties();
  const token    = String(props.getProperty("ROCKET_TOKEN")     || "").trim();
  const clientId = String(props.getProperty("ROCKET_CLIENT_ID") || "").trim();

  if (!token || !clientId) {
    console.error("searchRocketCreds_: " + SEARCH_ROCKET_CREDS_ERROR);
    return { token: "", clientId: "", ok: false, error: SEARCH_ROCKET_CREDS_ERROR };
  }
  return { token: token, clientId: clientId, ok: true, error: "" };
}

function searchBaseUrl_() {
  return getProp_("SHOPIFY_API_URL").replace(/\/+$/, "");
}

// =============================================================================
// CLASSIFY INPUT
// =============================================================================

function searchClassifyInput_(q) {
  const upper = String(q).toUpperCase().trim();
  if (upper.indexOf("KI") === 0) return "rocket_tracking";
  if (/^\d+$/.test(q) && q.length > 12) return "postex_tracking";
  if (/^\d+$/.test(q) && q.length >= 7 && q.length <= 10) return "possible_rocket_tracking";
  if (/^\d+$/.test(q) && q.length <= 6) return "order_number";
  if (/^\d+$/.test(q) && q.length > 10) return "order_id";
  return "unknown";
}

// =============================================================================
// SHOPIFY HELPERS
// =============================================================================

function searchFetchShopifyOrder_(identifier, headers, meta) {
  try {
    const candidates = [identifier, "#" + identifier];
    for (let i = 0; i < candidates.length; i++) {
      const term = candidates[i];
      const url = searchBaseUrl_() + "/orders.json?name=" +
                  encodeURIComponent(term) + "&status=any&limit=5";
      const res = UrlFetchApp.fetch(url, {
        method: "get", headers: headers, muteHttpExceptions: true,
      });
      if (res.getResponseCode() !== 200) continue;
      const orders = (JSON.parse(res.getContentText()) || {}).orders || [];
      if (orders.length) {
        meta.shopify_lookup_method = "name:" + term;
        return orders[0];
      }
    }
    if (/^\d+$/.test(identifier)) {
      const url = searchBaseUrl_() + "/orders/" + parseInt(identifier, 10) + ".json";
      const res = UrlFetchApp.fetch(url, {
        method: "get", headers: headers, muteHttpExceptions: true,
      });
      if (res.getResponseCode() === 200) {
        const o = (JSON.parse(res.getContentText()) || {}).order;
        if (o) { meta.shopify_lookup_method = "id:" + identifier; return o; }
      }
    }
  } catch (e) { meta.shopify_error = e.message; }
  return null;
}

function searchFetchFullShopifyOrder_(orderId, headers) {
  try {
    const res = UrlFetchApp.fetch(
      searchBaseUrl_() + "/orders/" + orderId + ".json",
      { method: "get", headers: headers, muteHttpExceptions: true }
    );
    if (res.getResponseCode() === 200) {
      return (JSON.parse(res.getContentText()) || {}).order || null;
    }
  } catch (e) {}
  return null;
}

function searchDetectCourier_(order) {
  const info = { type: null, rocket_tracking: null, postex_tracking: null, company_name: null };
  const ffs = order.fulfillments || [];
  for (let i = 0; i < ffs.length; i++) {
    const f = ffs[i];
    let tn = f.tracking_number || (f.tracking_numbers && f.tracking_numbers[0]) || null;
    if (!tn) continue;
    const tnStr = String(tn).trim();
    const company = String(f.tracking_company || "").toLowerCase();

    const isRocket = company.indexOf("rocket") !== -1 ||
                     tnStr.toUpperCase().indexOf("KI") === 0 ||
                     (/^\d+$/.test(tnStr) && tnStr.length >= 7 && tnStr.length <= 10);

    const isPostex = company.indexOf("postex") !== -1 ||
                     (/^\d+$/.test(tnStr) && tnStr.length > 12);

    if (isRocket) {
      info.type = "rocket";
      info.rocket_tracking = tnStr;
      info.company_name = f.tracking_company || null;
    } else if (isPostex) {
      info.type = "postex";
      info.postex_tracking = tnStr;
      info.company_name = f.tracking_company || null;
    }
  }
  return info;
}

function searchFindShopifyForRocket_(trackingNumber, headers, meta) {
  try {
    const t0 = Date.now();
    const cache = CacheService.getScriptCache();
    const cacheKey = "sfl:" + String(trackingNumber).toUpperCase();
    const cached = cache.get(cacheKey);
    if (cached) {
      meta.shopify_lookup_cache = "HIT";
      return JSON.parse(cached);
    }
    meta.shopify_lookup_cache = "MISS";

    // Narrow window: last 90 days only
    const minDate = new Date(Date.now() - 90 * 86400000).toISOString();

    let url = searchBaseUrl_() +
              "/orders.json?status=any&limit=250" +
              "&created_at_min=" + encodeURIComponent(minDate) +
              "&fields=id,name,order_number,fulfillments";

    const all = [];
    let pageCount = 0;
    const MAX_PAGES = 4;

    // First page
    const firstRes = UrlFetchApp.fetch(url, {
      method: "get", headers: headers, muteHttpExceptions: true,
    });
    if (firstRes.getResponseCode() !== 200) {
      meta.rocket_lookup_error = "HTTP " + firstRes.getResponseCode();
      return null;
    }
    all.push.apply(all, (JSON.parse(firstRes.getContentText()).orders) || []);

    // Extract next link
    const hs = firstRes.getAllHeaders();
    let linkHeader = "";
    Object.keys(hs).forEach(k => {
      if (k.toLowerCase() === "link") linkHeader = Array.isArray(hs[k]) ? hs[k][0] : hs[k];
    });
    let nextUrl = null;
    if (linkHeader && linkHeader.indexOf('rel="next"') !== -1) {
      linkHeader.split(",").forEach(p => {
        if (p.indexOf('rel="next"') !== -1) {
          const m = p.match(/<([^>]+)>/);
          if (m) nextUrl = m[1];
        }
      });
    }

    // Early exit: check first page
    const searchUpper = String(trackingNumber).toUpperCase();
    function matchInList(list) {
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        const fs = o.fulfillments || [];
        for (let j = 0; j < fs.length; j++) {
          const f = fs[j];
          let tn = String(f.tracking_number || "").trim();
          if (!tn && f.tracking_numbers && f.tracking_numbers.length) {
            tn = String(f.tracking_numbers[0]).trim();
          }
          if (tn && tn.toUpperCase() === searchUpper) return o.id;
        }
      }
      return null;
    }

    let matchedOrderId = matchInList(all);

    // Fetch remaining pages
    if (!matchedOrderId && nextUrl) {
      let currentUrl = nextUrl;
      while (currentUrl && pageCount < MAX_PAGES - 1) {
        const r = UrlFetchApp.fetch(currentUrl, {
          method: "get", headers: headers, muteHttpExceptions: true,
        });
        if (r.getResponseCode() !== 200) break;

        const batch = (JSON.parse(r.getContentText()).orders) || [];
        all.push.apply(all, batch);

        matchedOrderId = matchInList(batch);
        if (matchedOrderId) break;

        const hs2 = r.getAllHeaders();
        let lh2 = "";
        Object.keys(hs2).forEach(k => {
          if (k.toLowerCase() === "link") lh2 = Array.isArray(hs2[k]) ? hs2[k][0] : hs2[k];
        });
        currentUrl = null;
        if (lh2 && lh2.indexOf('rel="next"') !== -1) {
          lh2.split(",").forEach(p => {
            if (p.indexOf('rel="next"') !== -1) {
              const m = p.match(/<([^>]+)>/);
              if (m) currentUrl = m[1];
            }
          });
        }
        pageCount++;
      }
    }

    meta.shopify_lookup_ms = Date.now() - t0;
    meta.shopify_pages_scanned = pageCount + 1;

    if (matchedOrderId) {
      const order = searchFetchFullShopifyOrder_(matchedOrderId, headers);
      if (order) {
        try { cache.put(cacheKey, JSON.stringify(order), 600); } catch (e) {}
      }
      return order;
    }
  } catch (e) {
    meta.rocket_lookup_error = e.message;
  }
  return null;
}

// =============================================================================
// SHOPIFY GRAPHQL — RETURN STATUS
// =============================================================================

function searchFetchReturnStatus_(orderName, meta) {
  try {
    const token = getToken();
    if (!token) {
      meta.return_graphql_error = "No Shopify token available";
      return null;
    }

    const query = 'query GetOrderReturns($query: String!) {' +
      'orders(first: 1, query: $query) {' +
        'edges { node { id name returns(first: 5) { nodes { id status name } } } }' +
      '}' +
    '}';

    const graphqlUrl = searchBaseUrl_() + "/graphql.json";

    const res = UrlFetchApp.fetch(graphqlUrl, {
      method: "post",
      contentType: "application/json",
      headers: { "X-Shopify-Access-Token": token },
      payload: JSON.stringify({ query: query, variables: { query: "name:" + orderName } }),
      muteHttpExceptions: true,
    });

    const code = res.getResponseCode();
    if (code === 401 || code === 403) {
      meta.return_graphql_error = "HTTP " + code + " — token rejected";
      return null;
    }
    if (code !== 200) {
      meta.return_graphql_error = "HTTP " + code;
      return null;
    }

    const data = JSON.parse(res.getContentText());
    if (data.errors) {
      meta.return_graphql_error = JSON.stringify(data.errors);
      return null;
    }

    const edges = (((data.data || {}).orders || {}).edges) || [];
    if (!edges.length) return null;

    const node = edges[0].node || {};
    const returns = ((node.returns || {}).nodes) || [];

    if (!returns.length) {
      return { has_returns: false, status: null, message: "No returns found for this order" };
    }

    const latest = returns[0];
    return {
      has_returns: true,
      status: latest.status,
      return_id: latest.id,
      return_name: latest.name,
      total_returns: returns.length,
      all_statuses: returns.map(r => r.status),
      meaning: searchReturnMeaning_(latest.status),
      _source: "shopify_graphql_returns_api",
    };
  } catch (e) {
    meta.return_graphql_error = e.message;
    return null;
  }
}

function searchReturnMeaning_(status) {
  const map = {
    "CLOSED":    "Return is CLOSED / Completed",
    "OPEN":      "Return is IN PROGRESS / Active",
    "PENDING":   "Return is PENDING — Awaiting action",
    "CANCELLED": "Return is CANCELLED",
  };
  return map[status] || ("Return is in '" + status + "' state");
}

// =============================================================================
// POSTEX + ROCKET
// =============================================================================

function searchFetchPostex_(trackingId, meta) {
  try {
    const url = SEARCH_POSTEX_BASE_URL + "/track-order/" + encodeURIComponent(trackingId);
    const res = UrlFetchApp.fetch(url, {
      method: "get",
      headers: { token: getProp_("POSTEX_TOKEN") },
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) {
      meta.postex_error = "HTTP " + res.getResponseCode();
      return null;
    }
    const data = JSON.parse(res.getContentText());
    if (String(data.statusCode) === "200") {
      const dist = data.dist || {};
      const out = Object.assign({}, dist);
      out._source = "postex_api";
      return out;
    }
  } catch (e) { meta.postex_error = e.message; }
  return null;
}

function searchFetchRocket_(trackingId, meta) {
  try {
    const creds = searchRocketCreds_();
    if (!creds.ok) {
      meta.rocket_error = creds.error;
      return null;
    }

    const cache = CacheService.getScriptCache();
    const cacheKey = "rocket:" + trackingId;
    const cached = cache.get(cacheKey);
    if (cached) return JSON.parse(cached);

    const payload = {
      clients: creds.clientId,
      token: creds.token,
      shipped_ref: String(trackingId),
    };

    // Parallel fetch both endpoints at once
    const requests = [
      {
        url: SEARCH_ROCKET_TRACK_URL,
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify(payload),
        muteHttpExceptions: true,
      },
      {
        url: SEARCH_ROCKET_CHARGE_URL,
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify(payload),
        muteHttpExceptions: true,
      },
    ];

    const responses = UrlFetchApp.fetchAll(requests);

    let hist = {}, fin = {};
    try { hist = JSON.parse(responses[0].getContentText()); } catch (e) {}
    try { fin  = JSON.parse(responses[1].getContentText()); } catch (e) {}

    const finData = (fin && String(fin.success) === "true" && Array.isArray(fin.data) && fin.data.length)
      ? fin.data[0] : {};

    if (Object.keys(hist).length || Object.keys(finData).length) {
      const result = { history: hist, financials: finData, _source: "rocket_api" };
      try { cache.put(cacheKey, JSON.stringify(result), 300); } catch (e) {}
      return result;
    }
  } catch (e) {
    meta.rocket_error = e.message;
  }
  return null;
}

// =============================================================================
// PUBLIC — MAIN SEARCH
// =============================================================================

function searchMetadata(query) {
  const cleanQ = String(query || "").replace(/#/g, "").trim();

  const token = getToken();
  const headers = token ? { "X-Shopify-Access-Token": token } : null;

  const meta = {
    query: cleanQ,
    query_type: searchClassifyInput_(cleanQ),
    strategy: null,
    courier_detected: null,
    timing_ms: 0,
    auth_status: headers ? "Success" : "Auth Failed",
  };

  const result = {
    shopify: null,
    postex: null,
    rocket: null,
    return_status: null,
    _meta: meta,
  };

  if (!headers) {
    meta.shopify_error = "Shopify authentication failed.";
    return result;
  }

  const t0 = Date.now();
  const qtype = meta.query_type;

  if (qtype === "order_number" || qtype === "order_id") {
    meta.strategy = "order_to_courier";
    const order = searchFetchShopifyOrder_(cleanQ, headers, meta);
    if (order) {
      result.shopify = order;
      result.return_status = searchFetchReturnStatus_(order.name || cleanQ, meta);
      const courier = searchDetectCourier_(order);
      meta.courier_detected = courier;
      if (courier.rocket_tracking) result.rocket = searchFetchRocket_(courier.rocket_tracking, meta);
      if (courier.postex_tracking) result.postex = searchFetchPostex_(courier.postex_tracking, meta);
    }
  } else if (qtype === "rocket_tracking") {
    meta.strategy = "rocket_to_shopify";
    meta.courier_detected = { type: "rocket", tracking: cleanQ };
    result.rocket = searchFetchRocket_(cleanQ, meta);
    const order = searchFindShopifyForRocket_(cleanQ, headers, meta);
    if (order) result.shopify = order;
  } else if (qtype === "postex_tracking") {
    meta.strategy = "postex_to_shopify";
    meta.courier_detected = { type: "postex", tracking: cleanQ };
    result.postex = searchFetchPostex_(cleanQ, meta);
    if (result.postex && result.postex.orderRefNumber) {
      const ref = String(result.postex.orderRefNumber).replace(/#/g, "").trim();
      const order = searchFetchShopifyOrder_(ref, headers, meta);
      if (order) result.shopify = order;
    }
  } else {
    meta.strategy = "try_all_methods";
    const order = searchFetchShopifyOrder_(cleanQ, headers, meta);
    if (order) {
      result.shopify = order;
      result.return_status = searchFetchReturnStatus_(order.name || cleanQ, meta);
      const courier = searchDetectCourier_(order);
      meta.courier_detected = courier;
      if (courier.rocket_tracking) result.rocket = searchFetchRocket_(courier.rocket_tracking, meta);
      if (courier.postex_tracking) result.postex = searchFetchPostex_(courier.postex_tracking, meta);
    } else {
      result.rocket = searchFetchRocket_(cleanQ, meta);
      result.postex = searchFetchPostex_(cleanQ, meta);
      const o2 = searchFindShopifyForRocket_(cleanQ, headers, meta);
      if (o2) result.shopify = o2;
    }
  }

  meta.timing_ms = Date.now() - t0;
  return result;
}