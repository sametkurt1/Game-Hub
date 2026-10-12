import sys
import os
import json

sysmon_dir = os.environ.get("SYSMON_DIR", r"C:\Users\Samet\Documents\Projeler\System-Monitor")
if os.path.isdir(sysmon_dir) and sysmon_dir not in sys.path:
    sys.path.insert(0, sysmon_dir)

try:
    from sysmon.sensors.thermal import ThermalPowerSource
    from sysmon.sensors.memory import MemorySource
    from sysmon.cleaner import clean_ram
    HAS_SYSMON = True
except Exception:
    HAS_SYSMON = False

thermal_src = None
memory_src = None

if HAS_SYSMON:
    try:
        thermal_src = ThermalPowerSource()
        thermal_src.start()
    except Exception:
        thermal_src = None

    try:
        memory_src = MemorySource()
        memory_src.start()
    except Exception:
        memory_src = None

print("READY", flush=True)

for raw_line in sys.stdin:
    line = raw_line.strip()
    if not line:
        continue
    if line == "quit" or line == "exit":
        break

    if line == "sample":
        out = {
            "cpu_power": None,
            "cpu_temp": None,
            "mem_used": None,
            "mem_avail": None,
            "mem_usage": None,
            "mem_commit": None,
            "mem_standby": None,
        }

        if thermal_src is not None:
            try:
                temp, power, freq, max_freq = thermal_src.sample()
                if power is not None:
                    out["cpu_power"] = round(float(power), 1)
                if temp is not None:
                    out["cpu_temp"] = round(float(temp), 1)
            except Exception:
                pass

        if out["cpu_temp"] is None:
            try:
                import tempfile
                import struct
                import time
                u = os.environ.get("USERNAME", "user")
                p = os.path.join(tempfile.gettempdir(), f"sysmon_thermal_{u}.dat")
                if os.path.isfile(p):
                    with open(p, "rb") as f:
                        d = f.read(16)
                    if len(d) >= 16:
                        ts, t_val = struct.unpack("dd", d)
                        if time.time() - ts <= 30.0 and 0.0 < t_val < 150.0:
                            out["cpu_temp"] = round(float(t_val), 1)
            except Exception:
                pass

        if memory_src is not None:
            try:
                m = memory_src.sample()
                if m is not None:
                    out["mem_used"] = m.used_bytes
                    out["mem_avail"] = m.available_bytes
                    out["mem_usage"] = round(m.usage, 1) if m.usage is not None else None
                    if m.committed_bytes is not None and m.commit_limit_bytes:
                        out["mem_commit"] = round((m.committed_bytes / m.commit_limit_bytes) * 100)
                    if m.standby_bytes is not None:
                        out["mem_standby"] = m.standby_bytes
            except Exception:
                pass

        print(json.dumps(out), flush=True)

    elif line == "clean":
        res_data = {"success": False, "freed": 0, "message": "Sysmon not available"}
        if HAS_SYSMON:
            try:
                res = clean_ram()
                res_data = {
                    "success": bool(res.success),
                    "freed": int(res.freed_bytes),
                    "message": str(res.message),
                }
            except Exception as e:
                res_data = {"success": False, "freed": 0, "message": str(e)}
        print(json.dumps(res_data), flush=True)

if thermal_src is not None:
    try:
        thermal_src.stop()
    except Exception:
        pass

if memory_src is not None:
    try:
        memory_src.stop()
    except Exception:
        pass
