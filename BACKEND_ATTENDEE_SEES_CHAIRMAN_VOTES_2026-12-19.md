# Backend: shareholders can't see votes the Chairman cast for them (2026-12-19)

Dave, follow-up to Part B (the Chairman voting for app / website proxies).

## What happens

Event `24d80267-29eb-4429-a6ca-de227db96e1a`. Ezepue James appointed **the Chairman** as proxy on the
attendee website. Staff then recorded the Chairman's votes for him in the admin ("Record votes"); they
count in the admin tallies.

On the attendee website (`attend-web-v2`), his **Vote receipt** still shows:

- Resolutions: **"No votes recorded for this meeting yet."**
- Time of vote: **"—"**
- Cast via: **"Attend app"**
- The **Revoke proxy** button, although the appointment is now locked (`PROXY_HAS_VOTED`)
- A **proxy code** for the Chairman

So the shareholder has no way to see how their shares were voted.

## Expected

The shareholder's receipt shows **every counted vote on their holding(s)**, whoever cast it, including
votes the Chairman cast for them (entered by staff), for paper-form and app / website proxies alike.

Please make the attendee "my votes / receipt" endpoint the website uses return, per resolution (and per
nominee for candidate polls):

```jsonc
{
  "resolutionId": "…", "order": 1, "title": "…",
  "choice": "FOR",
  "castBy": "PROXY",                  // HOLDER | PROXY
  "proxyName": "The Chairman",
  "proxyType": "CHAIRMAN",
  "channel": "REGISTRAR",             // APP | WEB | REGISTRAR (entered by staff) | IN_ROOM
  "recordedAt": "2026-12-19T10:12:00Z",
  "candidates": [ { "candidateId": "…", "name": "Mr A", "choice": "FOR" } ]   // candidate polls only
}
```

- Set-aside votes (holder attending) don't show; the holder's own votes do.
- A changed vote shows its latest choice and time.

**Receipt header:** "Time of vote" = the latest `recordedAt`; "Cast via" = e.g. "By your proxy, The
Chairman" when `castBy` is `PROXY`, not "Attend app".

**Proxy section, once any vote has been cast by the proxy:**
- return `locked: true` and the `PROXY_HAS_VOTED` message on `GET …/proxy`, so the website hides
  **Revoke proxy** and shows the message instead of offering an action that returns 409;
- don't return a **proxy code** for a Chairman proxy (the Chairman doesn't log in with one). If it's
  needed for something else, tell us and we'll just hide it.

## Website

Once the endpoint returns this, the attendee website (`attend-web-v2`) needs to show the votes,
"By your proxy, The Chairman", the time, and hide Revoke when `locked`. Tell us the final field names and
we'll update it.
