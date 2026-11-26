"""check that ice lab and legacy imports share client and error identities."""

import unittest

import icelab
import raidzero
from icelab.client import IceLabMedia
from icelab.errors import IceLabMediaError
from raidzero.client import RaidzeroMedia
from raidzero.errors import RaidzeroMediaError


class ImportCompatibilityTests(unittest.TestCase):
    def test_client_aliases_keep_identity(self):
        self.assertIs(IceLabMedia, RaidzeroMedia)
        self.assertIs(icelab.AsyncIceLabMedia, raidzero.AsyncRaidzeroMedia)
        self.assertIs(icelab.IngestRequest, raidzero.IngestRequest)

    def test_legacy_exception_handler_catches_new_name(self):
        try:
            raise IceLabMediaError("invalid_request", "request failed", 400)
        except RaidzeroMediaError as error:
            self.assertIsInstance(error, icelab.IceLabMediaError)


if __name__ == "__main__":
    unittest.main()
