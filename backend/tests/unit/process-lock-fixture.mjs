export function onInstanceLockLost(callback) {
  if (process.env.PROCESS_SCENARIO === 'lock-lost') setTimeout(callback, 500);
}
