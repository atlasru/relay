#!/usr/bin/env python3
"""Fail closed on binaries, private paths, and credential-shaped strings in Git refs."""
from pathlib import PurePosixPath
from subprocess import run
from collections import defaultdict
import hashlib
import os
import re
import sys

REQUIRED = {".gitignore", ".gitattributes", "HISTORY.md"}
BAD_PATH = re.compile(
    r"(?i)(?:^|/)(?:data|relaydata|node_modules|target|cache|private[^/]*|"
    r"\.relay-state|\.dsh|\.desktop-build|\.desktop-dev|native-qa-[^/]*|project-state|project-registry|workspace-state)"
    r"(?:/|$)|(?:^|/)(?:\.env(?:\..*)?|\.npmrc|auth\.json|credentials?\.json|secrets?\.json|projects(?:-v[0-9]+)?\.json|project-registry\.json|project-context(?:\.json|\.txt|\.md))$"
)
BAD_EXT = re.compile(
    r"(?i)\.(?:exe|dll|pdb|obj|msi|appx|node|gguf|db(?:-wal|-shm)?|"
    r"sqlite\w*|pem|key|pfx|p12|zip|7z|bundle|log|har|ggml|onnx|safetensors|bin|wav|flac|opus|pcm)$"
)
# Public trademark notices and explicitly dummy fixture paths are not private state.
CREDENTIAL = re.compile(
    rb"(?i)(?:\b(?:sk-(?:proj-|svcacct-)?[A-Za-z0-9_]{21,}|"
    rb"gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{25,}|"
    rb"AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{32,}|hf_[A-Za-z0-9]{24,}|"
    rb"[0-9]{9,13}:[A-Z0-9_-]{33,}|"
    rb"eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,})\b|"
    rb"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----)"
)
USER_PATH = re.compile(
    rb"(?i)(?:[A-Z]:[\\/]{1,4}Users[\\/]{1,4}|/home/|/mnt/[A-Z]/users/)"
    rb"(?!example\b|public\b|username\b|user\b)[A-Za-z0-9_.-]{3,}"
)
FONT_SHA256 = {
    "ui-r11/fonts/InterVariable.woff2": "693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3",
    "ui-r12/fonts/InterVariable.woff2": "693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3",
    "ui-r13/fonts/InterVariable.woff2": "693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3",
    "ui-r11/fonts/InterVariable-Italic.woff2": "e564f652916db6c139570fefb9524a77c4d48f30c92928de9db19b6b5c7a262a",
    "ui-r12/fonts/InterVariable-Italic.woff2": "e564f652916db6c139570fefb9524a77c4d48f30c92928de9db19b6b5c7a262a",
    "ui-r13/fonts/InterVariable-Italic.woff2": "e564f652916db6c139570fefb9524a77c4d48f30c92928de9db19b6b5c7a262a",
}
FONT_SHA256.update({
    "ui-r13/fonts/GoogleSans.woff2": "c16442410e76972a65c2e0b783bd9c87a78b3ca35e44fff5ea9d3f9d50d03653",
    "ui-r13/fonts/GoogleSans-Italic.woff2": "c713409ea0e74ee2377761dc4105181d725cc541a7deb07e3442139d1aaa9f87",
})
FONT_LICENSES = {
    **{f"ui-{rev}/fonts/Inter-LICENSE.txt": "262481e844521b326f5ecd053e59b98c8b2da78c8ee1bdbb6e8174305e54935a" for rev in ("r11", "r12", "r13")},
    "ui-r13/fonts/GoogleSans-OFL.txt": "2b75ef20f13d83a7514aee452c4782c20cdc9ff2dee17600f44d37a06d4fb958",
    "ui-r13/fonts/GoogleSans-TRADEMARKS.md": "215bc8c1ce46d1b81531f33ebb5af201e7a5da76b8f3ae4c705336fd70fc89e1",
}
FONT_BUNDLES = [
    (
        f"Inter ({rev})",
        {f"ui-{rev}/fonts/InterVariable.woff2", f"ui-{rev}/fonts/InterVariable-Italic.woff2"},
        {f"ui-{rev}/fonts/Inter-LICENSE.txt", f"ui-{rev}/fonts/README.md"},
    )
    for rev in ("r11", "r12", "r13")
] + [
    (
        "Google Sans (r13)",
        {"ui-r13/fonts/GoogleSans.woff2", "ui-r13/fonts/GoogleSans-Italic.woff2"},
        {"ui-r13/fonts/GoogleSans-OFL.txt", "ui-r13/fonts/GoogleSans-TRADEMARKS.md", "ui-r13/fonts/README.md", "THIRD_PARTY.md"},
    )
]

MAX_BLOB = 2 * 1024 * 1024

env = {k:v for k,v in os.environ.items() if not k.startswith("GIT_")}
env.update(GIT_TERMINAL_PROMPT="0", GIT_NO_REPLACE_OBJECTS="1")

def git(*args, data=None):
    return run(["git",*args], check=True, env=env, input=data, capture_output=True).stdout

# Inspect Git objects, not credentials, state folders, global configs, archives, or untracked disk contents.
index = sys.argv[1:] == ["--index"]
if sys.argv[1:] not in ([], ["--index"]):
    raise SystemExit("Usage: python scripts/audit-release.py [--index]")
refs = ["index"] if index else git("rev-list","--all").decode().split()
if not refs:
    raise SystemExit("No reachable commits to inspect.")
