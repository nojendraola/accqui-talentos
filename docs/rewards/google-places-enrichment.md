# Google Places enrichment for Rewards

Accqui offer terms, points, dates, caps, eligibility and redemption rules remain first-party data. Google Places is optional display enrichment for published partner listings only.

## Information shown

- Google business photo gallery with photographer attribution when supplied
- live open/closed state and weekly hours
- formatted address, phone, website and Google Maps directions
- Google rating and rating count
- recent Google review excerpts with author attribution and a link back to Google Maps
- business type and price level
- service and accessibility attributes that Google returns
- a direct link to the exact Google Maps listing for Google's popular-times and live-busyness view, when Google has enough data for that venue

The integration does not import Google reviews, decide offer terms or write to the Rewards ledger.

Google's official Places API does not return the Popular Times histogram or live-busyness value. Accqui therefore does not scrape, copy or imply ownership of that information. The partner page links to the venue's Google Maps listing and labels the destination clearly. A future in-product chart must be based only on sufficiently aggregated Accqui redemption/check-in activity and labelled **Popular on Accqui**, never **Google Popular Times**.

## Runtime configuration

The feature is fail-soft and default-off. All three settings are required:

```text
REWARDS_GOOGLE_PLACES_ENABLED=true
GOOGLE_MAPS_PLACES_API_KEY=<server-only Places API key>
GOOGLE_PLACES_PHOTO_PROXY_SECRET=<at least 32 random characters>
```

Store both secrets in Google Secret Manager and expose them only to the web runtime service account. Restrict the API key to the Places API (New), add quota/budget alerts, and never place it in a `NEXT_PUBLIC_` variable.

Text Search requests use a narrow field mask, one result, a Leeds location bias, exact postcode confirmation, a four-second timeout and no application cache. Photo resource names are not persisted. The browser receives a 15-minute signed Accqui photo route; the server resolves the short-lived Google photo URL and redirects without caching. Only Google-hosted HTTPS photo destinations are accepted.

If Google is unavailable, misconfigured or returns malformed data, Accqui renders the first-party listing unchanged.

## Attribution and content rules

Keep the visible Google label and any photographer attribution beside the corresponding content. Do not copy Google photos into GCS or other permanent storage. Place IDs may be persisted later for cost-efficient lookups, but other Google content must follow the applicable Places API caching and display policies.

Official references:

- https://developers.google.com/maps/documentation/places/web-service/text-search
- https://developers.google.com/maps/documentation/places/web-service/place-photos
- https://developers.google.com/maps/documentation/places/web-service/policies
