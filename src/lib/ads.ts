/* Ads and analytics.
   The AdSense script tag sits in BaseLayout.astro <head>, so AdSense finds it
   on every page during site review. Ad units fill their boxes after an idle
   moment, so ads never compete with the tool.
   Consent: Google AdSense serves the consent message (certified CMP) for the
   EEA, UK and Switzerland before any ad cookie is set. */

/** AdSense publisher id, for example "ca-pub-1234567890123456". */
export const ADSENSE_CLIENT = 'ca-pub-9751993301248717';

/** Ad unit ids per slot, from the AdSense dashboard. A slot without an id
    stays empty. Auto ads need no unit id. */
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
  const boxes = Array.from(
    document.querySelectorAll<HTMLElement>('[data-ad-slot]'),
  ).filter((box) => Boolean(AD_SLOTS[box.dataset.adSlot ?? '']));
  if (boxes.length === 0) return;

  onIdle(() => {
    for (const box of boxes) {
      const slotId = AD_SLOTS[box.dataset.adSlot ?? ''];
      if (!slotId) continue;
      box.textContent = '';

      const unit = document.createElement('ins');
      unit.className = 'adsbygoogle';
      unit.style.display = 'block';
      unit.dataset.adClient = ADSENSE_CLIENT;
      unit.dataset.adSlot = slotId;
      unit.dataset.adFormat = 'auto';
      unit.dataset.fullWidthResponsive = 'true';
      box.appendChild(unit);

      const ads = ((window as AdsWindow).adsbygoogle ??= []);
      ads.push({});
    }
  });
}
