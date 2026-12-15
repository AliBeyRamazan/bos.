// What a person chose on the screens (the course, platoon and period of results, the journal read
// last, edit mode, closed announcement) is kept in the session store and the tab's session storage.
// Signing out resets the entire session store atomically so the next person at a shared classroom
// computer starts from nothing.
export {
  ANNOUNCEMENT_CLOSED_KEY,
  EXTRACT_SCOPE_KEY,
  JOURNAL_VIEWER_KEY,
  MANAGEMENT_EDIT_MODE_KEY,
  RESULTS_PERIOD_KEY,
  SESSION_VIEW_CHOICE_KEYS,
  VIEW_CHOICES_FORGOTTEN,
  resetSessionStore as forgetViewChoices,
} from '@/app/lib/session-store';
