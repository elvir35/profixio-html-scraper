# SportAdmin club calendar

`npm run scrape:calendar` fetches the current month from the public SportAdmin
calendar, then retrieves each activity's structured details with at most four
concurrent requests. The month is selected in Europe/Stockholm. The old ASP AJAX
endpoint was removed during the SportAdmin redesign in November 2026.

The published `calendar.json` remains an array compatible with the club's calendar
API. It retains date/month, times, team, location, type, title, opponent,
homeAway, meetingTime and info. Additional fields include year, isoDate, eventId,
sourceUrl and sourceType. Multi-day activities retain one entry per displayed day;
SportAdmin's Flerdagsaktivitet maps to Övrigt for the existing UI filters.

All calendar rows and detail pages must validate before an atomic replacement of
the saved feed. HTTP errors, missing markup, unexpected periods, unsupported
activity types and empty responses fail the job and preserve the last feed.
An actually empty month also requires review rather than silently deleting data.
The workflow runs tests first, commits changed data only, and no longer publishes
stale debug HTML or empty success commits.

Run `npm test` for parser and replacement-path regression tests. Fixtures use
synthetic events. Live verification on December 2, 2026 retrieved 278 events:
184 training sessions, 68 matches and 26 other activities, including multi-day
activities. All records had valid ISO dates; 214 included meeting information
and 85 included activity descriptions.
