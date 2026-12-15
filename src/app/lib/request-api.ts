import { ApiError, apiJson, apiRequest } from '@/app/lib/api';

export interface TeacherRequest {
  id: number;
  teacherName: string;
  course: string;
  team: string;
  subject: string;
  date: string;
  message: string;
  createdAt: string;
  status: string;
  requestType?: string;
  targetTeacherUsername?: string;
  // The substitute by id: teachers do not receive other users' usernames (passport numbers).
  targetTeacherId?: string;
  // The lesson a replacement request hands over (required for teachers); the server hands over
  // every platoon of a joint lecture together.
  lessonId?: string;
  targetTeacherName?: string;
  unlockedGradeCount?: number;
  studentId?: number;
  // 'cell' sets the whole journal cell: a grade (the cadet was present) or an attendance status.
  changeField?: 'grade' | 'attendance' | 'cell';
  currentValue?: string;
  proposedValue?: string;
  // The kind of lesson a correction is for: Mühazirə, Seminar, Təcrübə or Kollokvium.
  lessonType?: string;
  // Who answered the request and when (for leadership and inspectors).
  resolvedAt?: string;
  resolvedByName?: string;
  resolvedByRole?: 'admin' | 'inspector' | 'teacher';
  // The note the inspector or leadership wrote with the decision.
  resolutionNote?: string;
  startTime?: string;
}

export interface ReplacementTeacherOption {
  id: string;
  username?: string;
  name: string;
  surname: string;
  title: string;
  kafedra: string;
  fullName: string;
}

export interface RequestSummaryResponse {
  total: number;
  courses: Array<{
    key: string;
    count: number;
  }>;
}

export async function fetchTeacherRequests(): Promise<TeacherRequest[]> {
  const requests = await apiJson<TeacherRequest[]>('/requests', {
    fallback: 'Müraciətlər yüklənmədi',
  });
  return Array.isArray(requests) ? requests : [];
}

export async function fetchRequestSummary(): Promise<RequestSummaryResponse> {
  const summary = await apiJson<{ total?: unknown; courses?: unknown }>('/requests/summary', {
    fallback: 'Müraciət xülasəsi yüklənmədi',
  });
  return summary && typeof summary === 'object'
    ? {
        total: Number(summary.total || 0),
        courses: Array.isArray(summary.courses) ? summary.courses : [],
      }
    : { total: 0, courses: [] };
}

export async function createTeacherRequest(payload: TeacherRequest): Promise<TeacherRequest> {
  const saved = await apiJson<TeacherRequest>('/requests', {
    method: 'POST',
    json: payload,
    fallback: 'Müraciət göndərilmədi',
  });
  return saved && typeof saved === 'object' ? saved : payload;
}

// With a lesson, only the colleagues who may hold that lesson (their accounts may be limited to
// other courses).
export async function fetchReplacementTeachers(lessonId?: string): Promise<ReplacementTeacherOption[]> {
  const teachers = await apiJson<ReplacementTeacherOption[]>('/requests/replacement-teachers', {
    query: { lessonId },
    fallback: 'Əvəzedici müəllimlər yüklənmədi',
  });
  return Array.isArray(teachers) ? teachers : [];
}

export async function updateTeacherRequestStatus(
  requestId: number,
  status: 'Gozlemede' | 'Tesdiqlendi' | 'Reddedildi',
  note?: string
): Promise<TeacherRequest> {
  const updated = await apiJson<TeacherRequest>(`/requests/${requestId}`, {
    method: 'PUT',
    json: note?.trim() ? { status, note: note.trim() } : { status },
    fallback: 'Müraciət yenilənmədi',
  });
  return updated && typeof updated === 'object' ? updated : ({ id: requestId, status } as TeacherRequest);
}

export async function deleteTeacherRequest(requestId: number): Promise<void> {
  try {
    await apiRequest(`/requests/${requestId}`, {
      method: 'DELETE',
      fallback: 'Müraciət silinmədi',
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return;
    throw error;
  }
}
