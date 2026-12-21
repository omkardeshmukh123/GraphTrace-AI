"""Run the pinned sample through Vite's HTTP proxy and the primary FastAPI app."""

import argparse
from contextlib import nullcontext
import os
from pathlib import Path
import shutil
import socket
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep
from unittest.mock import patch
from zipfile import ZipFile

import httpx
import uvicorn

from backend.app.config import Settings
from backend.app.errors import AppError
from backend.app.main import create_app
from backend.app.parser_worker import run_parser
from scripts.hardening_baseline import FIXTURE, PARSER, sample_upload, verify_fixture


def parse_with_cancellation_fixture(parser, project_id, root, requirements, workspace, timeout, check_cancel):
    if (root / "audit_cancel.py").is_file():
        deadline = monotonic() + 30
        while monotonic() < deadline:
            check_cancel()
            sleep(0.05)
        raise AppError(422, "parser_timeout", "Cancellation fixture reached its time limit.")
    return run_parser(parser, project_id, root, requirements, workspace, timeout, check_cancel)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--chrome", type=Path, help="Run browser acceptance using this Chrome executable")
    cli.add_argument("--self-check", action="store_true", help="Also test module retrieval on a ZIP of Git HEAD")
    args = cli.parse_args()
    if args.self_check and not args.chrome:
        cli.error("--self-check requires --chrome")
    frontend = Path(__file__).resolve().parents[1] / "frontend"
    parser_patch = patch("backend.app.analysis.run_parser", parse_with_cancellation_fixture) if args.chrome else nullcontext()
    with parser_patch, TemporaryDirectory(prefix="graphtrace-audit-") as folder, socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        backend_url = f"http://127.0.0.1:{listener.getsockname()[1]}"
        settings = Settings(_env_file=None, store="local", parser=PARSER, data_dir=Path(folder),
                            ai_provider="ollama")
        server = uvicorn.Server(uvicorn.Config(create_app(settings), log_level="warning"))
        worker = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        worker.start()
        # Use the checked-in Vite config and override only the temporary listener and proxy target.
        launch = """
            import {createServer} from 'vite';
            const app = await createServer({logLevel:'silent', server:{host:'127.0.0.1', port:4173,
                proxy:{'/api':{target:process.argv[1]}}}});
            await app.listen();
            console.log(app.resolvedUrls.local[0]);
        """
        try:
            with subprocess.Popen([shutil.which("node") or "node", "--input-type=module", "-e",
                                   launch, backend_url], cwd=frontend, stdout=subprocess.PIPE, text=True,
                                  env={**os.environ, "VITE_DEMO_MODE": "0", "VITE_BASE_PATH": "/"}) as vite:
                try:
                    url = vite.stdout.readline().strip()
                    if not url.startswith("http://127.0.0.1:"):
                        raise RuntimeError("Vite did not publish a loopback URL")
                    with httpx.Client(base_url=url + "api/", trust_env=False, timeout=60) as client:
                        deadline = monotonic() + 15
                        while not server.started and monotonic() < deadline:
                            sleep(0.05)
                        files = sample_upload()
                        if args.chrome:
                            with TemporaryDirectory(prefix="graphtrace-browser-") as browser_dir:
                                inputs = Path(browser_dir)
                                for name, contents, _ in files.values():
                                    (inputs / name).write_bytes(contents)
                                with ZipFile(inputs / "cancel.zip", "w") as archive:
                                    archive.writestr("audit_cancel.py", "pass\n")
                                if args.self_check:
                                    subprocess.run(["git", "archive", "--format=zip",
                                                    f"--output={inputs / 'self.zip'}", "HEAD"],
                                                   check=True, cwd=frontend.parent)
                                command = frontend / "e2e" / "live_smoke.mjs"
                                subprocess.run([shutil.which("node") or "node", str(command), url,
                                                str(args.chrome.resolve()), browser_dir],
                                               check=True, timeout=150)
                                projects = client.get("projects")
                                projects.raise_for_status()
                                [created] = projects.json()
                                project = created["id"]
                        else:
                            upload = client.post("projects/analyze", files=files)
                            upload.raise_for_status()
                            project = upload.json()["id"]
                        verify_fixture(client, project)
                        for page in ("", "/architecture", "/dependencies", "/traceability", "/graph",
                                     "/tests", "/documentation", "/ask", "/editor", "/change-impact"):
                            result = client.get(f"{url}projects/{project}{page}")
                            result.raise_for_status()
                            assert 'id="root"' in result.text
                        print(f"PASS {FIXTURE}: upload, REQ-001 evidence and exclusions, ten SPA routes")
                finally:
                    vite.terminate()
        finally:
            server.should_exit = True
            worker.join(timeout=15)


if __name__ == "__main__":
    main()
