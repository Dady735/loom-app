/* Failed Delivery Radar — instant failed-delivery email alerts.
   Har 5 minute automatic check; naya failed order (Shopify delivery_status = failure)
   milte hi sirf EK dafa email. Settings is tab ki apni hain (Failed Deliveries 24h SLA se alag).

   Is file ko Apps Script project mein nayi .gs file ke tor par add karo.
   Ye existing helpers istemal karti hai (Apps Script mein saari server files ek hi scope share karti hain):
     - getToken()                  -> Code.gs
     - fdFetchShopifyFailedOrders_ -> FailedDeliveries.gs
     - syncExtractPostex_          -> DeliveryStatusSync.gs
*/

// =============================================================================
// FAILED DELIVERY INSTANT ALERTS (naya tab) — har 5 minute check, naya failed
// order milte hi EK dafa email. Ye settings Failed Deliveries (24h SLA) se alag hain.
// =============================================================================
const FA_EMAIL_KEY = 'FA_ALERT_EMAILS';
const FA_ENABLED_KEY = 'FA_ALERT_ENABLED';
const FA_STATE_KEY = 'FA_ALERT_STATE_V1';
const FA_LOG_KEY = 'FA_ALERT_LOG_V1';
const FA_LASTCHECK_KEY = 'FA_LAST_CHECK';

