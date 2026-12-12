"""Trusted host-side private broker. Do not expose to public network.

Only this dedicated local account needs access to the sandbox runtime.
No user-provided commands, paths, image names or credentials in the worker.
"""
import hmac
from http.server import HTTPServer, BaseHTTPRequestHandler
import json
import os
from pathlib import Path
import re
import selectors
import subprocess
import time

MAX_INPUT = 20 * 1024 * 1024
MAX_OUTPUT = 12 * 1024 * 1024
SECRET = os.environ.get("PF_PPTX_BROKER_SECRET", "")
IMAGE = os.environ.get("PF_PPTX_RUNTIME_IMAGE", "")
LAUNCHER = Path(__file__).resolve().with_name("run-isolated.sh")
PORT = int(os.environ.get("PF_PPTX_BROKER_PORT", "3110"))

def invoke(data):
    # No inherited DB/auth/provider credentials for the launcher.
    env = {k: os.environ[k] for k in ("PATH","HOME","DOCKER_HOST","DOCKER_CONFIG","XDG_RUNTIME_DIR") if k in os.environ}
    child = subprocess.Popen(["bash",str(LAUNCHER),"worker",IMAGE],stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=env)
    output = bytearray()
    position = 0
    deadline = time.monotonic() + 34
    try:
        with selectors.DefaultSelector() as sel:
            os.set_blocking(child.stdin.fileno(),False)
            os.set_blocking(child.stdout.fileno(),False)
            sel.register(child.stdin,selectors.EVENT_WRITE)
            sel.register(child.stdout,selectors.EVENT_READ)
            while sel.get_map():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError()
                for key,_ in sel.select(min(remaining,.25)):
                    stream = key.fileobj
                    if stream is child.stdin:
                        try:
                            position += os.write(stream.fileno(),memoryview(data)[position:position+65536])
                        except BrokenPipeError:
                            sel.unregister(stream);stream.close()
                            continue
                        if position == len(data):
                            sel.unregister(stream);stream.close()
                    else:
                        block = os.read(stream.fileno(),65536)
                        if not block:
                            sel.unregister(stream);stream.close()
                        else:
                            output.extend(block)
                            if len(output)>MAX_OUTPUT:
                                raise ValueError("output ceiling")
        code=child.wait(timeout=max(.1,deadline-time.monotonic()))
        if code not in (0,2) or not output:
            raise ValueError("worker failure")
        result=json.loads(output)
        if not isinstance(result,dict) or result.get("status")!=("OK" if code==0 else "REJECTED"):
            raise ValueError("worker response")
        return bytes(output)
    finally:
        if child.poll() is None:
            child.terminate()
            try: child.wait(timeout=4)
            except subprocess.TimeoutExpired:
                child.kill();child.wait()
        for stream in (child.stdin,child.stdout):
            if not stream.closed: stream.close()

class Handler(BaseHTTPRequestHandler):
    protocol_version="HTTP/1.0"
    def log_message(self,*_): pass
    def setup(self):
        super().setup()
        self.connection.settimeout(10)
    def answer(self,status,body):
        self.send_response(status)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        try:self.wfile.write(body)
        except (OSError,TimeoutError):pass
    def do_GET(self):
        self.answer(200 if self.path=="/healthz" else 404,b'{"status":"ok"}' if self.path=="/healthz" else b'{"status":"unavailable"}')
    def do_POST(self):
        if self.path!="/parse":
            self.answer(404,b'{"status":"unavailable"}');return
        auth=self.headers.get_all("Authorization",[])
        if len(auth)!=1 or not hmac.compare_digest(auth[0].encode(),("Bearer "+SECRET).encode()):
            self.answer(401,b'{"status":"unavailable"}');return
        lengths=self.headers.get_all("Content-Length",[])
        if self.headers.get("Transfer-Encoding") or len(lengths)!=1 or not re.fullmatch(r"[1-9][0-9]{0,8}",lengths[0]) or self.headers.get("Content-Type")!="application/octet-stream":
            self.answer(400,b'{"status":"unavailable"}');return
        length=int(lengths[0])
        if length>MAX_INPUT:
            self.answer(413,b'{"status":"unavailable"}');return
        try:
            deadline=time.monotonic()+10
            data=bytearray()
            while len(data)<length:
                if time.monotonic()>=deadline:raise TimeoutError()
                chunk=self.rfile.read1(min(65536,length-len(data)))
                if not chunk:raise ValueError("truncated input")
                data.extend(chunk)
            output=invoke(data)
            self.answer(200,output)
        except Exception:
            self.answer(503,b'{"status":"unavailable"}')

class Server(HTTPServer):
    request_queue_size=2
    def handle_error(self,*_): pass

if __name__=="__main__":
    if not re.fullmatch(r"[a-f0-9]{64}",SECRET) or not re.fullmatch(r"sha256:[a-f0-9]{64}",IMAGE) or not 1024<=PORT<=65535:
        raise SystemExit("Invalid trusted broker configuration")
    Server(("127.0.0.1",PORT),Handler).serve_forever()
