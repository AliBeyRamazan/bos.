import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { createStudentNote, fetchStudentNotes, type StudentNote } from '@/app/lib/students-api';
import { toast } from 'sonner';
import { formatDate } from '@backend/services/dates';
import { canEdit } from '@/app/leadership/sections';

interface KursantProfiliProps {
  studentId: number;
  initialNotes?: StudentNote[];
}

// Teacher notes section of the cadet profile dialog.
export function KursantProfili({ studentId, initialNotes = [] }: KursantProfiliProps) {
  const [showAddNote, setShowAddNote] = useState(false);
  const [newNoteText, setNewNoteText] = useState('');
  const [teacherNotesList, setTeacherNotesList] = useState<StudentNote[]>(initialNotes);
  const [notesError, setNotesError] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    setTeacherNotesList(initialNotes);
  }, [initialNotes]);

  useEffect(() => {
    let cancelled = false;
    const loadNotes = async () => {
      if (!studentId) return;
      try {
        setNotesError('');
        const notes = await fetchStudentNotes(studentId);
        if (!cancelled) setTeacherNotesList(notes);
      } catch (error) {
        if (!cancelled) {
          setNotesError(error instanceof Error ? error.message : 'Qeydlər yüklənmədi');
        }
      }
    };

    if (initialNotes.length === 0) {
      void loadNotes();
    }

    return () => {
      cancelled = true;
    };
  }, [initialNotes.length, studentId]);

  const handleAddNote = async () => {
    if (!newNoteText.trim()) return;
    try {
      setSavingNote(true);
      setNotesError('');
      const savedNote = await createStudentNote(studentId, newNoteText.trim());
      setTeacherNotesList((prev) => [savedNote, ...prev]);
      setNewNoteText('');
      setShowAddNote(false);
      toast.success('Qeyd saxlanıldı.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Qeyd saxlanılmadı';
      setNotesError(message);
      toast.error(message);
    } finally {
      setSavingNote(false);
    }
  };

  // A note is written by those who keep the cadets: "Dəyişmə" in Kursant axtarışı or İdarəetmə → Kursantlar.
  const canWrite = canEdit('student-search') || canEdit('management.students');

  return (
    <div className="p-4">
      <div>
        <div className="flex items-center justify-end mb-2">
          {canWrite && <button
            onClick={() => setShowAddNote(true)}
            className="flex items-center gap-1 px-2 py-1 bg-brand text-white rounded-lg hover:bg-brand-hover active:bg-brand-deep transition-colors text-xs font-medium"
          >
            <Plus className="w-3 h-3" />
            Əlavə et
          </button>}
        </div>

        <Dialog
          open={showAddNote}
          onOpenChange={(open) => {
            setShowAddNote(open);
            if (!open) setNewNoteText('');
          }}
        >
          <DialogContent className="max-w-sm rounded-xl">
              <DialogHeader>
                <DialogTitle className="text-base font-bold text-slate-900">Yeni qeyd</DialogTitle>
                <DialogDescription>Kursant profilində görünəcək müəllim qeydini yazın.</DialogDescription>
              </DialogHeader>
              <textarea
                value={newNoteText}
                onChange={(e) => setNewNoteText(e.target.value)}
                placeholder="Qeyd mətni"
                className="w-full px-3 py-2 border border-input bg-white text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring rounded-lg resize-none text-sm"
                rows={4}
              />
              <DialogFooter className="grid grid-cols-2 gap-2 sm:grid-cols-2">
                <button
                  onClick={() => {
                    setShowAddNote(false);
                    setNewNoteText('');
                  }}
                  className="flex-1 px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg hover:bg-slate-50 hover:border-slate-400 transition-colors text-sm"
                >
                  Ləğv et
                </button>
                <button
                  onClick={() => void handleAddNote()}
                  disabled={savingNote || !newNoteText.trim()}
                  className="flex-1 px-3 py-2 bg-brand text-white rounded-lg hover:bg-brand-hover active:bg-brand-deep transition-colors text-sm font-medium disabled:opacity-60"
                >
                  {savingNote ? 'Saxlanılır...' : 'Əlavə et'}
                </button>
              </DialogFooter>
          </DialogContent>
        </Dialog>

        <div className="space-y-2">
          {notesError && (
            <div className="p-2.5 rounded-lg bg-danger-soft border border-danger-border text-xs text-danger-strong">
              {notesError}
            </div>
          )}
          {teacherNotesList.length === 0 ? (
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
              Qeyd yoxdur.
            </div>
          ) : (
            teacherNotesList.map((note) => (
              <div key={note.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="flex items-start justify-between mb-1">
                  <p className="text-xs text-meta font-medium">{formatDate(note.createdAt)}</p>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">{note.note}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
