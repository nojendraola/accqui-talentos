import Link from "next/link";
import { Logo } from "@/components/ui/Logo";

export function CareersNav() {
  return (
    <nav className="careers-nav" aria-label="Careers navigation">
      <div className="careers-nav__inner">
        <Logo
          variant="lockup"
          size="sm"
          href="/home"
          ariaLabel="Accqui platform home"
          hideMark
        />
        <div className="careers-nav__links" aria-label="On this page">
          <Link href="/careers#life">How we work</Link>
          <Link href="/careers#vacancies">Vacancies</Link>
          <Link href="/careers#process">How we hire</Link>
        </div>
        <div className="careers-nav__actions">
          <Link
            href="/auth/signin?next=/portal"
            className="careers-nav__signin"
          >
            Sign in
          </Link>
          <Link href="/careers#vacancies" className="careers-nav__apply">
            Find your role <span aria-hidden="true">↗</span>
          </Link>
        </div>
      </div>
    </nav>
  );
}