function faProps_() { return PropertiesService.getScriptProperties(); }
function faRecipients_() {
  return String(faProps_().getProperty(FA_EMAIL_KEY) || '').split(/[;,\s]+/).map(s => s.trim()).filter(s => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
}
function faLoadState_() { try { return JSON.parse(faProps_().getProperty(FA_STATE_KEY) || '{}'); } catch (e) { return {}; } }
function faLoadLog_() { try { return JSON.parse(faProps_().getProperty(FA_LOG_KEY) || '[]'); } catch (e) { return []; } }
function faCustomerName_(o) {
  const c = o.customer || {};
  return c.display_name || [c.first_name, c.last_name].filter(Boolean).join(' ') || '—';
}
function faTrackingOf_(o) {
  const pi = syncExtractPostex_(o);
  if (pi && pi[0]) return String(pi[0]);
  const f = (o.fulfillments || []).find(x => x.tracking_number);
  return f ? String(f.tracking_number) : '';
}
function faOrderRow_(o, state) {
  const tracking = faTrackingOf_(o);
  const key = tracking || String(o.id);
  const st = state[key];
  return {
    order: o.name || '', tracking: tracking || '—', customer: faCustomerName_(o),
    amount: (o.total_price || '0') + ' ' + (o.currency || ''),
    firstSeen: st ? st.firstSeen : null, emailed: st ? !!st.emailed : false,
    emailedAt: st ? st.emailedAt : null
  };
}

function failedAlertDashboardData() {
  try {
    const token = getToken(); if (!token) return {error: 'Shopify authentication failed'};
    const raw = fdFetchShopifyFailedOrders_(token);
    const state = faLoadState_();
    const now = Date.now();
    let dirty = false;
    const orders = raw.map(o => {
      const tracking = faTrackingOf_(o);
      const key = tracking || String(o.id);
      if (!state[key]) {
        state[key] = {firstSeen: now, emailed: false, emailedAt: null, order: o.name || '', tracking: tracking || '—', customer: faCustomerName_(o), amount: (o.total_price || '0') + ' ' + (o.currency || '')};
        dirty = true;
      }
      return faOrderRow_(o, state);
    });
    if (dirty) faProps_().setProperty(FA_STATE_KEY, JSON.stringify(state));
    return {
      orders: orders, alerts: faLoadLog_(),
      emails: String(faProps_().getProperty(FA_EMAIL_KEY) || ''),
      enabled: faProps_().getProperty(FA_ENABLED_KEY) === '1',
      lastCheck: faProps_().getProperty(FA_LASTCHECK_KEY) || null,
      updatedAt: new Date().toISOString(), count: orders.length
    };
  } catch (e) { return {error: e.message || String(e)}; }
}

function failedAlertCheck() {
  const props = faProps_();
  props.setProperty(FA_LASTCHECK_KEY, new Date().toISOString());
  if (props.getProperty(FA_ENABLED_KEY) !== '1') return {ok: true, skipped: 'alerts disabled', emailed: 0};
  const recipients = faRecipients_();
  if (!recipients.length) return {ok: true, skipped: 'no emails saved', emailed: 0};
  const token = getToken(); if (!token) return {error: 'Shopify authentication failed'};
  const raw = fdFetchShopifyFailedOrders_(token);
  const now = Date.now();
  const state = faLoadState_();
  let log = faLoadLog_();
  const currentKeys = {};
  let emailedCount = 0;
  raw.forEach(o => {
    const tracking = faTrackingOf_(o);
    const key = tracking || String(o.id);
    currentKeys[key] = true;
    if (!state[key]) state[key] = {firstSeen: now, emailed: false, emailedAt: null, order: o.name || '', tracking: tracking || '—', customer: faCustomerName_(o), amount: (o.total_price || '0') + ' ' + (o.currency || '')};
    const st = state[key];
    st.order = o.name || st.order;
    st.tracking = tracking || st.tracking;
    st.customer = faCustomerName_(o);
    st.amount = (o.total_price || '0') + ' ' + (o.currency || '');
    if (!st.emailed) {
      const when = Utilities.formatDate(new Date(st.firstSeen), 'Asia/Karachi', 'dd MMM yyyy, hh:mm a');
      const body = 'Failed Delivery Alert\n\nOrder: ' + (o.name || '') + '\nTracking: ' + (tracking || '—') + '\nCustomer: ' + faCustomerName_(o) + '\nAmount: ' + (o.total_price || '0') + ' ' + (o.currency || '') + '\nStatus: Shopify delivery_status = failure\nPehli dafa detect: ' + when + '\n\nDashboard kholo aur order follow up karo.';
      recipients.forEach(email => MailApp.sendEmail(email, 'Failed Delivery Alert — ' + (o.name || tracking || '—'), body));
      st.emailed = true; st.emailedAt = now; emailedCount++;
      log.unshift({time: new Date(now).toISOString(), tracking: st.tracking, order: st.order, customer: st.customer, amount: st.amount, to: recipients.join(', ')});
    }
  });
  Object.keys(state).forEach(k => {
    if (!currentKeys[k] && now - (state[k].firstSeen || now) > 7 * 24 * 60 * 60 * 1000) delete state[k];
  });
  log = log.slice(0, 100);
  props.setProperty(FA_STATE_KEY, JSON.stringify(state));
  props.setProperty(FA_LOG_KEY, JSON.stringify(log));
  return {ok: true, checked: raw.length, emailed: emailedCount};
}

function failedAlertSetEmails(emails) {
  const clean = String(emails || '').split(/[;,\s]+/).map(s => s.trim()).filter(s => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
  if (!clean.length) return {error: 'Enter at least one valid email address.'};
  faProps_().setProperty(FA_EMAIL_KEY, clean.join(','));
  return {ok: true, count: clean.length};
}
function failedAlertGetEmails() { return String(faProps_().getProperty(FA_EMAIL_KEY) || ''); }
function faDeleteTriggers_() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'failedAlertCheck').forEach(t => ScriptApp.deleteTrigger(t));
}
function failedAlertSetEnabled(on) {
  const props = faProps_();
  faDeleteTriggers_();
  if (on) {
    props.setProperty(FA_ENABLED_KEY, '1');
    ScriptApp.newTrigger('failedAlertCheck').timeBased().everyMinutes(5).create();
  } else {
    props.setProperty(FA_ENABLED_KEY, '0');
  }
  return {ok: true, enabled: !!on};
}
function failedAlertRunNow() { return failedAlertCheck(); }
function failedAlertSendTestEmail() {
  const recipients = faRecipients_();
  if (!recipients.length) return {error: 'Settings mein pehle kam az kam ek valid alert email save karein.'};
  const subject = 'Test alert — Failed Delivery Radar dashboard';
  const body = 'Yeh test email Failed Delivery Radar tab se bheji gayi hai.\n\nAb se jab bhi kisi order par Failed Delivery status mark hoga, yahan email aayegi (har 5 minute automatic check, har order par sirf ek dafa).';
  recipients.forEach(email => MailApp.sendEmail(email, subject, body));
  return {ok: true, count: recipients.length};
}
function installFailedAlertChecker() {
  if (faProps_().getProperty(FA_ENABLED_KEY) === '1') {
    faDeleteTriggers_();
    ScriptApp.newTrigger('failedAlertCheck').timeBased().everyMinutes(5).create();
  }
}


