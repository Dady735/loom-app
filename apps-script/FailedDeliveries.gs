/* Failed Deliveries + PostEx return SLA monitor. Add this file to the Apps Script project. */
const FD_RETURN_START_TEXT = 'en route to merchant warehouse';
const FD_RETURN_CLOSED_TEXT = 'returned at merchant warehouse';
const FD_TIMER_MS = 24 * 60 * 60 * 1000;
const FD_STATE_KEY = 'FD_RETURN_SLA_STATE_V1';
const FD_EMAIL_KEY = 'FD_ALERT_EMAILS';
const FD_HIDDEN_KEY = 'FD_HIDDEN_TRACKINGS_V1';
const FD_ALERT_TIME_KEY = 'FD_ALERT_TIME_KARACHI';

function fdFetchShopifyFailedOrders_(token) {
  const base=String(getProp_("SHOPIFY_API_URL")||"").replace(/\/+$/,"");
  const search='-return_status:"returned,in_progress,return_requested" delivery_status:"failure"';
  const query='query FailedOrders($search:String!,$after:String){orders(first:100,query:$search,after:$after,sortKey:CREATED_AT,reverse:true){nodes{id legacyResourceId name totalPriceSet{shopMoney{amount currencyCode}} customer{displayName firstName lastName} returnStatus returns(first:10){nodes{status}} noteAttributes:customAttributes{ name:key value } fulfillments{id status trackingInfo{number company}}} pageInfo{hasNextPage endCursor}}}';
  let after=null,all=[],guard=0;
  while(guard++<30){
    const res=UrlFetchApp.fetch(base+'/graphql.json',{method:'post',contentType:'application/json',headers:{'X-Shopify-Access-Token':token},payload:JSON.stringify({query:query,variables:{search:search,after:after}}),muteHttpExceptions:true});
    if(res.getResponseCode()!==200)throw new Error('Shopify GraphQL HTTP '+res.getResponseCode()+': '+res.getContentText().slice(0,300));
    const body=JSON.parse(res.getContentText());
    if(body.errors&&body.errors.length)throw new Error('Shopify GraphQL: '+body.errors.map(e=>e.message).join('; '));
    const conn=body.data&&body.data.orders;if(!conn)throw new Error('Shopify returned no orders data.');
    (conn.nodes||[]).forEach(n=>{
      const fs=n.fulfillments||[];
      all.push({id:n.legacyResourceId,name:n.name,total_price:n.totalPriceSet&&n.totalPriceSet.shopMoney&&n.totalPriceSet.shopMoney.amount,currency:n.totalPriceSet&&n.totalPriceSet.shopMoney&&n.totalPriceSet.shopMoney.currencyCode,return_status:n.returnStatus,return_closed:!!((n.returns&&n.returns.nodes||[]).length&&(n.returns.nodes||[]).every(r=>String(r.status).toUpperCase()==='CLOSED')),customer:n.customer?{first_name:n.customer.firstName,last_name:n.customer.lastName,display_name:n.customer.displayName}:null,note_attributes:n.noteAttributes||[],fulfillments:fs.map(f=>({id:String(f.id||'').split('/').pop(),status:String(f.status||'').toLowerCase(),tracking_number:(f.trackingInfo||[]).map(t=>t.number).filter(Boolean)[0]||'',tracking_company:(f.trackingInfo||[]).map(t=>t.company).filter(Boolean)[0]||''}))});
    });
    if(!conn.pageInfo.hasNextPage)break;
    after=conn.pageInfo.endCursor;
  }
  return all;
}

function fdTrackSingle_(tracking, token) {
  try {
    const res = UrlFetchApp.fetch(SYNC_POSTEX_BASE_URL + "/track-order/" + encodeURIComponent(tracking), {method:"get", headers:{token:token}, muteHttpExceptions:true});
    if (res.getResponseCode() !== 200) return null;
    const body = JSON.parse(res.getContentText());
    return body.dist || null;
  } catch (e) { return null; }
}

