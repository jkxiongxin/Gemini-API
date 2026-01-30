import os
import sys
import shutil
import tempfile
from http.cookiejar import CookieJar
from pathlib import Path

from .logger import logger


def _windows_cookie_candidates() -> dict[str, dict[str, list[str] | str]]:
    local = os.getenv("LOCALAPPDATA", "")
    roaming = os.getenv("APPDATA", "")
    return {
        "chrome": {
            "cookies": [
                os.path.join(local, "Google", "Chrome", "User Data", "Default", "Network", "Cookies"),
                os.path.join(local, "Google", "Chrome", "User Data", "Default", "Cookies"),
            ],
            "key_file": os.path.join(local, "Google", "Chrome", "User Data", "Local State"),
        },
        "chromium": {
            "cookies": [
                os.path.join(local, "Chromium", "User Data", "Default", "Network", "Cookies"),
                os.path.join(local, "Chromium", "User Data", "Default", "Cookies"),
            ],
            "key_file": os.path.join(local, "Chromium", "User Data", "Local State"),
        },
        "edge": {
            "cookies": [
                os.path.join(local, "Microsoft", "Edge", "User Data", "Default", "Network", "Cookies"),
                os.path.join(local, "Microsoft", "Edge", "User Data", "Default", "Cookies"),
            ],
            "key_file": os.path.join(local, "Microsoft", "Edge", "User Data", "Local State"),
        },
        "brave": {
            "cookies": [
                os.path.join(local, "BraveSoftware", "Brave-Browser", "User Data", "Default", "Network", "Cookies"),
                os.path.join(local, "BraveSoftware", "Brave-Browser", "User Data", "Default", "Cookies"),
            ],
            "key_file": os.path.join(local, "BraveSoftware", "Brave-Browser", "User Data", "Local State"),
        },
        "vivaldi": {
            "cookies": [
                os.path.join(local, "Vivaldi", "User Data", "Default", "Network", "Cookies"),
                os.path.join(local, "Vivaldi", "User Data", "Default", "Cookies"),
            ],
            "key_file": os.path.join(local, "Vivaldi", "User Data", "Local State"),
        },
        "opera": {
            "cookies": [
                os.path.join(roaming, "Opera Software", "Opera Stable", "Network", "Cookies"),
                os.path.join(roaming, "Opera Software", "Opera Stable", "Cookies"),
            ],
            "key_file": os.path.join(roaming, "Opera Software", "Opera Stable", "Local State"),
        },
        "opera_gx": {
            "cookies": [
                os.path.join(roaming, "Opera Software", "Opera GX Stable", "Network", "Cookies"),
                os.path.join(roaming, "Opera Software", "Opera GX Stable", "Cookies"),
            ],
            "key_file": os.path.join(roaming, "Opera Software", "Opera GX Stable", "Local State"),
        },
    }


def _first_existing_path(paths: list[str]) -> str | None:
    for path in paths:
        if path and os.path.isfile(path):
            return path
    return None


def _copy_cookie_db(src: str) -> str | None:
    try:
        fd, dst = tempfile.mkstemp(prefix="cookie_copy_", suffix=".sqlite")
        os.close(fd)
        shutil.copyfile(src, dst)
        return dst
    except Exception:
        return None


def load_browser_cookies(domain_name: str = "", verbose=True) -> dict:
    """
    Try to load cookies from all supported browsers and return combined cookiejar.
    Optionally pass in a domain name to only load cookies from the specified domain.

    Parameters
    ----------
    domain_name : str, optional
        Domain name to filter cookies by, by default will load all cookies without filtering.
    verbose : bool, optional
        If `True`, will print more infomation in logs.

    Returns
    -------
    `dict[str, dict]`
        Dictionary with browser as keys and their cookies for the specified domain as values.
        Only browsers that have cookies for the specified domain will be included.
    """

    import browser_cookie3 as bc3

    cookies = {}
    for cookie_fn in [
        bc3.chrome,
        bc3.chromium,
        bc3.opera,
        bc3.opera_gx,
        bc3.brave,
        bc3.edge,
        bc3.vivaldi,
        bc3.firefox,
        bc3.librewolf,
        bc3.safari,
    ]:
        temp_copy = None
        try:
            jar: CookieJar = cookie_fn(domain_name=domain_name)
            if jar:
                cookies[cookie_fn.__name__] = {
                    cookie.name: cookie.value for cookie in jar
                }
        except bc3.BrowserCookieError:
            pass
        except PermissionError as e:
            retried = False
            if sys.platform == "win32":
                candidates = _windows_cookie_candidates().get(cookie_fn.__name__)
                if candidates:
                    cookie_path = _first_existing_path(candidates["cookies"])
                    key_file = candidates["key_file"]
                    if cookie_path and os.path.isfile(key_file):
                        temp_copy = _copy_cookie_db(cookie_path)
                        if temp_copy:
                            try:
                                jar = cookie_fn(
                                    domain_name=domain_name,
                                    cookie_file=temp_copy,
                                    key_file=key_file,
                                )
                                if jar:
                                    cookies[cookie_fn.__name__] = {
                                        cookie.name: cookie.value for cookie in jar
                                    }
                                retried = True
                            except Exception:
                                pass
            if verbose and not retried:
                logger.warning(
                    f"Permission denied while trying to load cookies from {cookie_fn.__name__}. {e}"
                )
        except Exception as e:
            if verbose:
                logger.error(
                    f"Error happened while trying to load cookies from {cookie_fn.__name__}. {e}"
                )
        finally:
            if temp_copy:
                try:
                    os.remove(temp_copy)
                except Exception:
                    pass

    return cookies
