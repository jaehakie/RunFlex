"""RunFlex demo server (Python standard library only).

    python3 server.py            # then open http://localhost:8000
    python3 server.py --port 8080
"""
from __future__ import annotations

import argparse
import json
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from runflex.coach import CoachError
from runflex.sample_data import scenario, start_scenario
from runflex.view import build_view

STATIC = Path(__file__).parent / "static"
LOCK = threading.Lock()
APP = {"scenario": "meeting-earlier", "coach": start_scenario("meeting-earlier")}


def reset(sid: str):
    APP["scenario"] = sid
    APP["coach"] = start_scenario(sid)


def run_step(body):
    sc = scenario(body.get("scenario") or APP["scenario"])
    step = next(s for s in sc["steps"] if s["id"] == body["step"])
    if step.get("reset") or APP["scenario"] != sc["id"]:
        reset(sc["id"])
    step["run"](APP["coach"])


ROUTES = {
    "/api/reset": lambda b: reset(b["scenario"]),
    "/api/step": run_step,
    "/api/calendar": lambda b: APP["coach"].change_calendar(b),
    "/api/next-day": lambda b: APP["coach"].next_day(),
    "/api/checkin": lambda b: APP["coach"].checkin(
        b["session_id"], b["outcome"], rpe=int(b["rpe"]) if b.get("rpe") else None,
        note=b.get("note", ""), reason=b.get("reason") or None,
        duration=b.get("duration") or None, task_outcomes=b.get("task_outcomes") or {}),
    "/api/task-outcome": lambda b: APP["coach"].record_task_outcome(b["task_id"], b["outcome"]),
    "/api/answer": lambda b: APP["coach"].answer(b["proposal_id"], b["question_id"], b["answer"]),
    "/api/edit": lambda b: APP["coach"].edit(
        b["proposal_id"], b["option_id"], b["session_id"], start=b.get("start"),
        duration=b.get("duration"), rest=bool(b.get("rest"))),
    "/api/apply": lambda b: APP["coach"].apply(b["proposal_id"], b["option_id"]),
    "/api/rest-today": lambda b: _rest_today(b),
    "/api/dismiss": lambda b: APP["coach"].dismiss(b["proposal_id"]),
}


def _rest_today(b):
    c = APP["coach"]
    st = c.state
    p = st.proposal
    opt = next(o for o in p.options if o.id == b["option_id"])
    today = next((s for s in opt.sessions if s.date == st.today and s.status == "planned"), None)
    if today:
        c.edit(p.id, opt.id, today.id, rest=True)
    c.apply(p.id, opt.id)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(STATIC), **kw)

    def log_message(self, fmt, *args):
        pass

    def _json(self, code, payload):
        data = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.startswith("/api/state"):
            with LOCK:
                return self._json(200, build_view(APP["coach"].state, APP["scenario"]))
        return super().do_GET()

    def do_POST(self):
        fn = ROUTES.get(self.path)
        if fn is None:
            return self._json(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(n) or b"{}")
        with LOCK:
            try:
                fn(body)
                err = None
            except (CoachError, KeyError, StopIteration) as e:
                err = str(e) or e.__class__.__name__
            view = build_view(APP["coach"].state, APP["scenario"])
        view["error"] = err
        self._json(200, view)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    args = ap.parse_args()
    srv = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"RunFlex demo running at http://localhost:{args.port}  (Ctrl+C to stop)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