function failedDeliveryDashboardData(options) {
  const sendAlerts = options === true || !!(options && options.sendAlerts);
  try {
    const token=getToken(); if(!token)return {error:'Shopify authentication failed'};
    const orders=fdFetchShopifyFailedOrders_(token);
    const active=orders.map(o=>({o:o,pi:syncExtractPostex_(o)})).filter(x=>x.pi);
    const logs=[],track=syncBulkTrack_(active.map(x=>x.pi[0]),logs);
    const now=Date.now(),props=PropertiesService.getScriptProperties();
    let state={};try{state=JSON.parse(props.getProperty(FD_STATE_KEY)||'{}')}catch(e){}
    const hidden=JSON.parse(props.getProperty(FD_HIDDEN_KEY)||'[]');
    const hiddenSet=new Set(hidden);
    const out=[];
    active.forEach(({o,pi})=>{
      if(hiddenSet.has(String(pi[0])))return;
      let tr=track[pi[0]]||{};
      let hist=tr.transactionStatusHistory||[];
      const findStart=arr=>arr.find(h=>{const m=String(h.transactionStatusMessage||'').toLowerCase();return m.includes(FD_RETURN_START_TEXT)||m.includes('return to merchant warehouse');});
      const findClosed=arr=>arr.find(h=>String(h.transactionStatusMessage||'').toLowerCase().includes(FD_RETURN_CLOSED_TEXT));
      // Bulk tracking may omit the detailed timeline; fetch the single-order timeline for return parcels.
      const bulkHay=(String(tr.transactionStatus||'')+' '+hist.map(h=>h.transactionStatusMessage||'').join(' ')).toLowerCase();
      if((!findStart(hist)||!findClosed(hist))&&/return|warehouse/.test(bulkHay)){const single=fdTrackSingle_(pi[0],token);if(single){tr=single;hist=single.transactionStatusHistory||hist;}}
      const status=String(tr.transactionStatus||'Shopify Failed delivery');
      const hay=(status+' '+hist.map(h=>h.transactionStatusMessage||'').join(' ')).toLowerCase();
      const key=String(o.id)+'_'+pi[0];
      const closedEvent=findClosed(hist);
      let startEvent=findStart(hist);
      // If PostEx only retained the final return scan, still show a completed timer instead of a blank.
      if(!startEvent&&closedEvent)startEvent=closedEvent;
      const closed=!!o.return_closed;
      if(startEvent&&!state[key]){const when=startEvent.updatedAt||startEvent.transactionStatusDate||startEvent.transactionDate||startEvent.date;state[key]={startedAt:when?(new Date(when).getTime()||now):now,alerted:false,order:o.name,tracking:pi[0],customer:o.customer&& (o.customer.display_name||[o.customer.first_name,o.customer.last_name].filter(Boolean).join(' ')),amount:o.total_price,currency:o.currency,status:status};}
      const timer=state[key];
      if(timer){timer.status=status;timer.closed=closed;if(sendAlerts&&!timer.closed&&now-timer.startedAt>=FD_TIMER_MS){const today=Utilities.formatDate(new Date(now),'Asia/Karachi','yyyy-MM-dd');if(timer.lastAlertDate!==today){fdSendOwnerAlerts_(o,pi[0],status,timer.startedAt);timer.lastAlertDate=today;timer.alerted=true;}}}
      const customer=o.customer||{};
      const ageHours=timer&&timer.startedAt?Math.max(0,Math.floor((now-timer.startedAt)/3600000)):null;
      out.push({order:o.name||'',tracking:pi[0],returnAge:ageHours==null?null:Math.floor(ageHours/24)+'d '+(ageHours%24)+'h',customer:customer.display_name||[customer.first_name,customer.last_name].filter(Boolean).join(' ')||'—',amount:(o.total_price||'0')+' '+(o.currency||''),status:status,startedAt:timer?timer.startedAt:null,deadline:timer?timer.startedAt+FD_TIMER_MS:null,closed:!!(timer&&timer.closed),alerted:!!(timer&&timer.alerted)});
    });
    props.setProperty(FD_STATE_KEY,JSON.stringify(state));
    return {orders:out,updatedAt:new Date().toISOString(),count:out.length};
  } catch(e){return {error:e.message||String(e)}}
}


function failedDeliveryHideOrder(tracking){
  const tn=String(tracking||'').trim();if(!tn)return {error:'Missing tracking number.'};
  const props=PropertiesService.getScriptProperties();let list=[];try{list=JSON.parse(props.getProperty(FD_HIDDEN_KEY)||'[]')}catch(e){}
  if(list.indexOf(tn)<0)list.push(tn);props.setProperty(FD_HIDDEN_KEY,JSON.stringify(list));return {ok:true};
}

