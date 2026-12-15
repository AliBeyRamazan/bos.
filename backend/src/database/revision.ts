// A counter of the state's changes: every save moves it on, so anything worked out from the data
// (a report, an overview) stays good exactly as long as the counter stays the same.
let revision = 0;
// The same for what the access checks are built from (the timetable, the accounts): moved on by
// every save except those that only add or change journal records and log entries, so a teacher's
// lessons are not worked out again after each grade a colleague writes.
let structure = 0;
// The same for the journal records (grades, attendance): a log entry or a notice leaves it be, so
// what is worked out from the records alone (the lessons' index) outlives them.
let journal = 0;

export function bumpDataRevision(options: UpdateOptions = {}) {
  revision += 1;
  if (!options.recordsOnly) structure += 1;
  if (!options.journalUntouched) journal += 1;
}

export function journalRevision() {
  return journal;
}

export function dataRevision() {
  return revision;
}

export function structureRevision() {
  return structure;
}

// recordsOnly: a save that only touches journal records (grades, attendance) and the logs.
// journalUntouched: a save that leaves grades and attendance as they are (a log entry, a notice).
export type UpdateOptions = { recordsOnly?: boolean; journalUntouched?: boolean };
