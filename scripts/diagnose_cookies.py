import browser_cookie3 as bc3
from pprint import pprint

browsers = [
    ("chrome", bc3.chrome),
    ("chromium", bc3.chromium),
    ("opera", bc3.opera),
    ("opera_gx", bc3.opera_gx),
    ("brave", bc3.brave),
    ("edge", bc3.edge),
    ("vivaldi", bc3.vivaldi),
    ("firefox", bc3.firefox),
    ("librewolf", bc3.librewolf),
    ("safari", bc3.safari),
]

domains = ["gemini.google.com", "google.com", "accounts.google.com", ""]

for domain in domains:
    print("\n==== domain: %s ====" % (domain or "(any)"))
    for name, fn in browsers:
        try:
            jar = fn(domain_name=domain) if domain else fn()
            cookies = {c.name: c.value for c in jar}
            keys = list(cookies.keys())[:20]
            print(f"{name}: {len(keys)} names (showing up to 20): {keys}")
            if "__Secure-1PSID" in cookies or "__Secure-1PSIDTS" in cookies:
                flags = (
                    "__Secure-1PSID" in cookies,
                    "__Secure-1PSIDTS" in cookies,
                )
                print(f"  -> Found keys: __Secure-1PSID={flags[0]}, __Secure-1PSIDTS={flags[1]}")
        except Exception as e:
            print(f"{name}: error: {type(e).__name__}: {e}")

print('\nDiagnostic done.')