// Tab icon badge ke liye halka count (sirf Shopify failure orders ki tadaad).
function failedAlertTabCount() {
  try {
    const token = getToken(); if (!token) return {error: 'Shopify authentication failed'};
    const orders = fdFetchShopifyFailedOrders_(token);
    return {count: orders.length};
  } catch (e) { return {error: e.message || String(e)}; }
}


// Dashboard se manually ek order ka alert email dobara bhejna (History modal wala button).
function failedAlertSendManual(tracking) {
  const tn = String(tracking || '').trim();
  if (!tn) return {error: 'Missing tracking number.'};
  const recipients = faRecipients_();
  if (!recipients.length) return {error: 'Settings mein pehle kam az kam ek valid alert email save karein.'};
  try {
    const token = getToken(); if (!token) return {error: 'Shopify authentication failed'};
    const raw = fdFetchShopifyFailedOrders_(token);
    const o = raw.find(x => faTrackingOf_(x) === tn || String(x.name) === tn);
    if (!o) return {error: 'Yeh order abhi failed list mein nahi mila. Refresh karke dekho.'};
    const trackingNo = faTrackingOf_(o);
    const key = trackingNo || String(o.id);
    const now = Date.now();
    const state = faLoadState_();
    if (!state[key]) state[key] = {firstSeen: now, emailed: false, emailedAt: null, order: o.name || '', tracking: trackingNo || '—', customer: faCustomerName_(o), amount: (o.total_price || '0') + ' ' + (o.currency || '')};
    const st = state[key];
    st.order = o.name || st.order;
    st.tracking = trackingNo || st.tracking;
    st.customer = faCustomerName_(o);
    st.amount = (o.total_price || '0') + ' ' + (o.currency || '');
    const when = Utilities.formatDate(new Date(st.firstSeen), 'Asia/Karachi', 'dd MMM yyyy, hh:mm a');
    const body = 'Failed Delivery Alert\n\nOrder: ' + (o.name || '') + '\nTracking: ' + (trackingNo || '—') + '\nCustomer: ' + faCustomerName_(o) + '\nAmount: ' + (o.total_price || '0') + ' ' + (o.currency || '') + '\nStatus: Shopify delivery_status = failure\nPehli dafa detect: ' + when + '\n\nDashboard kholo aur order follow up karo.';
    recipients.forEach(email => MailApp.sendEmail(email, 'Failed Delivery Alert — ' + (o.name || trackingNo || '—'), body));
    st.emailed = true; st.emailedAt = now;
    const log = faLoadLog_();
    log.unshift({time: new Date(now).toISOString(), tracking: st.tracking, order: st.order, customer: st.customer, amount: st.amount, to: recipients.join(', '), manual: true});
    faProps_().setProperty(FA_STATE_KEY, JSON.stringify(state));
    faProps_().setProperty(FA_LOG_KEY, JSON.stringify(log.slice(0, 100)));
    return {ok: true, count: recipients.length, tracking: trackingNo || tn};
  } catch (e) { return {error: e.message || String(e)}; }
}
