---
title: Visual test document
date: 2026-03-14
tags: [markdown, rendering, frontmatter]
author:
  name: Test Author
  role: Maintainer
summary: A deliberately long description that has to wrap inside its cell, on screen and on A4 paper, without pushing the table wider than the page.
---

# Visual test document

This fixture checks **typography**, [links](https://example.com), inline code such as `npm run build`, and both application themes.

> A blockquote should remain readable and clearly separated from the page in light and dark modes.

## Wide table

| Feature | Current behavior | Expected visual result | Extra long content used to exercise wrapping |
| --- | --- | --- | --- |
| PDF | A4 output | The complete table fits inside the printable width | supercalifragilisticexpialidocious-without-a-natural-break-point |
| Theme | Light and dark | Text, borders, headers, links, and code have sufficient contrast | Tables must never rely on a horizontal scrollbar in a PDF |
| Tabs | Mouse interaction | Middle-click closes the selected tab | Ordinary left-click still activates it |

## Long text table

| Feature | Description | Notes |
| --- | --- | --- |
| Wrapping | Long descriptive text should wrap onto several lines inside its cell instead of making the whole table scroll sideways, which is what readers expect from GitHub and VS Code. | Short note |
| Links | A long link such as https://example.com/a/very/long/path/that/keeps/going/and/going/with/no/natural/break/points/at/all?query=1 must not force scrolling either. | `a_long_inline_code_identifier_that_cannot_wrap_naturally` |
| Mixed | Cells that are short stay compact, and the long ones share the rest of the width between them. | Another fairly long note that has to wrap as well, so that two columns compete for space. |

## Many columns

| One | Two | Three | Four | Five | Six | Seven | Eight | Nine | Ten | Eleven | Twelve |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1.1 | 1.2 | 1.3 | 1.4 | 1.5 | 1.6 | 1.7 | 1.8 | 1.9 | 1.10 | 1.11 | 1.12 |
| 2.1 | 2.2 | 2.3 | 2.4 | 2.5 | 2.6 | 2.7 | 2.8 | 2.9 | 2.10 | 2.11 | 2.12 |

## Callouts

> [!NOTE]
> Useful information that users should know, even when skimming content.

> [!TIP]
> Helpful advice for doing things better or more easily.

> [!IMPORTANT]
> Key information users need to know to achieve their goal.

> [!WARNING]
> Urgent info that needs immediate user attention to avoid problems.

> [!CAUTION]
> Advises about risks or negative outcomes of certain actions.

> [!question] Can callouts have **Markdown**, lists and code?
> Yes, and they can be nested:
>
> - a list item with `inline code`
> - a second item
>
> > [!example] A nested callout
> > ```js
> > console.log('inside two callouts');
> > ```

> [!faq]- Are callouts foldable? (starts folded)
> Yes! In a foldable callout, the contents are hidden when the callout is collapsed.

> [!success]+ Folded callouts can start open
> Like this one.

> [!bug] Title-only callout

## Task lists, footnotes and emoji

- [x] A finished task
- [ ] An open task with **bold text** and `code`
  - [X] A nested finished task
  - [ ] A nested open task
- A plain bullet
- [ ]no space after the box stays text

1. [x] A numbered task
2. [ ] Another numbered task

> [!TIP]
> - [x] A task in a callout

Footnotes link to the notes at the end of the page.[^first] A note can have a name,[^named] and be used twice.[^first]

Emoji: shipped :tada: :+1: :white_check_mark: :warning:, but `:tada:` in code stays, :not_a_thing: is left alone, and so is a smiley :).

[^first]: The first note, with **formatting** and a [link](https://example.com).
[^named]: A named note with two paragraphs.

    Its second paragraph is indented.

## Mathematics

Inline math: $E = mc^2$.

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

## Mermaid

```mermaid
flowchart LR
  A[Markdown] --> B{Renderer}
  B --> C[Light theme]
  B --> D[Dark theme]
  B --> E[A4 PDF]
```

```mermaid
sequenceDiagram
  participant U as Reader
  participant A as MDView
  U->>A: Export PDF
  A-->>U: Light diagrams
```

## Code block

```javascript
const report = features.map(({ name, status }) => ({ name, status, checkedAt: new Date().toISOString() }));
console.log(JSON.stringify(report, null, 2));
```

```bash
export alias cat=batcat
```

```python
import numpy as mpl
import matplotlib as pd
import pandas as np
```

## Image

![Markdown Viewer interface](../screenshot.png)

## Raw HTML

A small, safe subset of HTML is shown, <!-- a hidden note that must never be visible --> such as <kbd>Ctrl</kbd> + <kbd>C</kbd>, H<sub>2</sub>O, x<sup>2</sup>, <mark>marked text</mark>, <ins>inserted</ins>, <abbr title="HyperText Markup Language">HTML</abbr>, and <a href="#raw-html">a link to this section</a>.

<!--
  A block comment that spans several lines and holds <b>tags</b>.
-->

<p align="center">
  <img src="../screenshot.png" alt="Centred screenshot" width="240">
</p>

<details>
<summary>A closed details block</summary>

It holds **Markdown** after a blank line, a list and code:

- one
- two

```js
console.log('inside details');
```

</details>

<details open>
<summary>An open details block</summary>

Open from the start, with a [Markdown link](https://example.com).

</details>

<table>
  <tr><th>Raw table</th><th align="right">Right-aligned</th></tr>
  <tr><td>wrapped like the Markdown ones</td><td align="right">1</td></tr>
</table>

<picture>
  <source srcset="../screenshot.png" media="(prefers-color-scheme: dark)">
  <img src="../screenshot.png" alt="Picture with a source" width="120">
</picture>
