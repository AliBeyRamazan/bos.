// The timetable's rooms with their kind and seats, cached per session in the session store.
import { apiJson } from '@/app/lib/api';
import {
  getSessionGeneration,
  loadRooms,
  refreshRooms,
  setRooms,
  syncRoomsIfCurrent,
  useRooms,
} from '@/app/lib/session-store';

export type Room = { name: string; title: string; kind: string; capacity: number };

export const ROOM_KINDS: Record<string, string> = {
  lecture: 'Mühazirə zalları',
  seminar: 'Seminar otaqları',
  xarici_dil: 'Xarici dil otaqları',
  idman_zali: 'İdman zalları',
  atis_tiri: 'Atış tirləri',
  diger: 'Digər otaqlar',
};

export async function fetchRooms() {
  const generation = getSessionGeneration();
  const rooms = (await apiJson<{ rooms: Room[] }>('/schedule/rooms', { fallback: 'Otaqlar yüklənmədi' })).rooms;
  syncRoomsIfCurrent(rooms, generation);
  return rooms;
}

// Leadership's list of rooms (İdarəetmə → Tənzimləmələr), checked by the server; every subscriber
// refreshes immediately with the saved list.
export async function saveRooms(rooms: Room[]) {
  const saved = (await apiJson<{ rooms: Room[] }>('/admin/rooms', {
    method: 'PUT',
    json: { rooms },
    fallback: 'Otaqlar saxlanılmadı',
  })).rooms;
  setRooms(saved);
  return saved;
}

export { loadRooms, refreshRooms, useRooms };
