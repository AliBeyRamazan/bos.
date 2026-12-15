import { Worker as NativeWorker } from 'worker_threads';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
export { isMainThread } from 'worker_threads';
if (process.env.PROCESS_SCENARIO === 'worker-partial-start') os.availableParallelism = () => 3;
let allocations = 0;
export class Worker extends NativeWorker {
  constructor(...args) {
    allocations++;
    if (process.env.PROCESS_SCENARIO === 'worker-fallback') throw new Error('isolated worker allocation failure');
    if (process.env.PROCESS_SCENARIO?.startsWith('worker-crash') || process.env.PROCESS_SCENARIO === 'worker-send-failed') {
      const worker = new EventEmitter();
      worker.ref = worker.unref = () => worker;
      worker.terminate = async () => 0;
      worker.postMessage = () => {
        if (process.env.PROCESS_SCENARIO === 'worker-send-failed') throw new Error('worker send failed');
        queueMicrotask(() => {
          if (process.env.PROCESS_SCENARIO === 'worker-crash-error') worker.emit('error', new Error('worker crashed'));
          worker.emit('exit', 1);
        });
      };
      return worker;
    }
    if (process.env.PROCESS_SCENARIO === 'worker-partial-start' && allocations === 2) throw new Error('partial pool allocation failure');
    super(...args);
    if (process.env.PROCESS_SCENARIO === 'worker-partial-start') {
      const terminate = this.terminate.bind(this);
      this.terminate = () => {
        const name = process.env.PROCESS_MARKS_FILE;
        const marks = fs.existsSync(name) ? JSON.parse(fs.readFileSync(name, 'utf8')) : [];
        marks.push('partial-worker-terminated'); fs.writeFileSync(name, JSON.stringify(marks));
        return terminate();
      };
    }
  }
}
