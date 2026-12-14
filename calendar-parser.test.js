import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCalendar, parseActivityDetails } from './calendar-parser.js';
import { synchronizeCalendar, currentMonth } from './calender-scraper.js';

const period = { year: 2026, month: 12 };
function event({ id = '101', heading = 'Träning', game = false, time = '17:00', teamId = '42' } = {}) {
  return `<div class="sa-calendar__event ${game ? 'sa-calendar__event--game' : ''}">
    <span class="sa-calendar__time-start">${time}</span><span class="sa-calendar__time-end">18:30</span>
    <a class="sa-calendar__event-label">P11</a>
    <a class="sa-calendar__event-link" href="/kalender/?ID=${teamId}&amp;AID=${id}">
    <span class="sa-calendar__event-heading">${heading}</span>
    <span class="sa-calendar__event-location">, Övningshallen, Lund</span></a></div>`;
}
const group = (body, day = 3) => `<div class="sa-calendar__date-group"><span class="sa-calendar__date-number">${day}</span><span class="sa-calendar__date-day">tors</span>${body}</div>`;
const page = (body = group(event()), heading = 'december 2026') => `<div class="sa-calendar"><h1 class="sa-calendar__month">${heading}</h1>${body}</div>`;
function detail({ type = 'Träning', team = 'P11', match = false } = {}) {
  return `<div class="sa-activity-detail"><span class="sa-activity-detail__section">${team}</span>
    ${match ? '<div class="sa-activity-detail__matchup">H43 vs Testklubben</div>' : ''}
    <dl class="sa-activity-detail__meta"><dt>När</dt><dd>torsdag 3 december 2026, 17:00 – 18:30</dd>
    <dt>Plats</dt><dd>Övningshallen, Lund</dd><dt>Samling</dt><dd>16:45, Entrén</dd>
    ${match ? '' : `<dt>Typ</dt><dd>${type}</dd>`}</dl>
    <div class="sa-activity-detail__description"><p>Ta med boll &amp; vatten.</p><p>Rad två<br>Rad tre</p></div></div>`;
}

test('new markup preserves dates, Swedish text, locations and event identity', () => {
  const [row] = parseCalendar(page(), period);
  assert.equal(row.date, 'tor 03');
  assert.equal(row.isoDate, '2026-12-03');
  assert.equal(row.year, 2026);
  assert.equal(row.location, 'Övningshallen, Lund');
  assert.equal(row.title, 'Träning');
  assert.equal(row.startTime, '17:00');
  assert.equal(row.endTime, '18:30');
  assert.equal(row.sourceUrl, 'https://h43lund.web.sportadmin.se/kalender/?ID=42&AID=101');
});

test('matches retain opponent and home/away; duplicate rows do not remove distinct or multi-day events', () => {
  const body = event({ game: true, heading: 'Testklubben borta' });
  const rows = parseCalendar(page(group(body + body + event({ id: '102' }) + event({ teamId: '43' })) + group(body, 4)), period);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].opponent, 'Testklubben');
  assert.equal(rows[0].homeAway, 'borta');
  assert.equal(rows[0].type, 'Match');
});

test('details use authoritative types and preserve meeting location and description line breaks', () => {
  const info = parseActivityDetails(detail({ type: 'Övrigt' }));
  assert.equal(info.type, 'Övrigt');
  assert.equal(info.meetingTime, '16:45, Entrén');
  assert.equal(info.info, 'Ta med boll & vatten.\nRad två\nRad tre');
  assert.equal(parseActivityDetails(detail({ match: true })).type, 'Match');
  const multiDay = parseActivityDetails(detail({ type: 'Flerdagsaktivitet' }));
  assert.equal(multiDay.type, 'Övrigt');
  assert.equal(multiDay.sourceType, 'Flerdagsaktivitet');
});

test('SportAdmin meetings retain their source type and use the public Övrigt category', () => {
  const meeting = parseActivityDetails(detail({ type: 'M&#xF6;te' }));
  assert.equal(meeting.type, 'Övrigt');
  assert.equal(meeting.sourceType, 'Möte');
});

test('unknown layouts, stale months, empty calendars and malformed records are rejected', () => {
  for (const html of ['<html>Unavailable</html>', page('', 'november 2026'), page(''), page(group(event(), 32)), page(group(event({ time: '25:00' })))]) {
    assert.throws(() => parseCalendar(html, period));
  }
  assert.throws(() => parseActivityDetails('<html>Not found</html>'));
  assert.throws(() => parseActivityDetails(detail({ type: 'Unknown' })));
});

test('Stockholm month rollover is independent of the runner timezone', () => {
  assert.deepEqual(currentMonth(new Date('2026-12-31T23:30:00Z')), { year: 2027, month: 1 });
});

test('complete refresh writes the compatible array and fetches each detail URL once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'calendar-test-'));
  try {
    const calls = [];
    const destination = join(dir, 'calendar.json');
    const rows = await synchronizeCalendar(async url => {
      calls.push(url);
      return url.includes('AID=') ? detail() : page(group(event()) + group(event(), 4));
    }, destination, period);
    assert.equal(rows.length, 2);
    assert.equal(calls.length, 2);
    assert.match(calls[0], /ar=2026&manad=12/);
    assert.deepEqual(JSON.parse(await readFile(destination, 'utf8')), rows);
    assert.equal(rows[0].type, 'Träning');
    assert.equal(rows[0].meetingTime, '16:45, Entrén');
    assert.deepEqual(await readdir(dir), ['calendar.json']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('HTTP, parser and detail failures leave previous feed byte-for-byte unchanged', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'calendar-test-'));
  try {
    const destination = join(dir, 'calendar.json');
    const previous = '[{"previous":"feed"}]';
    for (const fetchPage of [
      async () => { throw new Error('HTTP 404'); },
      async () => '<html>Unavailable</html>',
      async url => url.includes('AID=') ? '<html>Missing details</html>' : page(),
      async url => url.includes('AID=') ? detail({ team: 'Wrong section' }) : page(),
      async url => { if (url.includes('AID=')) throw new Error('HTTP 500'); return page(); }
    ]) {
      await writeFile(destination, previous);
      await assert.rejects(synchronizeCalendar(fetchPage, destination, period));
      assert.equal(await readFile(destination, 'utf8'), previous);
      assert.deepEqual(await readdir(dir), ['calendar.json']);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
