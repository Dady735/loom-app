const shipments = {
  SF1001: {
    tracking: 'SF1001',
    order: '#1048',
    courier: 'PostEx',
    city: 'Karachi',
    status: 'Out for delivery',
    tone: 'success',
    eta: 'Today · 4–6 PM',
    progress: 78,
    timeline: [
      { title: 'Out for delivery', time: 'Today · 2:15 PM' },
      { title: 'Arrived at Karachi hub', time: 'Today · 9:40 AM' },
      { title: 'Departed warehouse', time: 'Yesterday · 6:20 PM' },
      { title: 'Shipment booked', time: '2 days ago' }
    ]
  },
  SF1002: {
    tracking: 'SF1002',
    order: '#1051',
    courier: 'PostEx',
    city: 'Hyderabad',
    status: 'Delayed',
    tone: 'warning',
    eta: 'New ETA · Tomorrow',
    progress: 46,
    timeline: [
      { title: 'Delay detected at hub', time: 'Today · 11:05 AM' },
      { title: 'Arrived at Hyderabad hub', time: 'Yesterday · 8:30 PM' },
      { title: 'Departed warehouse', time: '2 days ago' },
      { title: 'Shipment booked', time: '3 days ago' }
    ]
  },
  SF1003: {
    tracking: 'SF1003',
    order: '#1039',
    courier: 'Rocket Courier',
    city: 'Lahore',
    status: 'Delivered',
    tone: 'success',
    eta: 'Delivered · Yesterday',
    progress: 100,
    timeline: [
      { title: 'Delivered to customer', time: 'Yesterday · 3:45 PM' },
      { title: 'Out for delivery', time: 'Yesterday · 10:10 AM' },
      { title: 'Arrived at Lahore hub', time: '2 days ago' },
      { title: 'Shipment booked', time: '3 days ago' }
    ]
  }
};

const form = document.getElementById('tracking-form');
const input = document.getElementById('tracking-input');
const result = document.getElementById('tracking-result');

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function renderShipment(shipment) {
  const timeline = shipment.timeline.map(event => `
    <div class="timeline-item">
      <span class="timeline-dot" aria-hidden="true"></span>
      <div><b>${escapeHTML(event.title)}</b><small>${escapeHTML(event.time)}</small></div>
    </div>`).join('');

  result.innerHTML = `
    <div class="result-head">
      <div><h3>${escapeHTML(shipment.tracking)}</h3><p>Order ${escapeHTML(shipment.order)} · ${escapeHTML(shipment.courier)}</p></div>
      <span class="result-status ${shipment.tone}">${escapeHTML(shipment.status)}</span>
    </div>
    <div class="result-meta">
      <span>Destination<b>${escapeHTML(shipment.city)}</b></span>
      <span>Estimated arrival<b>${escapeHTML(shipment.eta)}</b></span>
    </div>
    <div class="progress-track" role="progressbar" aria-label="Shipment progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${shipment.progress}">
      <div class="progress-fill" style="width:${shipment.progress}%"></div>
    </div>
    <div class="progress-caption"><span>Shipment progress</span><span>${shipment.progress}%</span></div>
    <div class="timeline">${timeline}</div>`;
}

function showError(message) {
  result.innerHTML = `<div class="error-state"><div><strong>Shipment not found</strong><p>${escapeHTML(message)}</p></div></div>`;
}

function track(value) {
  const tracking = String(value || '').trim().toUpperCase();
  if (!tracking) {
    showError('Enter a sample tracking ID such as SF1001.');
    input.focus();
    return;
  }
  const shipment = shipments[tracking];
  if (!shipment) {
    showError('Try SF1001, SF1002, or SF1003, or choose one of the sample IDs above.');
    return;
  }
  input.value = tracking;
  renderShipment(shipment);
}

form.addEventListener('submit', event => {
  event.preventDefault();
  track(input.value);
});

document.querySelectorAll('[data-tracking]').forEach(button => {
  button.addEventListener('click', () => track(button.dataset.tracking));
});

renderShipment(shipments.SF1001);
document.getElementById('year').textContent = new Date().getFullYear();
