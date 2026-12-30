import { redirect } from 'next/navigation';

// Phase 1 hold: the public tracking demo returns in a later phase.
export default function DemoPage() {
  redirect('/login');
}
