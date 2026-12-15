// Fault adapter used only by isolated service tests; production and demo modules are unchanged.
import * as memory from '../../dist/database/memory.js';
export * from '../../dist/database/memory.js';

let failure = null;
let beforeWrite = null;
export function setDatabaseFault(error) { failure = error; }
export function setBeforeWrite(callback) { beforeWrite = callback; }
const check = () => { if (failure) throw failure; };
export function getDatabase() { check(); return memory.getDatabase(); }
export async function updateDatabase(...args) {
  check();
  const callback = beforeWrite; beforeWrite = null;
  callback?.(memory.getDatabase());
  return memory.updateDatabase(...args);
}
export async function saveDatabase(...args) { check(); return memory.saveDatabase(...args); }
