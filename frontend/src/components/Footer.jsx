export default function Footer({ settings, categories = [], paymentMethods = [] }) {
  const topCategories = categories.filter((c) => !c.parent_slug);
  const year = new Date().getFullYear();
  const brandTop = settings.site_title_top || 'Rajpoot';
  const brandBottom = settings.site_title_bottom || 'Decora';

  return (
    <footer className="foot">
      <div className="foot-grid">
        <div className="foot-brand">
          <a className="foot-logo" href="#top">
            <span className="rj">{brandTop}</span>
            <span className="dc">{brandBottom}</span>
          </a>
          <p className="foot-tag">
            {settings.footer_text || 'Rajpoot Decora · Decoration for considered homes'}
          </p>
        </div>

        <div className="foot-col">
          <h4>Collections</h4>
          <ul>
            {topCategories.map((c) => (
              <li key={c.slug}>
                <a href={`#${c.slug}`}>{c.name}</a>
              </li>
            ))}
          </ul>
        </div>

        <div className="foot-col">
          <h4>Contact &amp; Orders</h4>
          <ul>
            {settings.contact_email && (
              <li>
                <a href={`mailto:${settings.contact_email}`}>{settings.contact_email}</a>
              </li>
            )}
            {settings.contact_phone && <li>{settings.contact_phone}</li>}
            <li>Nationwide delivery across Pakistan</li>
          </ul>
          {paymentMethods.length > 0 && (
            <div className="foot-pays">
              {paymentMethods.map((m) => (
                <span key={m.id || m.name}>{m.name}</span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="foot-bottom">
        <span>
          © {year} {brandTop} {brandBottom}. All rights reserved.
        </span>
      </div>
    </footer>
  );
}
