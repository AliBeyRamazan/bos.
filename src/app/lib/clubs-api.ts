// Clubs (dərnəklər) and extracurricular courses, managed by leadership.
import { apiJson } from '@/app/lib/api';

export interface ClubMember {
  studentId: number;
  name: string;
  surname: string;
  course: number;
  team: number;
  studentNumber: string;
  joinedAt: string;
  // The score of the entry check (0–100), when it was recorded.
  entryScore: number | null;
  // The club's meetings held since the member joined, and how many of them they came to.
  sessionsHeld: number;
  sessionsAttended: number;
}

export interface Club {
  id: string;
  name: string;
  description: string;
  leaderId: string | null;
  leaderName: string;
  capacity: number;
  // The courses whose cadets may join; empty means every course.
  courses: number[];
  // Entry conditions.
  requirements: string[];
  // The practical knowledge and skills the entry check looks at.
  skills: string[];
  meetingTime: string;
  active: boolean;
  members: ClubMember[];
  memberCount: number;
  // The meetings, oldest first, with the members present.
  sessions: Array<{ id: string; date: string; present: number[] }>;
  createdAt: string;
  updatedAt: string;
}

export type ClubPayload = Pick<Club, 'name' | 'description' | 'capacity' | 'courses' | 'requirements' | 'skills' | 'meetingTime' | 'active'> & {
  leaderId?: string;
};

export function fetchClubs() {
  return apiJson<Club[]>('/clubs', { fallback: 'Dərnəklər yüklənmədi' });
}

export function createClub(payload: ClubPayload) {
  return apiJson<Club>('/clubs', { method: 'POST', json: payload, fallback: 'Dərnək yaradılmadı' });
}

export function updateClub(id: string, payload: ClubPayload) {
  return apiJson<Club>(`/clubs/${encodeURIComponent(id)}`, { method: 'PUT', json: payload, fallback: 'Dərnək yenilənmədi' });
}

export function deleteClub(id: string) {
  return apiJson<{ success: boolean }>(`/clubs/${encodeURIComponent(id)}`, { method: 'DELETE', fallback: 'Dərnək silinmədi' });
}

export function addClubMember(id: string, studentId: number, entryScore?: number) {
  const json = entryScore === undefined ? { studentId } : { studentId, entryScore };
  return apiJson<Club>(`/clubs/${encodeURIComponent(id)}/members`, { method: 'POST', json, fallback: 'Kursant dərnəyə əlavə edilmədi' });
}

export function removeClubMember(id: string, studentId: number) {
  return apiJson<Club>(`/clubs/${encodeURIComponent(id)}/members/${studentId}`, { method: 'DELETE', fallback: 'Kursant dərnəkdən çıxarılmadı' });
}

export function saveClubSession(id: string, date: string, present: number[]) {
  return apiJson<Club>(`/clubs/${encodeURIComponent(id)}/sessions`, { method: 'POST', json: { date, present }, fallback: 'Məşğələ yadda saxlanmadı' });
}

// The members' semester figures next to the other cadets of the club's courses.
export type ClubInsights = {
  members: Array<{ studentId: number; averageScore: number | null; attendanceRate: number | null; riskReasons: string[] }>;
  summary: {
    members: { score: number | null; attendance: number | null; risk: number };
    peers: { score: number | null; attendance: number | null; count: number };
  };
};

export function fetchClubInsights(id: string) {
  return apiJson<ClubInsights>(`/clubs/${encodeURIComponent(id)}/insights`, { fallback: 'Üzvlərin göstəriciləri yüklənmədi' });
}
