# Relay Sans: Google Sans v14.000

Relay bundles the full Roman and Italic Google Sans variable typefaces from
the [Google Fonts distribution at commit d4eb04601981780781306966afb88e876652bab4](https://github.com/google/fonts/tree/d4eb04601981780781306966afb88e876652bab4/ofl/googlesans).
That distribution identifies the upstream
[v14.000 release](https://github.com/googlefonts/googlesans/releases/tag/v14.000).
These are the ordinary Google Sans family, not Google Sans Text or a legacy
Product Sans face. Both are distributed under SIL Open Font License 1.1;
see [GoogleSans-OFL.txt](GoogleSans-OFL.txt) and
[GoogleSans-TRADEMARKS.md](GoogleSans-TRADEMARKS.md). No reserved font name is
declared in the license. Relay's use implies no affiliation or endorsement.

The original TTFs are about 5 MB each, so Relay repackages them as WOFF2
using the pinned FontTools 4.69.1 and Brotli 1.2.1 compressor. This is format
conversion only: no subsetting, contour editing or renaming. Complete
cmap mappings, glyph order, variable axis ranges and font-name records were
verified before and after the conversion. "Relay Sans" is only the CSS
family alias; the embedded fonts retain their upstream name records.

## Source and SHA-256 pins

| Official pinned input | Bytes | SHA-256 |
| --- | ---: | --- |
| [GoogleSans[GRAD,opsz,wght].ttf](https://raw.githubusercontent.com/google/fonts/d4eb04601981780781306966afb88e876652bab4/ofl/googlesans/GoogleSans%5BGRAD%2Copsz%2Cwght%5D.ttf) | 4974940 | d0a87d835a944b8b40d0e82a5651bb59ab97b936a2aeed5946eb57e7b2a3a90a |
| [GoogleSans-Italic[GRAD,opsz,wght].ttf](https://raw.githubusercontent.com/google/fonts/d4eb04601981780781306966afb88e876652bab4/ofl/googlesans/GoogleSans-Italic%5BGRAD%2Copsz%2Cwght%5D.ttf) | 5079424 | b6662abd2131cad1b248750149a7f2b644f871ebcc9af7fe4cd1135cd290b6d1 |

The official Git blob IDs also match the downloaded sources:
`a5e76cc713206f1cfe9a7fc31cc1b6f035034d81` (Roman) and
`251bc21aa4c958e63fa192e685396fb810625090` (Italic).

| Bundled asset | Bytes | SHA-256 |
| --- | ---: | --- |
| GoogleSans.woff2 | 1584620 | c16442410e76972a65c2e0b783bd9c87a78b3ca35e44fff5ea9d3f9d50d03653 |
| GoogleSans-Italic.woff2 | 1726176 | c713409ea0e74ee2377761dc4105181d725cc541a7deb07e3442139d1aaa9f87 |
| GoogleSans-OFL.txt | 4488 | 2b75ef20f13d83a7514aee452c4782c20cdc9ff2dee17600f44d37a06d4fb958 |
| GoogleSans-TRADEMARKS.md | 1470 | 215bc8c1ce46d1b81531f33ebb5af201e7a5da76b8f3ae4c705336fd70fc89e1 |

Both faces preserve all upstream codepoints (3,749 Roman; 3,281 Italic)
and support Russian/English letters, including Ё/ё, numbers, punctuation
and combining stress/diaeresis. The axes are wght 400–700, opsz 17–18,
and GRAD −50–200; CSS uses variable weight and automatic optical sizing.
Relay requests no remote fonts and installs no font to Windows. The complete upstream
OFL and trademark notice are also included verbatim in the portable/installed
[THIRD_PARTY.md](../../THIRD_PARTY.md), next to the application.

## Reproduce

Obtain the two exact TTF inputs in a local scratch directory as
`GoogleSans.ttf` and `GoogleSans-Italic.ttf` and prepare a separate empty
output directory. Run the checked-in
[`prepare-google-sans.py`](../../scripts/prepare-google-sans.py) using
FontTools 4.69.1 and Brotli 1.2.1 in an isolated tooling environment:

```sh
python scripts/prepare-google-sans.py <input-dir> <empty-output-dir>
```

The recipe uses no network, checks both source SHA-256 pins, verifies
font metadata/coverage, enforces the existing source-blob size limit and
checks the exact WOFF2 SHA-256 pins. It will refuse existing output assets.
The normal app build uses only the bundled WOFF2s, not these tooling
packages or the large source TTFs. Prior Relay revisions keep their
historical Inter assets and license in Git; R13 no longer ships them.
