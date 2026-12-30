import Integrations from './Integrations';
import WorkspaceShell from './WorkspaceShell';

export default function SettingsDashboard({ email }) {
  return (
    <WorkspaceShell email={email} title="Settings" eyebrow="CONNECTIONS & CREDENTIALS" active="settings">
      <div className="mw-page-intro">
        <div>
          <p className="mw-eyebrow">YOUR CONNECTIONS</p>
          <h2>Settings</h2>
          <p>Connect your own Google Drive and Shopify store. Your credentials stay private to your account.</p>
        </div>
        <span className="mw-secure-chip">Private to your account</span>
      </div>
      <Integrations email={email} />
    </WorkspaceShell>
  );
}
