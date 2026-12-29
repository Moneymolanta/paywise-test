"""Usage: python3 scripts/setup.py path/to/your/index.html  ->  writes public/index.html"""
import pathlib, shutil, subprocess, sys, tempfile

here = pathlib.Path(__file__).resolve().parent
src = pathlib.Path(sys.argv[1])
with tempfile.TemporaryDirectory() as tmp:
    work = pathlib.Path(tmp) / "index.html"
    shutil.copy(src, work)
    if "exportAccounts" not in work.read_text(encoding="utf-8"):
        subprocess.run([sys.executable, str(here / "upgrade_paywise.py"), str(work)], check=True)
        work = work.with_name("index.upgraded.html")
    html = work.read_text(encoding="utf-8")

def insert(marker, anchor, text, after=False):
    global html
    if marker in html:
        return
    if anchor not in html:
        sys.exit(f"Nothing written. Not found: {anchor}")
    html = html.replace(anchor, anchor + text if after else text + anchor, 1)

insert('src="/sync.js"', "<head>", """
  <script src="/sync.js"></script>
  <link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">
  <link rel="apple-touch-icon" href="/icon-192.png">
  <meta name="theme-color" content="#5d7a69">""", after=True)
insert("paywise-bank-ready", "const allAccounts = useMemo(", (here / "app-hook.js").read_text(encoding="utf-8") + "\n      ")
insert('src="/bank.js"', "</body>", '<script src="/bank.js"></script>\n')
(here.parent / "public" / "index.html").write_text(html, encoding="utf-8")
print("Wrote public/index.html")
