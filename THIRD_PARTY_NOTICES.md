# Third-party notices

## Fonts and assets

Syne and Space Mono are distributed under SIL OFL 1.1. The bundled licence texts are in [Syne](assets/fonts/Syne/OFL.txt) and [Space Mono](assets/fonts/Space_Mono/OFL.txt). Retain the notices and licence texts with redistributed fonts.

The Syne TTF name tables identify Copyright 2019 The Syne Project Authors. The bundled Syne OFL text also carries a 2017 notice. Retain both notices. Space Mono identifies Copyright 2016 The Space Mono Project Authors. The [Syne](https://github.com/google/fonts/tree/main/ofl/syne) and [Space Mono](https://github.com/google/fonts/tree/main/ofl/spacemono) upstream distributions provide additional licensing information.

The Dreamer marks, icons, artwork and bundled audio are project assets. Ownership and redistribution permission require confirmation from the rights holder. No third-party rights are inferred from their presence. See [brand usage](BRAND-USAGE.md) for the separate brand policy.

## Software

Electron includes Chromium, Node.js and other components. Preserve the Electron and Chromium notices distributed with the packaged runtime. Build-time packages retain their individual licences. The [lockfile licence inventory](docs/dependency-licenses.json) records declared package licences, including nested dependencies. Inspect installed package notices for attribution and additional obligations before distributing those packages.

The lockfile declares permissive licences including MIT, ISC, BSD, Apache-2.0 and BlueOak-1.0.0, plus Python-2.0, 0BSD and WTFPL alternatives. These do not replace individual licence terms. MPL 2.0 applies to project source code and does not relicense dependencies.

The clean install contained 264 locked packages. Sixteen installed package directories lacked a standalone top-level licence or notice file. Review their declared terms and upstream notices before redistributing those packages. The WTFPL declaration in `truncate-utf8-bytes` is in build tooling and warrants policy review. The publication source contains no installed dependency directories.
