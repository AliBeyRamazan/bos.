import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  useClosedAnnouncement,
  useExamOptions,
  useManagementEditMode,
  useResultsPeriod,
} from '@/app/lib/session-store';
import { useRooms } from '@/app/lib/rooms-api';
import { useCalendarEvents } from '@/app/lib/calendar-api';
import { usePersonnel } from '@/app/lib/personnel';

function OptionsConsumer({ id }: { id: string }) {
  const { options } = useExamOptions();
  return <span data-testid={id}>{options ? options.courses.join(',') : 'none'}</span>;
}

function StoreView() {
  const rooms = useRooms();
  const events = useCalendarEvents();
  const personnel = usePersonnel();
  const [period] = useResultsPeriod();
  const [editMode] = useManagementEditMode();
  const [closed] = useClosedAnnouncement();
  return (
    <div>
      <OptionsConsumer id="opt-1" />
      <OptionsConsumer id="opt-2" />
      <OptionsConsumer id="opt-3" />
      <span data-testid="rooms">{rooms.map((r) => r.name).join(',')}</span>
      <span data-testid="calendar">{events.map((e) => e.name).join(',')}</span>
      <span data-testid="ranks">{personnel.ranks.join(',')}</span>
      <span data-testid="period">{period}</span>
      <span data-testid="edit">{String(editMode)}</span>
      <span data-testid="closed">{closed}</span>
    </div>
  );
}

export function mountStoreHarness() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  root.render(<StoreView />);
  const read = () => ({
    opt1: host.querySelector('[data-testid="opt-1"]')?.textContent ?? '',
    opt2: host.querySelector('[data-testid="opt-2"]')?.textContent ?? '',
    opt3: host.querySelector('[data-testid="opt-3"]')?.textContent ?? '',
    rooms: host.querySelector('[data-testid="rooms"]')?.textContent ?? '',
    calendar: host.querySelector('[data-testid="calendar"]')?.textContent ?? '',
    ranks: host.querySelector('[data-testid="ranks"]')?.textContent ?? '',
    period: host.querySelector('[data-testid="period"]')?.textContent ?? '',
    edit: host.querySelector('[data-testid="edit"]')?.textContent ?? '',
    closed: host.querySelector('[data-testid="closed"]')?.textContent ?? '',
  });
  const unmount = () => {
    root.unmount();
    host.remove();
  };
  return { read, unmount };
}
