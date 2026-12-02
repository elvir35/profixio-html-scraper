import axios from 'axios';
import { writeFile, rename, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseCalendar, parseActivityDetails } from './calendar-parser.js';

const BASE = 'https://h43lund.web.sportadmin.se/kalender/';

export function currentMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm', year: 'numeric', month: 'numeric'
  }).formatToParts(now);
  return Object.fromEntries(parts.filter(p => p.type === 'year' || p.type === 'month')
    .map(p => [p.type, Number(p.value)]));
}

// Fetch and validate the entire month before touching the published array.
export async function synchronizeCalendar(fetchPage, destination = 'calendar.json', period = currentMonth()) {
  const url = new URL(BASE);
  url.searchParams.set('ar', period.year);
  url.searchParams.set('manad', period.month);
  const html = await fetchPage(url.href);
  const events = parseCalendar(html, period);
  const urls = [...new Set(events.map(e => e.sourceUrl))];
  const details = new Map();
  let next = 0;
  // Bound requests to SportAdmin; repeated multi-day activities share one detail fetch.
  await Promise.all(Array.from({ length: Math.min(4, urls.length) }, async () => {
    while (next < urls.length) {
      const sourceUrl = urls[next++];
      try {
        details.set(sourceUrl, parseActivityDetails(await fetchPage(sourceUrl)));
      } catch (error) {
        throw new Error(`Activity ${sourceUrl}: ${error.message}`);
      }
    }
  }));
  const output = events.map(event => {
    const detail = details.get(event.sourceUrl);
    if (detail.team !== event.team) throw new Error('Activity section does not match calendar entry');
    return { ...event, ...detail };
  });
  const temporary = `${destination}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(output, null, 2), 'utf8');
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
  return output;
}

async function fetchPage(url) {
  const response = await axios.get(url, {
    responseType: 'arraybuffer', timeout: 30000,
    headers: { Accept: 'text/html' }
  });
  return Buffer.from(response.data).toString('utf8');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  synchronizeCalendar(fetchPage).then(events => {
    console.log(`Saved ${events.length} validated calendar events`);
  }).catch(error => {
    console.error(`Calendar synchronization failed; previous calendar.json retained: ${error.message}`);
    process.exitCode = 1;
  });
}
