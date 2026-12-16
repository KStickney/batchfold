/* Ads and analytics.
   Both are off until an id exists below. Nothing loads on the first paint:
   the ad script waits for an idle moment, so it never competes with the tool.
   Consent: Google AdSense serves the consent message (certified CMP) for the
   EEA, UK and Switzerland before any ad cookie is set. */

/** AdSense publisher id, for example "ca-pub-1234567890123456". */
export const ADSENSE_CLIENT = '';

/** Ad unit ids per slot, from the AdSense dashboard. Empty slots use "auto". */
export const AD_SLOTS: Record<string, string> = {
  // 'home-mid': '1234567890',
};

/** Cloudflare Web Analytics token. No cookie, no fingerprint. */
export const CF_ANALYTICS_TOKEN = '';

type AdsWindow = Window & { adsbygoogle?: unknown[] };

function onIdle(run: () => void): void {
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void })
    .requestIdleCallback;
  if (typeof idle === 'function') idle(run, { timeout: 3000 });
  else window.setTimeout(run, 1500);
}

export function initAnalytics(): void {
  if (!CF_ANALYTICS_TOKEN) return;
  const script = document.createElement('script');
  script.defer = true;
  script.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  script.setAttribute('data-cf-beacon', JSON.stringify({ token: CF_ANALYTICS_TOKEN }));
  document.head.appendChild(script);
}

export function initAds(): void {
  if (!ADSENSE_CLIENT) return;
  const boxes = document.querySelectorAll<HTMLElement>('[data-ad-slot]');
  if (boxes.length === 0) return;

  onIdle(() => {
    const script = document.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(ADSENSE_CLIENT)}`;
    document.head.appendChild(script);

    for (const box of boxes) {
      const slotId = AD_SLOTS[box.dataset.adSlot ?? ''];
      box.textContent = '';

      const unit = document.createElement('ins');
      unit.className = 'adsbygoogle';
      unit.style.display = 'block';
      unit.dataset.adClient = ADSENSE_CLIENT;
      unit.dataset.adFormat = 'auto';
      unit.dataset.fullWidthResponsive = 'true';
      if (slotId) unit.dataset.adSlot = slotId;
      box.appendChild(unit);

      const ads = ((window as AdsWindow).adsbygoogle ??= []);
      ads.push({});
    }
  });
}
