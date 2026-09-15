"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

export function PartnerPortalNav({ links }: { links: string[][] }) {
  const pathname = usePathname();
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const current = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (current && nav.current && nav.current.scrollWidth > nav.current.clientWidth) {
      nav.current.scrollLeft = current.offsetLeft - nav.current.offsetLeft - 14;
    }
  }, [pathname]);
  return <nav ref={nav} className="partner-portal__nav" aria-label="Partner portal">{links.map(([href, label]) =>
    <Link href={href} key={href} aria-current={pathname === href ? "page" : undefined}>{label}</Link>)}</nav>;
}
