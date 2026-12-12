"""Unprivileged worker protocol: bounded ZIP bytes on stdin, one JSON result.

No filesystem input path, no DB/provider access, no raw input or exception
messages on stdout/stderr. Launcher provides container isolation.
"""
import json
import resource
import signal
import sys
sys.path.insert(0, '/opt/pptx') if sys.flags.isolated else None
from parser import LIMITS, Rejected, extract

def limit_time(*_):
    raise Rejected("TIME_LIMIT")

def main():
    try:
        resource.setrlimit(resource.RLIMIT_AS, (LIMITS["memoryBytes"], LIMITS["memoryBytes"]))
        resource.setrlimit(resource.RLIMIT_CPU, (25, 26))
        resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        signal.signal(signal.SIGALRM, limit_time)
        signal.signal(signal.SIGXCPU, limit_time)
        signal.alarm(LIMITS["wallSeconds"] - 1)
        data = sys.stdin.buffer.read(LIMITS["compressedBytes"] + 1)
        if len(data) > LIMITS["compressedBytes"]:
            raise Rejected("COMPRESSED_LIMIT")
        result = extract(data)
        encoded = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if len(encoded) > 12 * 1024 * 1024:
            raise Rejected("OUTPUT_LIMIT")
        sys.stdout.buffer.write(encoded + b"\n")
        return 0
    except Rejected as e:
        code = e.code
    except MemoryError:
        code = "MEMORY_LIMIT"
    except Exception:
        code = "PARSER_FAILURE"
    finally:
        signal.alarm(0)
    sys.stdout.write(json.dumps({"status": "REJECTED", "code": code}, separators=(",", ":")) + "\n")
    return 2

if __name__ == "__main__":
    sys.exit(main())
