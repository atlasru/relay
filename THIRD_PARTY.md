# Third-party notices and source history

This repository publishes Relay's source snapshots, not installed third-party runtimes. Original asset and project names identify their authors only. The public repo does not imply affiliation with or endorsement by DeepSeek, OpenAI, OpenCode or other vendors.

| Component | Provenance |
| --- | --- |
| DeepSeek Harness | [Pinned source and MIT license](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/LICENSE). Full R3 desktop overlay and patch in `snapshot/r3`; necessary Host parts in `patches/dsh-native-host.patch`. [License text](licenses/DSH-LICENSE.txt) and [upstream notices](licenses/DSH-THIRD-PARTY-NOTICES.md) retained. |
| OpenCode | [v2.6.3 MIT license](https://github.com/anomalyco/opencode/blob/v2.6.3/LICENSE), also [retained here](licenses/OpenCode-LICENSE.txt). Relay calls the documented local server. Official binaries are staged separately; no OpenCode runtime is redistributed by this repository. |
| Freefall | Upstream MIT notice preserved with the adapters. R13 uses Relay's own compiled helper from checked-in source; R2–R5 depended on separately installed upstream Freefall. See [R13 notice](modules-r13/LICENSE.freefall). |
| Marked 18.0.11 and entities 8.0.0 | Vendored Markdown lexer and entity decoder; [provenance and notices](ui-r13/markdown-VENDOR.md), including MIT and BSD-2-Clause license texts in the same folder. |
| DeskMate | Compact mascot styling and quick companion interactions adapted from [atlasru/deskmate](https://github.com/atlasru/deskmate), under its [retained MIT license](ui-r13/DeskMate-LICENSE.txt). The old Electron runtime, cached app state, and API keys are not carried over. |
| Orca artwork | Original SVG and ASCII artwork for Relay, informed by [NOAA Fisheries' killer-whale guide](https://www.fisheries.noaa.gov/species/killer-whale). [asciiwall](https://github.com/kesakuuta/asciiwall), [SmoothUI](https://github.com/educlopez/smoothui), and [Liquid Glass](https://liquidglass.onemorethink.dev/) were reference material only. No third-party art or interface code from them is shipped. macOS and Skydive are visual references only; no Apple fonts or proprietary interface assets are bundled. |
| Whisper.cpp | Optional offline dictation uses the separate official [v1.9.2 Windows x64 CPU runtime](https://github.com/ggml-org/whisper.cpp/releases/expanded_assets/v1.9.2) and multilingual GGML model. The [MIT notice](modules-r13/Whisper-LICENSE.txt) is retained. R13 reuses the unchanged `runtime/speech-r9` layout from R9. Runtime executables and weights are not in Git. |
| Google Sans v14.000 | Full Roman and Italic variable fonts from the pinned Google Fonts distribution, repackaged as WOFF2 without subsetting or glyph/name edits under [SIL OFL 1.1](ui-r13/fonts/GoogleSans-OFL.txt). See [the trademark notice](ui-r13/fonts/GoogleSans-TRADEMARKS.md) and [source, build recipe and SHA-256 pins](ui-r13/fonts/README.md). Relay Sans is a local CSS alias only; no affiliation or endorsement by Google is implied. |
| Build/runtime dependencies | Rust/Tauri and Node retain their upstream licenses. [Build guide](BUILD-WINDOWS.md) documents how to obtain staged dependencies; no dependency executable, model weights or signed packaging material goes into Git. |

No blanket license is asserted for new, project-specific work by importing these snapshots. The individual upstream notices continue to govern the parts to which they apply.

## Google Sans notices (bundled with Relay)

This document is copied next to the executable in the portable and installed
payload. The original, separately pinned notice files are in the source checkout.

### Google Sans OFL

```text
Copyright 2025 The Google Sans Project Authors (https://github.com/googlefonts/googlesans)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://openfontlicense.org


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

### Google Sans trademark notice

```text
Google Sans Trademarks
===========================

Google commissioned the Google Sans fonts collection, including Google Sans, as 'work for hire' and owns all rights to these works.
However, Google also does not include within the Open Font License ([OFL.txt](OFL.txt)) any Reserved Font Names (RFNs) within the copyright statement. 

“Google”, and “Google Sans” are trademarks of Google LLC.

Use of any version of this Font Software does not allow you to use the “Google” trademark on its own or as part of any other trademarks, terms, or source identifiers.

The “Google” or “Google Sans” trademarks may be used in connection with the Original Font Software version or Modified Font Software, but such use may only be in connection with the Original Font Software and in no way may be used in a manner that may imply any affiliation with or sponsorship by Google LLC.

The “Google” or “Google Sans” trademarks may not be incorporated as part of your company name, product name, domain name, or social media profile without permission.

The “Google” or “Google Sans” trademarks should not be combined with other trademarks, terms, or source identifiers, and may not be modified without permission.

For example, Modified Versions of the Font Software may use the Google mark in a Github repo fork that is used to contribute a Pull Request to the [github.com/googlefonts/googlesans](https://github.com/googlefonts/googlesans) repo.
```
