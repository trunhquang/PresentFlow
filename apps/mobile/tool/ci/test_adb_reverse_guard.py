import unittest
import tempfile
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread
import time
from unittest.mock import ANY, patch
import adb_reverse_guard as g


class ReverseGuardTests(unittest.TestCase):
    def test_parse_reconnect_format(self):
        self.assertEqual(g.parse_reverse("host-17 tcp:3101 tcp:3101\nhost-17 tcp:3102 tcp:3102\n"),
                         {"tcp:3101":"tcp:3101","tcp:3102":"tcp:3102"})
        self.assertEqual(g.parse_reverse("host-18 tcp:3101 tcp:3103\n"), {"tcp:3101":"tcp:3103"})
        self.assertEqual(g.parse_reverse("host-18 tcp:4567 tcp:5678\n"), {})
        with self.assertRaises(g.GuardError):
            g.parse_reverse("host-18 tcp:3102 tcp:3102\nhost-18 tcp:3102 tcp:3102\n")

    def test_restore_missing_and_reject_bypass(self):
        self.assertEqual(g.repair_plan(g.EXPECTED), [])
        self.assertEqual(g.repair_plan({"tcp:3101":"tcp:3103"}), [("tcp:3102","tcp:3102")])
        self.assertEqual(g.repair_plan({"tcp:3101":"tcp:3101"}, True), list(g.EXPECTED.items()))
        with self.assertRaises(g.GuardError):
            g.repair_plan({"tcp:3101":"tcp:3101"})
        with self.assertRaises(g.GuardError):
            g.repair_plan({"tcp:3102":"tcp:9999"}, True)

    def test_probe_requires_status_and_identity(self):
        body = b'{"status":"ready"}'
        raw = b'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 18\r\n\r\n' + body
        result = g.parse_probe(raw, g.HEALTH["api"])
        self.assertEqual(result, {"httpStatus":200,"body":g.HEALTH["api"],"responseBytes":len(body)})
        with self.assertRaisesRegex(g.TransportError, "status=503"):
            g.parse_probe(b'HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\n\r\n', g.HEALTH["api"])
        with self.assertRaisesRegex(g.GuardError, "status=404"):
            g.parse_probe(b'HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n', g.HEALTH["api"])
        with self.assertRaisesRegex(g.GuardError, "unexpected health identity"):
            g.parse_probe(b'HTTP/1.1 200 OK\r\n\r\n{"status":"ok"}', g.HEALTH["api"])

    def test_probe_distinguishes_empty_truncated_and_chunked(self):
        with self.assertRaisesRegex(g.TransportError, "headers unavailable bytes=0"):
            g.parse_probe(b'', g.HEALTH["api"])
        with self.assertRaisesRegex(g.TransportError, "truncated body"):
            g.parse_probe(b'HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n{"status":"ready"}', g.HEALTH["api"])
        with self.assertRaisesRegex(g.TransportError, "invalid JSON"):
            g.parse_probe(b'HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\n{', g.HEALTH["api"])
        chunked = b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n12\r\n{"status":"ready"}\r\n0\r\n\r\n'
        self.assertEqual(g.parse_probe(chunked, g.HEALTH["api"])["body"], g.HEALTH["api"])

    def test_real_host_http_and_device_command_holds_stdin(self):
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                body = b'{"status":"ready"}'
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            def log_message(self, *args):
                pass
        server = HTTPServer(("127.0.0.1", 0), Handler)
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            result = g.host_probe(server.server_port, "/readyz", g.HEALTH["api"], time.monotonic()+5)
            self.assertEqual(result["httpStatus"], 200)
            self.assertEqual(result["body"], g.HEALTH["api"])
        finally:
            server.shutdown()
            server.server_close()
            worker.join(2)
        with patch.object(g, "adb", return_value=b'HTTP/1.1 200 OK\r\nContent-Length: 18\r\n\r\n{"status":"ready"}') as adb:
            result = g.probe(3101, "/readyz", g.HEALTH["api"], time.monotonic()+10)
            self.assertEqual(result["body"], g.HEALTH["api"])
            args, kw = adb.call_args
            self.assertEqual(args[:2], ("shell", "-T"))
            self.assertIn("sleep 5", args[2])
            self.assertIn("toybox nc -w 4 127.0.0.1 3101", args[2])
            self.assertTrue(kw["raw"])

    def test_layered_retry_and_fail_closed(self):
        def ok(port, route, expected, deadline):
            return {"httpStatus":200,"body":expected,"responseBytes":18}
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            with patch.object(g, "host_probe", side_effect=[g.TransportError("HTTP status=503"),
                    ok(3101,"",g.HEALTH["api"],0),ok(3103,"",g.HEALTH["api"],0),ok(3102,"",g.HEALTH["fixture"],0)]) as host, \
                    patch.object(g, "probe", side_effect=ok), patch.object(g.time, "sleep"):
                result = g.prove_health("before", root)
                self.assertEqual(result["attempts"], 2)
                self.assertEqual(list(result["layers"]), list(g.LAYERS))
                self.assertEqual(host.call_count, 4)
                self.assertTrue((root/"adb-readiness-before.json").is_file())
            with patch.object(g, "host_probe", side_effect=g.GuardError("HTTP status=404")) as host:
                with self.assertRaises(g.GuardError):
                    g.prove_health("after", root)
                self.assertEqual(host.call_count, 1)
            with patch.object(g, "host_probe", side_effect=g.TransportError("offline")) as host, patch.object(g.time, "sleep"):
                with self.assertRaisesRegex(g.GuardError, "bounded layered readiness exhausted"):
                    g.prove_health("after", root)
                self.assertEqual(host.call_count, g.READINESS_ATTEMPTS)

    def test_recover_after_transient_disconnect(self):
        with patch.object(g, "snapshot", side_effect=[g.TransportError("offline"), {}, g.EXPECTED]), \
             patch.object(g, "adb") as adb, patch.object(g.time, "sleep"):
            result = g.recover("unit")
            self.assertEqual(result["attempts"], 2)
            self.assertEqual(result["repairs"], {"tcp:3101":1,"tcp:3102":1})
            self.assertEqual(adb.call_count, 2)
            adb.assert_any_call("reverse", "--no-rebind", "tcp:3101", "tcp:3103", deadline=ANY)
            adb.assert_any_call("reverse", "--no-rebind", "tcp:3102", "tcp:3102", deadline=ANY)

    def test_recovery_budget_fails_closed(self):
        with patch.object(g, "snapshot", side_effect=g.TransportError("offline")) as snap, \
             patch.object(g.time, "sleep"):
            with self.assertRaises(g.GuardError):
                g.recover("unit")
            self.assertEqual(snap.call_count, 8)


if __name__ == "__main__":
    unittest.main()
