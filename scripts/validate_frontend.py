
from html.parser import HTMLParser
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
HTML_FILE = ROOT / "index.html"

class FrontendParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids = []
        self.duplicate_ids = set()
        self.title_depth = 0
        self.title_parts = []
        self.html_found = False
        self.head_found = False
        self.body_found = False

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        attributes = dict(attrs)

        if tag == "html":
            self.html_found = True
        elif tag == "head":
            self.head_found = True
        elif tag == "body":
            self.body_found = True
        elif tag == "title":
            self.title_depth += 1

        element_id = attributes.get("id")
        if element_id:
            if element_id in self.ids:
                self.duplicate_ids.add(element_id)
            self.ids.append(element_id)

    def handle_endtag(self, tag):
        if tag.lower() == "title" and self.title_depth:
            self.title_depth -= 1

    def handle_data(self, data):
        if self.title_depth:
            self.title_parts.append(data.strip())

def fail(message):
    print(f"FAIL: {message}")
    sys.exit(1)

def check_file():
    print("Checking index.html...")

    if not HTML_FILE.is_file():
        fail("index.html was not found in the repository root.")

    content = HTML_FILE.read_text(encoding="utf-8-sig")

    if not re.search(r"<!doctype\s+html", content, re.IGNORECASE):
        fail("HTML5 doctype is missing.")

    parser = FrontendParser()

    try:
        parser.feed(content)
        parser.close()
    except Exception as error:
        fail(f"HTML parsing failed: {error}")

    if not parser.html_found:
        fail("Missing <html> element.")

    if not parser.head_found:
        fail("Missing <head> element.")

    if not parser.body_found:
        fail("Missing <body> element.")

    if not "".join(parser.title_parts).strip():
        fail("Page title is missing or empty.")

    if parser.duplicate_ids:
        duplicates = ", ".join(sorted(parser.duplicate_ids))
        fail(f"Duplicate HTML IDs found: {duplicates}")

    print("PASS: HTML structure and IDs.")

def check_javascript():
    print("Checking inline JavaScript syntax...")

    content = HTML_FILE.read_text(encoding="utf-8-sig")

    script_pattern = re.compile(
        r"<script\b([^>]*)>(.*?)</script\s*>",
        re.IGNORECASE | re.DOTALL
    )

    checked = 0

    for match in script_pattern.finditer(content):
        attributes = match.group(1)
        script = match.group(2).strip()

        if not script:
            continue

        type_match = re.search(
            r"""\btype\s*=\s*["']?([^"'\s>]+)""",
            attributes,
            re.IGNORECASE
        )

        if type_match:
            script_type = type_match.group(1).lower()
            allowed_types = {
                "text/javascript",
                "application/javascript",
                "text/ecmascript",
                "application/ecmascript",
                "module",
            }

            if script_type not in allowed_types:
                continue

        with tempfile.NamedTemporaryFile(
            mode="w",
            suffix=".js",
            encoding="utf-8",
            delete=False
        ) as temp_file:
            temp_file.write(script)
            temp_path = Path(temp_file.name)

        try:
            result = subprocess.run(
                ["node", "--check", str(temp_path)],
                capture_output=True,
                text=True
            )

            if result.returncode != 0:
                fail(
                    "JavaScript syntax error:\n"
                    + result.stderr.strip()
                )

            checked += 1

        finally:
            temp_path.unlink(missing_ok=True)

    print(f"PASS: JavaScript syntax ({checked} inline scripts checked).")

def main():
    print("Examify GH Frontend Validation")
    print("--------------------------------")

    check_file()
    check_javascript()

    print("--------------------------------")
    print("SUCCESS: All frontend validation checks passed.")

if __name__ == "__main__":
    main()
