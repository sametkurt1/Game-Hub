/**
 * Shared types for the MangoHud `fpsMetrics` port.
 *
 * Part of the MangoHud-derived FPS/frametime measurement layer.
 * See LICENSES/THIRD_PARTY_NOTICES.md (MIT, Copyright (c) 2019-2024 FlightlessMango).
 */

/**
 * One entry of MangoHud's `std::vector<metric_t> metrics`.
 *
 *   MangoHud/src/fps_metrics.h
 *   ```cpp
 *   struct metric_t {
 *       std::string name;
 *       float value;
 *       std::string display_name;
 *   };
 *   ```
 *
 *   MangoHud/src/fps_metrics.h - add_metrics_to_vector()
 *   ```cpp
 *   std::vector<metric_t> _metrics;
 *   for (auto& val : values){
 *       for(char& c : val) c = std::toupper(static_cast<unsigned char>(c));
 *       _metrics.push_back({val, 0.0f});
 *   }
 *   ```
 *
 * Note MangoHud upper-cases every metric name before storing it, which is why
 * the average metric is compared against the literal `"AVG"`.
 */
export interface FpsMetricSpec {
  /** Upper-cased metric name exactly as MangoHud stores it (e.g. "AVG", "0.01"). */
  name: string;
  /** 'avg' for the average metric, 'percentile' for fractional percentiles. */
  kind: 'avg' | 'percentile';
  /** The fractional percentile, e.g. 0.01 for "1%". Unused for 'avg'. */
  value: number;
  /** Human readable label MangoHud shows, e.g. "AVG", "1%", "0.1%". */
  displayName: string;
}

/**
 * A computed metric row, mirroring MangoHud's `metric_t`.
 */
export interface FpsMetricResult extends FpsMetricSpec {
  /** FPS value for this metric, or 0 when MangoHud's `break` skipped it. */
  value: number;
}

/**
 * MangoHud's metric-name validation and display-name formatting.
 *
 * Ported from:
 *   MangoHud/src/fps_metrics.h - calculate()
 *   ```cpp
 *   float val = std::stof(it->name);
 *   if (val <= 0.0f || val >= 1.0f) {
 *       SPDLOG_DEBUG("Failed to use fps metric, it's out of range {}", it->name);
 *       it = metrics.erase(it);
 *       continue;
 *   }
 *   // Format display name as a percentage
 *   float multiplied_val = val * 100;
 *   std::ostringstream stream;
 *   stream << std::fixed << std::setprecision(multiplied_val == static_cast<int>(multiplied_val) ? 0 : 1)
 *          << multiplied_val << "%";
 *   it->display_name = stream.str();
 *   ```
 *
 * @returns `null` when MangoHud would erase the metric (invalid / out of range),
 *          which lets the caller drop it permanently like `metrics.erase(it)`.
 */
export function parseFpsMetricSpec(rawName: string): FpsMetricSpec | null {
  // MangoHud upper-cases the whole token list in add_metrics_to_vector().
  const name = rawName.toUpperCase();

  if (name === 'AVG') {
    // MangoHud: it->display_name = it->name;  (stays the literal "AVG")
    return { name, kind: 'avg', value: 0, displayName: name };
  }

  const val = Number.parseFloat(name);
  // MangoHud uses std::stof() + a catch on std::invalid_argument to reject
  // unparseable names, then rejects anything outside the open interval (0, 1).
  if (!Number.isFinite(val)) {
    return null;
  }
  if (val <= 0.0 || val >= 1.0) {
    return null;
  }

  const multipliedVal = val * 100;
  // std::setprecision(cond ? 0 : 1) with std::fixed.
  const displayName =
    multipliedVal === Math.trunc(multipliedVal)
      ? `${multipliedVal.toFixed(0)}%`
      : `${multipliedVal.toFixed(1)}%`;

  return { name, kind: 'percentile', value: val, displayName };
}