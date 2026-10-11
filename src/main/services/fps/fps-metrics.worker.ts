/**
 * MangoHud `fpsMetrics::calculate()` worker thread.
 *
 * ---------------------------------------------------------------------------
 * MangoHud source reference
 * ---------------------------------------------------------------------------
 * MangoHud runs the percentile/statistics calculation on a *dedicated worker
 * thread* so the render/present thread never pays for the sort.
 *
 *   MangoHud/src/fps_metrics.h
 *   ```cpp
 *   fpsMetrics(std::vector<std::string> values){
 *       metrics = add_metrics_to_vector(values);
 *       if (!thread_init) {
 *           thread = std::thread(&fpsMetrics::_thread, this);
 *           // "mangohud-fpsmetrics" wouldn't fit in the 15 byte limit
 *           pthread_setname_np(thread.native_handle(), "mangohud-fpsmet");
 *       }
 *   };
 *
 *   void _thread() {
 *       thread_init = true;
 *       while (true){
 *           std::unique_lock<std::mutex> lock(mtx);
 *           cv.wait(lock, [this] { return run; });
 *           if (terminate) break;
 *           calculate();
 *           run = false;
 *       }
 *   }
 *   ```
 *
 * This file is the TypeScript equivalent of that thread: it receives a
 * frametime buffer over a zero-copy transfer and returns the computed metric
 * values. The Node `worker_threads` Worker maps 1:1 onto MangoHud's
 * std::thread + condition_variable.
 *
 * Part of the MangoHud-derived FPS/frametime measurement layer.
 * See LICENSES/THIRD_PARTY_NOTICES.md (MIT, Copyright (c) 2019-2024 FlightlessMango).
 */

import { parentPort, workerData } from 'worker_threads';
import { FpsMetricSpec } from './fps-metrics.types';

/**
 * Direct port of MangoHud `fpsMetrics::calculate()`.
 *
 *   MangoHud/src/fps_metrics.h
 *   ```cpp
 *   void calculate(){
 *       if (frametimes.empty())
 *           return;
 *
 *       std::vector<float> sorted_values = frametimes;
 *       std::sort(sorted_values.begin(), sorted_values.end(), std::greater<float>());
 *
 *       auto it = metrics.begin();
 *       while (it != metrics.end()) {
 *           if (it->name == "AVG") {
 *               it->display_name = it->name;
 *               float sum = 0.0f;
 *               for (const auto& f : sorted_values)
 *                   sum += f;
 *               float avg = 1000.f / (sum / sorted_values.size());
 *               it->value = avg;
 *           } else {
 *               try {
 *                   float val = std::stof(it->name);
 *                   if (val <= 0.0f || val >= 1.0f) { ...erase... }
 *                   ...
 *                   uint64_t idx = val * sorted_values.size() - 1;
 *                   if (idx >= sorted_values.size())
 *                       break;
 *                   it->value = 1000.f / sorted_values[idx];
 *               } catch (const std::invalid_argument& e) { ...erase... }
 *           }
 *           ++it;
 *       }
 *   }
 *   ```
 */
function calculate(frametimes: Float32Array, count: number, specs: FpsMetricSpec[]): number[] {
  // MangoHud: `if (frametimes.empty()) return;` -> values simply stay untouched.
  if (count <= 0) {
    return specs.map(() => 0);
  }

  // MangoHud sorts a *copy* with std::greater<float>() (descending). We sort the
  // received buffer ascending (TypedArray.sort is ascending + numeric, which is
  // much faster than a comparator) and read it backwards, so
  //   sorted_values[i] (descending) === ascending[count - 1 - i]
  const sorted = frametimes.subarray(0, count);
  sorted.sort();

  const values = new Array<number>(specs.length).fill(0);

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];

    if (spec.kind === 'avg') {
      // MangoHud: float sum = 0.0f; for (f : sorted_values) sum += f;
      let sum = 0;
      for (let k = 0; k < count; k++) {
        sum += sorted[k];
      }
      // MangoHud: float avg = 1000.f / (sum / sorted_values.size());
      const avg = sum / count;
      values[i] = avg > 0 ? 1000 / avg : 0;
      continue;
    }

    // MangoHud: uint64_t idx = val * sorted_values.size() - 1;
    // `val * size()` is a float; assigning it to uint64_t truncates toward zero.
    const truncated = Math.trunc(spec.value * count);

    // MangoHud wraps in unsigned 64-bit arithmetic: `0 - 1` becomes
    // 18446744073709551615, which then trips the `idx >= size` check and breaks
    // out of the whole loop. Reproduce that with an explicit guard.
    if (truncated === 0) {
      // MangoHud: `break;` -> remaining metrics keep their previous value (0).
      break;
    }

    const idx = truncated - 1;
    if (idx >= count) {
      // MangoHud: `break;`
      break;
    }

    // MangoHud: it->value = 1000.f / sorted_values[idx];
    const frametimeMs = sorted[count - 1 - idx];
    values[i] = frametimeMs > 0 ? 1000 / frametimeMs : 0;
  }

  return values;
}

if (parentPort) {
  const specs: FpsMetricSpec[] = (workerData as { specs?: FpsMetricSpec[] })?.specs ?? [];

  parentPort.on('message', (msg: { type: string; buffer?: ArrayBuffer; count?: number }) => {
    if (!msg || msg.type !== 'calculate') {
      return;
    }
    const frametimes = new Float32Array(msg.buffer as ArrayBuffer);
    const count = msg.count ?? 0;
    const values = calculate(frametimes, count, specs);

    // Hand the buffer straight back so the main thread can refill and re-send it
    // without ever allocating again (zero-copy ping-pong).
    const reply: { type: string; values: number[]; buffer: ArrayBuffer } = {
      type: 'result',
      values,
      buffer: frametimes.buffer as ArrayBuffer,
    };
    parentPort!.postMessage(reply, [reply.buffer]);
  });
}