function fdSendOwnerAlerts_(order,tracking,status,startedAt){
  const recipients=String(PropertiesService.getScriptProperties().getProperty(FD_EMAIL_KEY)||'').split(/[;,\s]+/).map(s=>s.trim()).filter(s=>/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
  if(!recipients.length)return;
  const body='PostEx return SLA exceeded 24 hours.\nOrder: '+(order.name||order.order_number)+'\nTracking: '+tracking+'\nCustomer: '+((order.customer||{}).first_name||'')+' '+((order.customer||{}).last_name||'')+'\nCurrent courier status: '+status+'\nTimer started: '+new Date(startedAt).toString();
  recipients.forEach(email=>MailApp.sendEmail(email,'PostEx return overdue — '+(order.name||tracking),body));
}
function failedDeliverySetAlertEmails(emails){
  const clean=String(emails||'').split(/[;,\s]+/).map(s=>s.trim()).filter(s=>/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
  if(!clean.length)return {error:'Enter at least one valid email address.'};
  PropertiesService.getScriptProperties().setProperty(FD_EMAIL_KEY,clean.join(','));
  return {ok:true,count:clean.length};
}
function failedDeliveryGetAlertEmails(){return PropertiesService.getScriptProperties().getProperty(FD_EMAIL_KEY)||'';}
function fdCreateDailyAlertTrigger_(timeText){
  const parts=String(timeText||'00:00').split(':');const hour=parseInt(parts[0],10),minute=parseInt(parts[1],10);
  if(!Number.isInteger(hour)||hour<0||hour>23||!Number.isInteger(minute)||minute<0||minute>59)throw new Error('Invalid daily alert time.');
  ScriptApp.getProjectTriggers().filter(t=>['failedDeliveryDashboardData','failedDeliveryDailyAlertCheck'].includes(t.getHandlerFunction())).forEach(t=>ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('failedDeliveryDailyAlertCheck').timeBased().atHour(hour).nearMinute(minute).everyDays(1).create();
}
function failedDeliverySetAlertSchedule(timeText){
  const v=String(timeText||'').trim();if(!/^([01]?[0-9]|2[0-3]):[0-5][0-9]$/.test(v))return {error:'Choose a valid time.'};
  const parts=v.split(':');const normalized=('0'+parseInt(parts[0],10)).slice(-2)+':'+parts[1];
  PropertiesService.getScriptProperties().setProperty(FD_ALERT_TIME_KEY,normalized);
  try{fdCreateDailyAlertTrigger_(normalized);return {ok:true,time:normalized}}catch(e){return {error:e.message||String(e)}}
}
function failedDeliveryGetAlertSchedule(){return PropertiesService.getScriptProperties().getProperty(FD_ALERT_TIME_KEY)||'00:00';}
function failedDeliveryDailyAlertCheck(){return failedDeliveryDashboardData({sendAlerts:true});}
function installFailedDeliveryTimer(){fdCreateDailyAlertTrigger_(failedDeliveryGetAlertSchedule());}

function failedDeliverySendTestEmail() {
  const recipients=String(PropertiesService.getScriptProperties().getProperty(FD_EMAIL_KEY)||'').split(/[;,\s]+/).map(s=>s.trim()).filter(s=>/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
  if(!recipients.length)return {error:'Settings mein pehle kam az kam ek valid alert email save karein.'};
  const subject='Test alert — Failed Deliveries dashboard';
  const body='Yeh test email Failed Deliveries dashboard se bheji gayi hai. Alert recipient settings kaam kar rahi hain.\n\nActual overdue alert tab aayega jab PostEx return-to-merchant warehouse scan ke baad 24 ghante guzar jayen aur return abhi close na hua ho.';
  recipients.forEach(email=>MailApp.sendEmail(email,subject,body));
  return {ok:true,count:recipients.length};
}


// Tab icon badge ke liye halka count (PostEx bulk track nahi chalta — sirf Shopify failed hisaab).
function failedDeliveryTabCount() {
  try {
    const token = getToken(); if (!token) return {error: 'Shopify authentication failed'};
    const orders = fdFetchShopifyFailedOrders_(token);
    const props = PropertiesService.getScriptProperties();
    let hidden = []; try { hidden = JSON.parse(props.getProperty(FD_HIDDEN_KEY) || '[]'); } catch (e) {}
    const hiddenSet = new Set(hidden);
    let count = 0;
    orders.forEach(o => {
      const pi = syncExtractPostex_(o);
      if (pi && pi[0] && !hiddenSet.has(String(pi[0]))) count++;
    });
    return {count: count};
  } catch (e) { return {error: e.message || String(e)}; }
}
