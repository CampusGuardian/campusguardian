const navigation = [
  "Overview",
  "Campus & rooms",
  "Water systems",
  "Energy",
  "Environment",
  "Devices",
  "Incidents",
  "Maintenance",
  "Analytics",
  "History",
  "Reports",
  "Settings",
];

export default function HomePage() {
  return (
    <main className="shell">
      <aside className="sidebar">
        <div className="brandMark">CG</div>
        <div className="brand">Campus Guardian</div>
        <div className="workspaceLabel">OPERATIONS</div>
        <nav aria-label="Primary navigation">
          {navigation.map((item, index) => (
            <div className={`navItem ${index === 0 ? "active" : ""}`} key={item}>
              <span className="navDot" />
              {item}
            </div>
          ))}
        </nav>
        <div className="sidebarFoot">FOUNDATION BUILD · V1</div>
      </aside>

      <section className="main">
        <header className="topbar">
          <div>
            <div className="breadcrumb">CAMPUS / OVERVIEW</div>
            <h1>Campus overview</h1>
          </div>
          <div className="operator">
            <span className="onlineDot" /> Backend integration pending
          </div>
        </header>

        <section className="intro">
          <div>
            <div className="eyebrow">SENSE · UNDERSTAND · PREDICT · ACT</div>
            <h2>See what needs attention.</h2>
            <p>Campus-wide monitoring, investigation and operational action in one place.</p>
          </div>
          <div className="introTag">WEB OPERATIONS CONSOLE</div>
        </section>

        <section className="statusGrid" aria-label="System integration status">
          <article className="statusCard">
            <span className="cardLabel">API CONNECTION</span>
            <strong>Not connected</strong>
            <small>Live status will be read from the backend.</small>
          </article>
          <article className="statusCard">
            <span className="cardLabel">DEVICE REGISTRY</span>
            <strong>Awaiting API</strong>
            <small>No device counts are fabricated.</small>
          </article>
          <article className="statusCard">
            <span className="cardLabel">ACTIVE INCIDENTS</span>
            <strong>Unavailable</strong>
            <small>Incidents will load from backend records.</small>
          </article>
        </section>

        <section className="panel">
          <div className="panelHead">
            <div>
              <div className="cardLabel">OPERATIONS WORKSPACE</div>
              <h3>Campus state</h3>
            </div>
            <span className="pendingPill">Integration pending</span>
          </div>
          <div className="emptyState">
            <div className="emptyIcon">⌁</div>
            <h4>No live campus data loaded</h4>
            <p>
              This foundation screen intentionally contains no sample rooms, fake health scores or simulated alerts.
              The next milestone connects authenticated API endpoints and backend-confirmed state.
            </p>
          </div>
        </section>
      </section>
    </main>
  );
}
