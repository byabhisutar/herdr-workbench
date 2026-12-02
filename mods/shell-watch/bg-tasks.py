#!/usr/bin/env python3
# Claude Code background Bash tasks still running: a live process has its
# tasks/<id>.output open as stdout. Prints JSON for the shell-watch mod.
import json, os, re, time, glob

ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07")
boot = time.time() - float(open("/proc/uptime").read().split()[0])
hz = os.sysconf("SC_CLK_TCK")
tasks = {}
for fd in glob.glob("/proc/[0-9]*/fd/1"):
    try:
        path = os.readlink(fd)
    except OSError:
        continue
    if "/tasks/" not in path or not path.endswith(".output"):
        continue
    pid = int(fd.split("/")[2])
    if path in tasks and tasks[path]["pid"] < pid:
        continue  # keep the outermost (lowest pid) process: the bash -c wrapper
    try:
        cmdline = open(f"/proc/{pid}/cmdline").read().replace("\0", " ")
        start = boot + int(open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[19]) / hz
    except OSError:
        continue
    m = re.search(r"eval '(.*?)' < /dev/null", cmdline, re.S) or re.search(r"eval '(.*)'", cmdline, re.S)
    cmd = (m.group(1) if m else cmdline).replace("'\"'\"'", "'").replace("'\\''", "'").strip()
    tasks[path] = {"pid": pid, "cmd": cmd, "start": start}

out = []
for path, t in tasks.items():
    if time.time() - t["start"] < 3:
        continue  # ponytail: skip blips so the list doesn't flicker
    try:
        with open(path, "rb") as f:
            f.seek(max(0, os.path.getsize(path) - 4096))
            text = f.read().decode("utf-8", "replace")
    except OSError:
        text = ""
    lines = [ANSI.sub("", l.split("\r")[-1]) for l in text.rstrip().split("\n")][-8:]
    out.append({
        "id": os.path.basename(path)[:-7],
        "session": path.split("/")[-3],
        "cmd": t["cmd"],
        "secs": int(time.time() - t["start"]),
        "lines": [l for l in lines if l.strip()] if text else [],
    })
print(json.dumps(sorted(out, key=lambda x: x["secs"])))