seen_blobs = defaultdict(set)
visible_google_notices = set()
problems = set()
for ref in refs:
    listing = git("ls-files","--stage","-z") if index else git("ls-tree","--full-tree","-r","-z",ref)
    paths = set()
    third_party_oid = None
    for row in listing.split(b"\0"):
        if not row: continue
        meta, name = row.decode("utf-8").split("\t",1)
        mode, typ, oid = meta.split(" ")
        if index:
            oid, stage = typ, oid
            typ = "blob" if stage == "0" else "unmerged"
        if typ != "blob" or mode not in ("100644","100755"):
            problems.add((name,"unexpected mode or object type")); continue
        q = PurePosixPath(name)
        if q.is_absolute() or ":" in name or "\\" in name or {"..",".git"}.intersection(q.parts):
            problems.add((name,"non-portable path")); continue
        if BAD_PATH.search(name) or BAD_EXT.search(name):
            problems.add((name,"private state or build output")); continue
        paths.add(name)
        seen_blobs[oid].add(name)
        if name == "THIRD_PARTY.md": third_party_oid = oid
    for label, fonts, notices in FONT_BUNDLES:
        if paths.intersection(fonts) and not (fonts | notices).issubset(paths):
            problems.add((ref[:12], f'incomplete licensed font bundle ({label})'))
    if third_party_oid and "ui-r13/fonts/GoogleSans.woff2" in paths:
        visible_google_notices.add(third_party_oid)
    if not REQUIRED.issubset(paths):
        problems.add((ref[:12],"missing history metadata"))
# Batch read exactly the blobs referenced by the trees; never display a matched value.
requested = "\n".join(seen_blobs) + "\n"
headers = git("cat-file","--batch-check=%(objectname) %(objecttype) %(objectsize)",data=requested.encode()).splitlines()
items = []
for header in headers:
    oid, typ, size = header.decode().split()
    if oid not in seen_blobs or typ != "blob" or not 0 <= int(size) <= MAX_BLOB:
        problems.add((next(iter(seen_blobs[oid])),"invalid or oversized source blob"))
    else: items.append(oid)
blob_data = git("cat-file","--batch",data=("\n".join(items)+"\n").encode())
pos = 0
for oid in items:
    header_end = blob_data.index(b"\n",pos)
    oid2, typ, size = blob_data[pos:header_end].decode().split()
    assert oid2 == oid and typ == "blob"
    end = header_end + 1 + int(size)
    data = blob_data[header_end+1:end]
    assert blob_data[end] == 10
    pos = end + 1
    for name in seen_blobs[oid]:
        ext = PurePosixPath(name).suffix.lower()
        if name == "THIRD_PARTY.md" and oid in visible_google_notices:
            # This file is in the portable and installed payload; the WebView's
            # embedded font notices alone are not easily visible to the user.
            normalized = data.replace(b"\r\n", b"\n")
            for title, canonical_sha in (
                (b"Google Sans OFL", "eaf5689c0510598df070e37d7a3ce1353f3a0873313e1cf2e01f82f71bdfcf15"),
                (b"Google Sans trademark notice", "215bc8c1ce46d1b81531f33ebb5af201e7a5da76b8f3ae4c705336fd70fc89e1"),
            ):
                marker = b"### " + title + b"\n\n```text\n"
                parts = normalized.split(marker)
                if len(parts) != 2 or b"\n```" not in parts[1] or hashlib.sha256(parts[1].split(b"\n```", 1)[0].rstrip(b"\n")).hexdigest() != canonical_sha:
                    problems.add((name, "missing or modified bundled Google Sans notice"))
        if ext == ".woff2":
            if name not in FONT_SHA256 or hashlib.sha256(data).hexdigest() != FONT_SHA256[name] or not data.startswith(b"wOF2"):
                problems.add((name, "unapproved or modified WOFF2 font"))
        elif name in FONT_LICENSES:
            if hashlib.sha256(data).hexdigest() != FONT_LICENSES[name]:
                problems.add((name, "modified font license or trademark notice"))
        elif ext == ".png":
            if not data.startswith(b"\x89PNG\r\n\x1a\n"):
                problems.add((name,"invalid image"))
            else:
                j = 8
                while j < len(data):
                    n = int.from_bytes(data[j:j+4],"big")
                    chunk = data[j+4:j+8]
                    if chunk in (b"tEXt",b"zTXt",b"iTXt",b"eXIf"):
                        problems.add((name,"image metadata needs review"))
                    j += n+12
                if j != len(data): problems.add((name,"invalid PNG chunks"))
        elif ext == ".ico":
            if not data.startswith(b"\x00\x00\x01\x00"):
                problems.add((name,"invalid Windows icon"))
        else:
            try: data.decode("utf-8-sig")
            except UnicodeDecodeError:
                problems.add((name,"unexpected non-source binary")); continue
            if b"\0" in data: problems.add((name,"binary-looking source"))
            if CREDENTIAL.search(data): problems.add((name,"credential-shaped text"))
            if USER_PATH.search(data): problems.add((name,"personal absolute path"))
            if ext == ".svg" and re.search(rb"(?i)(?:<script\b|\son\w+\s*=|href\s*=\s*[\"'](?:https?:|file:|data:))",data):
                problems.add((name,"active or linked SVG content"))
if problems:
    for name, cause in sorted(problems):
        print(f"{name}: {cause}",file=sys.stderr)
    sys.exit(1)
print(f"Source audit passed: {len(refs)} {'index' if index else 'reachable commit(s)'}, {len(seen_blobs)} distinct blobs.")
