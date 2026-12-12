import unittest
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
        self.assertEqual(g.parse_probe('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"status":"ready"}', g.HEALTH["api"]), g.HEALTH["api"])
        with self.assertRaises(g.TransportError):
            g.parse_probe('HTTP/1.1 503 Unavailable\n\n{}', g.HEALTH["api"])
        with self.assertRaises(g.GuardError):
            g.parse_probe('HTTP/1.1 200 OK\n\n{"status":"ok"}', g.HEALTH["api"])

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
