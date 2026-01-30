import os
from pathlib import Path


def _check_file(path: Path, label: str) -> list[str]:
    msgs: list[str] = []
    if not path.exists():
        msgs.append(f"[MISS] {label} not found: {path}")
        return msgs
    if not path.is_file():
        msgs.append(f"[MISS] {label} is not a file: {path}")
        return msgs
    try:
        with path.open("rb") as f:
            f.read(1)
        msgs.append(f"[OK]   {label} readable: {path}")
    except PermissionError:
        msgs.append(f"[DENY] {label} permission denied: {path}")
    except Exception as exc:
        msgs.append(f"[FAIL] {label} read error: {path} ({type(exc).__name__})")
    return msgs


def _find_profiles(user_data_dir: Path) -> list[Path]:
    if not user_data_dir.is_dir():
        return []
    profiles = []
    for name in sorted(p.name for p in user_data_dir.iterdir() if p.is_dir()):
        if name == "Default" or name.startswith("Profile "):
            profiles.append(user_data_dir / name)
    return profiles


def _cookie_path(profile_dir: Path) -> Path:
    # Newer Chrome uses Network/Cookies, older uses Cookies in profile root
    network_path = profile_dir / "Network" / "Cookies"
    legacy_path = profile_dir / "Cookies"
    if network_path.exists():
        return network_path
    return legacy_path


def diagnose_chrome() -> None:
    local_appdata = os.getenv("LOCALAPPDATA")
    if not local_appdata:
        print("[FAIL] LOCALAPPDATA not set; cannot locate Chrome user data.")
        return

    user_data_dir = Path(local_appdata) / "Google" / "Chrome" / "User Data"
    print(f"[INFO] Chrome user data: {user_data_dir}")

    local_state = user_data_dir / "Local State"
    for msg in _check_file(local_state, "Local State"):
        print(msg)

    profiles = _find_profiles(user_data_dir)
    if not profiles:
        print("[MISS] No Chrome profiles found under user data.")
        return

    print(f"[INFO] Found {len(profiles)} profile(s).")
    for profile in profiles:
        print(f"\n[INFO] Profile: {profile.name}")
        cookie_file = _cookie_path(profile)
        for msg in _check_file(cookie_file, "Cookies DB"):
            print(msg)


if __name__ == "__main__":
    diagnose_chrome()
