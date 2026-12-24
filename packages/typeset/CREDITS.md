# Credits

## Fonts

All are under the SIL Open Font License 1.1 and come from [google/fonts](https://github.com/google/fonts).

| File                                             | Design                                               | Source                                                                                                                                             |
| ------------------------------------------------ | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fonts/EBGaramond-wght.ttf`                      | EB Garamond 1.003, roman (variable weight)           | [`ofl/ebgaramond/EBGaramond[wght].ttf`](https://github.com/google/fonts/tree/main/ofl/ebgaramond)                                                  |
| `fonts/EBGaramond-Italic-wght.ttf`               | EB Garamond 1.003, italic (variable weight)          | [`ofl/ebgaramond/EBGaramond-Italic[wght].ttf`](https://github.com/google/fonts/tree/main/ofl/ebgaramond)                                           |
| `fonts/Literata-wght.ttf`                        | Literata, roman (variable weight)                    | [`ofl/literata/Literata[opsz,wght].ttf`](https://github.com/google/fonts/tree/main/ofl/literata)                                                   |
| `fonts/Literata-Italic-wght.ttf`                 | Literata, italic (variable weight)                   | [`ofl/literata/Literata-Italic[opsz,wght].ttf`](https://github.com/google/fonts/tree/main/ofl/literata)                                            |
| `fonts/SourceSans3-wght.ttf`                     | Source Sans 3, roman (variable weight)               | [`ofl/sourcesans3/SourceSans3[wght].ttf`](https://github.com/google/fonts/tree/main/ofl/sourcesans3)                                               |
| `fonts/SourceSans3-Italic-wght.ttf`              | Source Sans 3, italic (variable weight)              | [`ofl/sourcesans3/SourceSans3-Italic[wght].ttf`](https://github.com/google/fonts/tree/main/ofl/sourcesans3)                                        |
| `fonts/AtkinsonHyperlegibleNext-wght.ttf`        | Atkinson Hyperlegible Next, roman (variable weight)  | [`ofl/atkinsonhyperlegiblenext/AtkinsonHyperlegibleNext[wght].ttf`](https://github.com/google/fonts/tree/main/ofl/atkinsonhyperlegiblenext)        |
| `fonts/AtkinsonHyperlegibleNext-Italic-wght.ttf` | Atkinson Hyperlegible Next, italic (variable weight) | [`ofl/atkinsonhyperlegiblenext/AtkinsonHyperlegibleNext-Italic[wght].ttf`](https://github.com/google/fonts/tree/main/ofl/atkinsonhyperlegiblenext) |
| `fonts/IBMPlexMono-Regular.ttf`                  | IBM Plex Mono, regular                               | [`ofl/ibmplexmono/IBMPlexMono-Regular.ttf`](https://github.com/google/fonts/tree/main/ofl/ibmplexmono)                                             |

| Family                     | Copyright                                                                                                              | Licence text                             |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| EB Garamond                | 2017 The EB Garamond Project Authors (<https://github.com/octaviopardo/EBGaramond12>): Georg Duffner and Octavio Pardo | `fonts/OFL.txt`                          |
| Literata                   | 2017 The Literata Project Authors (<https://github.com/googlefonts/literata>)                                          | `fonts/OFL-Literata.txt`                 |
| Source Sans 3              | 2010–2020 Adobe, with Reserved Font Name “Source”                                                                      | `fonts/OFL-SourceSans3.txt`              |
| Atkinson Hyperlegible Next | 2020–2024 The Atkinson Hyperlegible Next Project Authors (<https://github.com/googlefonts/atkinson-hyperlegible-next>) | `fonts/OFL-AtkinsonHyperlegibleNext.txt` |
| IBM Plex Mono              | 2017 IBM Corp., with Reserved Font Name “Plex”                                                                         | `fonts/OFL-IBMPlexMono.txt`              |

The two files of Literata were reduced to one optical size, 12 points, with fontTools
(`varLib.instancer`, `opsz=12`); its licence reserves no font name. The others are unmodified apart
from their file names.

## Ornaments

The ornaments in `src/ornaments.ts` were drawn for this project and are covered by its licence.

## Libraries

| Package                                              | Use                                 | Licence |
| ---------------------------------------------------- | ----------------------------------- | ------- |
| [harfbuzzjs](https://github.com/harfbuzz/harfbuzzjs) | Shaping and glyph outlines          | MIT     |
| [hyphen](https://github.com/ytiurin/hyphen)          | Hyphenation, with patterns from TeX | ISC     |
