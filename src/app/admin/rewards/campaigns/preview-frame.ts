/** Same-origin is allowed solely for measuring the server-rendered email.
 * Scripts, forms, top navigation and link interaction remain disabled. No
 * template bytes are changed to create this full-height review surface. */
export function fitCampaignPreview(frame: HTMLIFrameElement): void {
  const body = frame.contentDocument?.body;
  if (!body || !frame.contentWindow) return;
  const style = frame.contentWindow.getComputedStyle(body);
  const border = frame.ownerDocument?.defaultView?.getComputedStyle(frame);
  const inset = border?.boxSizing === "border-box" ? (parseFloat(border.borderTopWidth) || 0) + (parseFloat(border.borderBottomWidth) || 0) : 0;
  const height = Math.ceil(body.getBoundingClientRect().height + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0) + inset);
  if (Number.isSafeInteger(height) && height > 0 && height <= 20000 && frame.style.height !== `${height}px`) frame.style.height = `${height}px`;
}

export function observeCampaignPreview(frame: HTMLIFrameElement | null) {
  if (!frame) return;
  const fit = () => fitCampaignPreview(frame);
  frame.addEventListener("load", fit);
  const observer = new ResizeObserver(fit);
  observer.observe(frame);
  return () => { frame.removeEventListener("load", fit); observer.disconnect(); };
}
