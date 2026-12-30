'use client';

import { useState } from 'react';
import { demoShipments } from '@/lib/demo-data';

export default function TrackingDemo() {
  const [value, setValue] = useState('SF1001');
  const [shipment, setShipment] = useState(demoShipments.SF1001);
  const [error, setError] = useState('');

  function track(nextValue) {
    const tracking = String(nextValue || '').trim().toUpperCase();
    if (!demoShipments[tracking]) return setError('Try SF1001, SF1002, or SF1003.');
    setError(''); setValue(tracking); setShipment(demoShipments[tracking]);
  }

  return (
    <div className="sf-demo-shell">
      <form className="sf-track-form" onSubmit={event => { event.preventDefault(); track(value); }}>
        <label htmlFor="demo-tracking">Tracking number</label>
        <div className="sf-input-row"><input id="demo-tracking" value={value} onChange={event => setValue(event.target.value)} /><button className="sf-button" type="submit">Track</button></div>
        <div className="sf-sample-row"><span>Sample IDs:</span>{Object.keys(demoShipments).map(id => <button type="button" key={id} onClick={() => track(id)}>{id}</button>)}</div>
        <p className="sf-muted">Fictional browser demo data only.</p>
      </form>
      <div className="sf-track-result" aria-live="polite">
        {error ? <p className="sf-error">{error}</p> : shipment && <>
          <div className="sf-result-head"><div><h2>{shipment.tracking}</h2><p>Order {shipment.order} · {shipment.courier}</p></div><span className={`sf-status ${shipment.tone}`}>{shipment.status}</span></div>
          <p><strong>Destination:</strong> {shipment.city}<br /><strong>ETA:</strong> {shipment.eta}</p>
          <div className="sf-progress"><span style={{ width: `${shipment.progress}%` }} /></div><p className="sf-muted">{shipment.progress}% complete</p>
          <div className="sf-timeline">{shipment.timeline.map(event => <div key={event.title}><b>{event.title}</b><small>{event.time}</small></div>)}</div>
        </>}
      </div>
    </div>
  );
}
