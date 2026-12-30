import SiteHeader from '@/components/SiteHeader';
import TrackingDemo from '@/components/TrackingDemo';

export default function DemoPage() {
  return <><SiteHeader /><main className="sf-section"><div className="sf-section-heading"><p className="sf-eyebrow">INTERACTIVE DEMO</p><h1>Track a shipment in seconds.</h1><p className="sf-muted">Try a sample tracking number. No account or customer data required.</p></div><TrackingDemo /><p className="sf-muted">SF1001, SF1002, and SF1003 are fictional shipments.</p></main></>;
}
