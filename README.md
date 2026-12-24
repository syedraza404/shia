# From Occultation to Authority — Multi-Lens Visual History of Twelver Shi‘i Thought

A zero-build, Excel-driven interactive scrollytelling website designed for GitHub Pages. Readers can toggle **between** four analytical periodizations (**Chronology**, **Epistemology**, **Sociology**, **Geography**) or pivot **across** lenses directly from any narrative beat without losing their place.

## Folder Structure

```text
shia-thought/
├── index.html             # Semantic layout, 4-lens switcher, modals
├── css/
│   └── styles.css         # Editorial styling, sticky stage, mobile docking
├── js/
│   ├── app.js             # SheetJS Excel loader, scroll observer, cross-lens pivoting, URL deep-linking
│   └── visuals.js         # D3/SVG visualizations (Sankey + Spectrum, Streamgraph, Cartographic Map, Parallel Timeline)
└── data/
    ├── shia.xlsx          # Live Excel workbook source (edit this to update the website!)
    └── fallback-data.js   # Auto-generated fallback so double-clicking index.html locally works offline
```

## Deploying to GitHub Pages

### Option A: Subfolder inside your main website repository (`syedraza404/w`)
1. Copy the entire `shia-thought/` folder into the root of your `w` repository.
2. Push to `main`. The site will publish automatically at `https://syedraza.com/shia-thought/`.
3. Link it directly from `teaching.html`—you can even link specific analytical framings using URL hashes:
   - `shia-thought/#lens=chronology`
   - `shia-thought/#lens=epistemology&beat=astarabadi_akhbari_revolt_1626`
   - `shia-thought/#lens=sociology&beat=bihbihani_usuli_triumph_1772`
   - `shia-thought/#lens=geography&beat=sistani_global_khums_2003`

### Option B: Standalone GitHub Pages repository
1. Upload the contents of `shia-thought/` to the root of a new repository.
2. Enable **Settings → Pages → Deploy from a branch (`main` / `root`)**.

## Updating Content Without Touching Code

1. Open `data/shia.xlsx` in Excel.
2. Edit prose, quotes, weights (`naql_weight + aql_weight + kashf_weight = 100`), Sankey flows, map hubs, or glossary terms.
3. Preview locally by opening `index.html` and clicking **Load .xlsx** in the top-right header, then push the updated `data/shia.xlsx` to GitHub.
