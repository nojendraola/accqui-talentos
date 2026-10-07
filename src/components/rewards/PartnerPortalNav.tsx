"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";
import { partnerPortalHref } from "@/app/partners/portal/navigation";

export function PartnerPortalNav({ links }: { links: string[][] }) {
  return <Suspense fallback={<nav className="partner-portal__nav" aria-label="Partner portal" aria-busy="true" />}><Navigation links={links} /></Suspense>;
}

function Navigation({ links }: { links: string[][] }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const partner = search?.getAll("partner");
  const selected = partner?.length === 1 ? partner[0] : undefined;
  const currentPath = pathname === "/partners/portal/overview" ? "/partners/portal" : pathname;
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const current = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (current && nav.current && nav.current.scrollWidth > nav.current.clientWidth) {
      nav.current.scrollLeft = current.offsetLeft - nav.current.offsetLeft - 14;
    }
  }, [pathname, selected]);
  return <nav ref={nav} className="partner-portal__nav" aria-label="Partner portal">{links.map(([href, label]) =>
    <Link href={partnerPortalHref(href, selected)} key={href} aria-current={currentPath === href ? "page" : undefined}>{label}</Link>)}</nav>;
}
