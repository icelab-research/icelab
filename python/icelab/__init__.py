"""ice lab media sdk with the legacy raidzero imports kept compatible."""

from importlib import import_module
import sys

from raidzero import *
from raidzero import __all__ as _legacy_exports, __version__
from raidzero import (
    AsyncRaidzeroMedia as AsyncIceLabMedia,
    RaidzeroMedia as IceLabMedia,
    RaidzeroMediaAlertCallbackError as IceLabMediaAlertCallbackError,
    RaidzeroMediaError as IceLabMediaError,
    RaidzeroMediaPollTimeoutError as IceLabMediaPollTimeoutError,
    RaidzeroMediaRequestTimeoutError as IceLabMediaRequestTimeoutError,
)

# share module objects so models and exception identities stay compatible.
for _module_name in ("async_client", "client", "errors", "models", "_wire"):
    _module = import_module(f"raidzero.{_module_name}")
    sys.modules[f"{__name__}.{_module_name}"] = _module
    globals()[_module_name] = _module

__all__ = [
    *_legacy_exports,
    "IceLabMedia",
    "AsyncIceLabMedia",
    "IceLabMediaError",
    "IceLabMediaAlertCallbackError",
    "IceLabMediaPollTimeoutError",
    "IceLabMediaRequestTimeoutError",
]
