import { publicProductHref } from "@/lib/public-navigation";
import Link from "next/link";
import { Logo } from "@/components/ui/Logo";

export function CareersFooter() {
  return (
    <footer className="careers-footer">
      <div className="careers-footer__top">
        <div className="careers-footer__brand">
          <Logo
            variant="wordmark"
            tone="paper"
            size="md"
            href={publicProductHref("main", "/")}
            ariaLabel="Accqui platform home"
            hideMark
          />
          <p>Tenant protection, built carefully across the UK.</p>
        </div>
        <div className="careers-footer__links">
          <div>
            <h2>Careers</h2>
            <Link href="/careers#life">How we work</Link>
            <Link href="/careers#vacancies">Vacancies</Link>
            <Link href="/careers#process">How we hire</Link>
          </div>
          <div>
            <h2>Accqui</h2>
            <Link href={publicProductHref("main", "/")}>Platform</Link>
            <Link href={publicProductHref("main", "/review")}>Renter reviews</Link>
            <Link href={publicProductHref("main", "/story")}>Share a story</Link>
            <Link href={publicProductHref("main", "/heard")}>What we heard</Link>
          </div>
          <div>
            <h2>Your application</h2>
            <Link href="/join/apply">Start an application</Link>
            <Link href="/auth/signin?next=/portal">Sign in</Link>
            <Link href="/privacy">Privacy</Link>
          </div>
        </div>
      </div>
      <div className="careers-footer__bottom">
        <span>© 2026 Accqui · London</span>
        <a href="mailto:hello@accqui.com">hello@accqui.com</a>
      </div>
    </footer>
  );
}
