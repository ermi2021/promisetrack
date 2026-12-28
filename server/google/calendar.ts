import type { Query } from '../db.ts';
import { addDays } from '../dates.ts';
import { google } from './client.ts';

const API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

// A private all-day reminder for the owner. There are no attendees, so the client is never invited.
export async function addReminder(q: Query, workspace: string, e: { title: string; notes: string; date: string }) {
  const g = await google(q, workspace);
  const made = await g.call(`${API}?sendUpdates=none`, {
    method: 'POST',
    json: {
      summary: e.title, description: e.notes, start: { date: e.date }, end: { date: addDays(e.date, 1) },
      visibility: 'private', transparency: 'transparent',
    },
  });
  return made.id as string;
}

export async function removeReminder(q: Query, workspace: string, eventId: string) {
  const g = await google(q, workspace);
  await g.call(`${API}/${encodeURIComponent(eventId)}?sendUpdates=none`, { method: 'DELETE' });
}
