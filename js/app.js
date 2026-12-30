/* ============================================================================
   js/app.js — Multi-Lens Scrollytelling Engine + Live SheetJS Excel Loader
   ============================================================================ */

(function () {
  if (document.documentElement.classList.contains("network-mode")) return;
  const LENS_META = {
    chronology: { label: "Chronology", stage: "timeline" },
    epistemology: { label: "Epistemology", stage: "epistemic" },
    sociology: { label: "Sociology", stage: "sociology" },
    geography: { label: "Geography", stage: "map" }
  };

  const REQUIRED_SHEETS = [
    "Lenses_Chapters",
    "Story_Beats",
    "Geography_Hubs",
    "Migration_Arcs",
    "Sociology_Flows",
    "Mujaddids_Timeline",
    "Debates_Glossary"
  ];

  const state = {
    data: null,
    activeLens: "sociology",
    stageMode: "sociology",
    stageOverride: false,
    activeBeatId: null,
    orderedBeats: [],
    observer: null,
    isProgrammaticScroll: false,
    scrollUnlockTimer: null
  };

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ==========================================================================
  // 1. LIVE EXCEL LOADING (SheetJS) WITH LOCAL FALLBACK
  // ==========================================================================
  function parseWorkbookBuffer(arrayBuffer) {
    const wb = XLSX.read(arrayBuffer, { type: "array" });
    const parsed = {};
    REQUIRED_SHEETS.forEach((name) => {
      const sheet = wb.Sheets[name];
      parsed[name] = sheet ? XLSX.utils.sheet_to_json(sheet, { defval: "" }) : [];
    });
    return parsed;
  }

  async function loadInitialData() {
    const badge = document.getElementById("dataStatusBadge");
    try {
      if (typeof XLSX === "undefined") throw new Error("SheetJS unavailable");
      const res = await fetch("data/shia.xlsx", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      const parsed = parseWorkbookBuffer(buf);
      if (!parsed.Story_Beats || !parsed.Story_Beats.length) {
        throw new Error("Empty Story_Beats sheet");
      }
      if (badge) badge.textContent = "Live: data/shia.xlsx";
      return parsed;
    } catch (err) {
      if (window.SHIA_FALLBACK_DATA) {
        if (badge) badge.textContent = "Local Preview · Embedded Data";
        return window.SHIA_FALLBACK_DATA;
      }
      if (badge) badge.textContent = "Dataset load error";
      console.error("Failed to load shia.xlsx:", err);
      return null;
    }
  }

  function handleLocalXlsxUpload(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = parseWorkbookBuffer(new Uint8Array(e.target.result));
        if (!parsed.Story_Beats.length || !parsed.Lenses_Chapters.length) {
          alert("This workbook is missing required sheets (Lenses_Chapters / Story_Beats).");
          return;
        }
        state.data = parsed;
        const badge = document.getElementById("dataStatusBadge");
        if (badge) badge.textContent = `Loaded: ${file.name}`;
        renderAllModals();
        renderLensView({ anchorBeatId: state.activeBeatId, smooth: false, flash: false });
      } catch (err) {
        alert("Could not parse Excel file: " + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
    event.target.value = "";
  }

  // ==========================================================================
  // 2. HASH DEEP-LINKING (#lens=sociology&beat=bihbihani_usuli_triumph_1772)
  // ==========================================================================
  function readHashParams() {
    const raw = window.location.hash.replace(/^#/, "");
    const params = new URLSearchParams(raw);
    const lens = params.get("lens");
    const beat = params.get("beat");
    return {
      lens: lens && LENS_META[lens] ? lens : null,
      beat: beat || null
    };
  }

  let psRestoring=false,psPivot=false;
  function syncHash(push=false) {
    if (!state.activeBeatId) return;
    const target = `#lens=${encodeURIComponent(state.activeLens)}&beat=${encodeURIComponent(
      state.activeBeatId
    )}`;
    if (window.location.hash !== target) {
      if(!psRestoring)history[push||psPivot?"pushState":"replaceState"](null, "", target);
    }
  }

  // ==========================================================================
  // 3. CHAPTER & BEAT ORDERING FOR ANY LENS
  // ==========================================================================
  function getLensChapters(lens) {
    return state.data.Lenses_Chapters.filter((c) => c.lens_id === lens).sort(
      (a, b) => Number(a.chapter_order) - Number(b.chapter_order)
    );
  }

  function getBeatsForChapter(lens, chapterId) {
    const chCol = `${lens}_chapter_id`;
    const ordCol = `${lens}_order`;
    return state.data.Story_Beats.filter((b) => b[chCol] === chapterId).sort(
      (a, b) => Number(a[ordCol]) - Number(b[ordCol])
    );
  }

  function getChapterMap() {
    return new Map(state.data.Lenses_Chapters.map((c) => [c.chapter_id, c]));
  }

  // ==========================================================================
  // 4. RENDER NARRATIVE STREAM, SCRUBBER & CROSS-LENS PIVOT CHIPS
  // ==========================================================================
  function renderLensView({ anchorBeatId = null, smooth = false, flash = false } = {}) {
    const lens = state.activeLens;
    const chapters = getLensChapters(lens);
    const chMap = getChapterMap();

    // Update top lens pills
    document.querySelectorAll(".lens-pill").forEach((btn) => {
      const isAct = btn.dataset.lens === lens;
      btn.classList.toggle("active", isAct);
      btn.setAttribute("aria-selected", isAct ? "true" : "false");
    });

    // Update stage sync if not manually overridden
    if (!state.stageOverride) {
      state.stageMode = LENS_META[lens].stage;
    }
    updateStageTabsUI();

    // Build chapter scrubber
    const scrubberSteps = document.getElementById("scrubberSteps");
    scrubberSteps.innerHTML = chapters
      .map(
        (ch) => `
      <button class="scrubber-step" data-chapter-id="${esc(ch.chapter_id)}" title="${esc(
          ch.chapter_title
        )} (${esc(ch.date_span)})">
        <span class="scrubber-dot"></span>
        <span>${esc(ch.short_label)}</span>
      </button>
    `
      )
      .join("");

    scrubberSteps.querySelectorAll(".scrubber-step").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chId = btn.dataset.chapterId;
        const firstBeat = state.orderedBeats.find((b) => b[`${lens}_chapter_id`] === chId);
        const targetEl = document.getElementById(`chapter-${chId}`);
        if (targetEl) {
          lockScrollBriefly();
          targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
        }
        if (firstBeat) {
          setActiveBeat(firstBeat.beat_id, { scrollCard: false });
        }
      });
    });

    // Build narrative stream
    const stream = document.getElementById("narrativeStream");
    const ordered = [];
    const htmlParts = [];

    chapters.forEach((ch) => {
      const beats = getBeatsForChapter(lens, ch.chapter_id);
      if (!beats.length) return;

      htmlParts.push(`
        <div class="chapter-opener" id="chapter-${esc(ch.chapter_id)}">
          <div class="eyebrow">${esc(LENS_META[lens].label.toUpperCase())} LENS · CHAPTER ${esc(
        ch.chapter_order
      )} · ${esc(ch.date_span)}</div>
          <h2 class="chapter-title">${esc(ch.chapter_title)}</h2>
          <p class="chapter-intro-text">${esc(ch.chapter_intro)}</p>
        </div>
      `);

      beats.forEach((b) => {
        ordered.push(b);
        htmlParts.push(renderBeatCardHtml(b, lens, chMap));
      });
    });

    state.orderedBeats = ordered;
    stream.innerHTML = htmlParts.join("");

    // Bind beat card interactions
    stream.querySelectorAll(".pivot-chip").forEach((chip) => {
      chip.addEventListener("click", (e) => {
        e.stopPropagation();
        pivotToLens(chip.dataset.targetLens, chip.dataset.beatId);
      });
    });

    stream.querySelectorAll(".concept-chip").forEach((chip) => {
      chip.addEventListener("click", (e) => {
        e.stopPropagation();
        openGlossaryModal(chip.dataset.concept);
      });
    });

    stream.querySelectorAll(".beat-card").forEach((card) => {
      card.addEventListener("click", () => {
        const bid = card.dataset.beatId;
        if (bid && bid !== state.activeBeatId) {
          setActiveBeat(bid, { scrollCard: false });
        }
      });
    });

    setupScrollObserver();

    // Determine initial or anchored beat
    const validAnchor =
      anchorBeatId && ordered.some((b) => b.beat_id === anchorBeatId)
        ? anchorBeatId
        : ordered[0]
        ? ordered[0].beat_id
        : null;

    if (validAnchor) {
      setActiveBeat(validAnchor, {
        scrollCard: Boolean(anchorBeatId),
        smooth,
        flash
      });
    }
  }

  function renderBeatCardHtml(beat, activeLens, chMap) {
    const callout = beat[`${activeLens}_callout`] || "";
    const lensLabel = LENS_META[activeLens].label;

    const quoteBlock = beat.primary_quote
      ? `
      <blockquote class="beat-quote">
        <p>“${esc(beat.primary_quote)}”</p>
        <cite>— ${esc(beat.quote_attribution || "Primary / Scholarly Source")}</cite>
      </blockquote>`
      : "";

    const concepts = String(beat.key_concepts || "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);

    const conceptPills = concepts.length
      ? `<div class="concept-chips">${concepts
          .map(
            (c) =>
              `<button type="button" class="concept-chip" data-concept="${esc(
                c
              )}" title="Search glossary for ${esc(c)}">${esc(c)}</button>`
          )
          .join("")}</div>`
      : "";

    const marginalDrawer =
      beat.marginal_note || beat.key_figures || beat.sources_cited
        ? `
      <details class="marginal-details">
        <summary>Scholarly Note, Figures &amp; Sources</summary>
        <div class="marginal-body">
          ${beat.marginal_note ? `<p>${esc(beat.marginal_note)}</p>` : ""}
          ${
            beat.key_figures
              ? `<div class="meta-row"><strong>Key Figures:</strong> ${esc(
                  beat.key_figures.replace(/;/g, " · ")
                )}</div>`
              : ""
          }
          ${
            beat.sources_cited
              ? `<div class="meta-row"><strong>Historiography / Sources:</strong> ${esc(
                  beat.sources_cited.replace(/;/g, " · ")
                )}</div>`
              : ""
          }
          ${conceptPills}
        </div>
      </details>`
        : "";

    // Build 3 cross-lens pivot chips for the other 3 lenses
    const otherLenses = Object.keys(LENS_META).filter((l) => l !== activeLens);
    const pivotHtml = otherLenses
      .map((other) => {
        const targetCh = chMap.get(beat[`${other}_chapter_id`]);
        const targetLabel = targetCh
          ? targetCh.short_label.replace(/^\d+\.\s*/, "")
          : LENS_META[other].label;
        return `
        <button type="button" class="pivot-chip" data-target-lens="${esc(other)}" data-beat-id="${esc(
          beat.beat_id
        )}">
          <strong>${esc(LENS_META[other].label)}</strong> → ${esc(targetLabel)} ↗
        </button>
      `;
      })
      .join("");

    return `
      <article class="beat-card" data-beat-id="${esc(beat.beat_id)}" id="beat-${esc(beat.beat_id)}">
        <div class="beat-top-meta">
          <span class="beat-status-tag"><span class="beat-status-dot"></span><span>Narrative Beat</span></span>
          <span class="beat-date-pill">${esc(beat.display_date)}</span>
        </div>
        <h3 class="beat-title">${esc(beat.title)}</h3><button type="button" class="ps-narrative-copy" data-copy-beat="${esc(beat.beat_id)}" style="border:1px solid currentColor;background:transparent;color:inherit;padding:5px 9px;border-radius:5px;font-size:12px;cursor:pointer">Copy link</button>
        <p class="beat-prose">${esc(beat.core_narrative)}</p>
        <div class="lens-callout">
          <span class="lens-callout-star">✦</span>
          <div><strong>${esc(lensLabel)} Lens:</strong> ${esc(callout)}</div>
        </div>
        ${quoteBlock}
        ${marginalDrawer}
        <div class="pivot-ribbon">
          <div class="pivot-label">Pivot This Beat Across Lenses</div>
          <div class="pivot-chips">${pivotHtml}</div>
        </div>
      </article>
    `;
  }

  // ==========================================================================
  // 5. ANCHOR-PRESERVING CROSS-LENS PIVOTING & ACTIVE BEAT ENGINE
  // ==========================================================================
  function pivotToLens(targetLens, beatId) {
    if (!LENS_META[targetLens]) return;
    const anchor = beatId || state.activeBeatId;
    state.activeLens = targetLens;
    state.stageOverride = false;
    state.stageMode = LENS_META[targetLens].stage;
    psPivot=true;try{renderLensView({ anchorBeatId: anchor, smooth: false, flash: true });}finally{psPivot=false;}
  }

  function lockScrollBriefly(ms = 650) {
    state.isProgrammaticScroll = true;
    clearTimeout(state.scrollUnlockTimer);
    state.scrollUnlockTimer = setTimeout(() => {
      state.isProgrammaticScroll = false;
    }, ms);
  }

  function setActiveBeat(beatId, { scrollCard = false, smooth = true, flash = false } = {}) {
    const beat = state.orderedBeats.find((b) => b.beat_id === beatId);
    if (!beat) return;
    state.activeBeatId = beatId;

    // Highlight active beat card
    let activeCardEl = null;
    document.querySelectorAll(".beat-card").forEach((card) => {
      const isAct = card.dataset.beatId === beatId;
      card.classList.toggle("is-active", isAct);
      const tag = card.querySelector(".beat-status-tag span:last-child");
      if (tag) tag.textContent = isAct ? "Active Beat" : "Narrative Beat";
      if (isAct) activeCardEl = card;
    });

    if (scrollCard && activeCardEl) {
      lockScrollBriefly(smooth ? 750 : 350);
      activeCardEl.scrollIntoView({
        behavior: smooth ? "smooth" : "auto",
        block: "center"
      });
    }

    if (flash && activeCardEl) {
      activeCardEl.classList.remove("pivot-flash");
      void activeCardEl.offsetWidth;
      activeCardEl.classList.add("pivot-flash");
    }

    // Update chapter scrubber progress
    const chapters = getLensChapters(state.activeLens);
    const activeChId = beat[`${state.activeLens}_chapter_id`];
    const chIdx = chapters.findIndex((c) => c.chapter_id === activeChId);
    const beatIdx = state.orderedBeats.findIndex((b) => b.beat_id === beatId);

    document.querySelectorAll(".scrubber-step").forEach((step, idx) => {
      step.classList.toggle("active", idx === chIdx);
      step.classList.toggle("passed", idx < chIdx);
    });

    const prog = document.getElementById("scrubberProgress");
    if (prog && chapters.length > 1 && chIdx >= 0) {
      prog.style.width = `${(chIdx / (chapters.length - 1)) * 100}%`;
    }

    const meta = document.getElementById("scrubberMeta");
    if (meta) {
      const pct = Math.round(((beatIdx + 1) / Math.max(1, state.orderedBeats.length)) * 100);
      meta.textContent = `BEAT ${beatIdx + 1} OF ${state.orderedBeats.length} · ${pct}%`;
    }

    // Render synchronized right-hand visual stage
    window.ShiaVisuals.render({
      stageMode: state.stageMode,
      beat,
      data: state.data,
      onSelectBeat: (clickedBeatId) => {
        setActiveBeat(clickedBeatId, { scrollCard: true, smooth: true, flash: true });
      }
    });

    syncHash(scrollCard);
    document.title=beat.title+" | Shia Islam: Knowledge, Authority, and Power";
  }

  function setupScrollObserver() {
    if (state.observer) {
      state.observer.disconnect();
    }
    const cards = document.querySelectorAll(".beat-card");
    if (!cards.length) return;

    state.observer = new IntersectionObserver(
      (entries) => {
        if (state.isProgrammaticScroll) return;
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible.length) {
          const bid = visible[0].target.dataset.beatId;
          if (bid && bid !== state.activeBeatId) {
            setActiveBeat(bid, { scrollCard: false });
          }
        }
      },
      {
        root: null,
        rootMargin: "-26% 0px -44% 0px",
        threshold: [0.1, 0.35, 0.65]
      }
    );

    cards.forEach((c) => state.observer.observe(c));
  }

  // ==========================================================================
  // 6. STAGE LAYER OVERRIDE, FULLSCREEN & MODALS
  // ==========================================================================
  function updateStageTabsUI() {
    document.querySelectorAll(".stage-tab").forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.stage === state.stageMode);
    });
    const syncPill = document.getElementById("syncPill");
    if (syncPill) {
      if (state.stageOverride) {
        syncPill.textContent = "Layer Override · Click to Re-Sync";
        syncPill.classList.add("is-override");
      } else {
        syncPill.textContent = "Synced with lens";
        syncPill.classList.remove("is-override");
      }
    }
  }

  function renderAllModals() {
    renderGlossaryList("");
    const mujEl = document.getElementById("mujaddidsList");
    if (mujEl && state.data) {
      mujEl.innerHTML = state.data.Mujaddids_Timeline.map(
        (m) => `
        <div class="modal-item">
          <div class="modal-item-head">
            <div class="modal-item-title">#${esc(m.rank_order)}. ${esc(m.name)} <span style="font-weight:400;color:#556068">(${esc(
          m.death_or_flourish_date
        )})</span></div>
            <span class="modal-item-cat">${esc(m.status)}</span>
          </div>
          <div style="font-size:0.78rem;color:#7A848C;margin-bottom:4px">
            <strong>${esc(m.century_turn)}</strong> · ${esc(m.epistemic_orientation)}
          </div>
          <p class="modal-item-body">${esc(m.core_contribution)}</p>
        </div>
      `
      ).join("");
    }
  }

  function renderGlossaryList(query) {
    const listEl = document.getElementById("glossaryList");
    if (!listEl || !state.data) return;
    const q = String(query || "").trim().toLowerCase();
    const filtered = state.data.Debates_Glossary.filter((g) => {
      if (!q) return true;
      return (
        String(g.term).toLowerCase().includes(q) ||
        String(g.arabic_transliteration).toLowerCase().includes(q) ||
        String(g.category).toLowerCase().includes(q) ||
        String(g.concise_definition).toLowerCase().includes(q)
      );
    });

    if (!filtered.length) {
      listEl.innerHTML = `<div class="modal-item"><p class="modal-item-body">No matching glossary entries for “${esc(
        query
      )}”.</p></div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        (g) => `
      <div class="modal-item">
        <div class="modal-item-head">
          <div class="modal-item-title">${esc(g.term)}</div>
          <span class="modal-item-cat">${esc(g.category)}</span>
        </div>
        <p class="modal-item-body">${esc(g.concise_definition)}</p><button type="button" data-copy-term="${esc(g.term)}" style="border:1px solid currentColor;background:transparent;color:inherit;border-radius:5px;padding:5px 9px">Copy link</button>
      </div>
    `
      )
      .join("");
  }

  function openGlossaryModal(prefill = "") {
    const modal = document.getElementById("glossaryModal");
    const input = document.getElementById("glossarySearchInput");
    if (!modal) return;
    // Strip parenthetical clarifications so concept chips match cleanly
    const cleanQ = String(prefill || "").replace(/\s*\([^)]*\)/g, "").trim();
    if (input) input.value = cleanQ;
    renderGlossaryList(cleanQ);
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    if (input) input.focus();
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add("open");
    el.setAttribute("aria-hidden", "false");
  }

  function closeAllModals() {
    document.querySelectorAll(".modal-backdrop.open").forEach((m) => {
      m.classList.remove("open");
      m.setAttribute("aria-hidden", "true");
    });
  }

  function stepBeat(delta) {
    if (!state.orderedBeats.length) return;
    const idx = state.orderedBeats.findIndex((b) => b.beat_id === state.activeBeatId);
    const nextIdx = Math.max(0, Math.min(state.orderedBeats.length - 1, idx + delta));
    setActiveBeat(state.orderedBeats[nextIdx].beat_id, { scrollCard: true, smooth: true });
  }

  // ==========================================================================
  // 7. BOOTSTRAP & EVENT WIRING
  // ==========================================================================
  async function init() {
    state.data = await loadInitialData();
    if (!state.data) return;

    const hash = readHashParams();
    state.activeLens = hash.lens || "sociology";
    state.stageMode = LENS_META[state.activeLens].stage;

    // Top 4-lens buttons
    document.querySelectorAll(".lens-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        pivotToLens(btn.dataset.lens, state.activeBeatId);
      });
    });

    // Stage layer override tabs
    document.querySelectorAll(".stage-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        const chosen = tab.dataset.stage;
        state.stageMode = chosen;
        state.stageOverride = chosen !== LENS_META[state.activeLens].stage;
        updateStageTabsUI();
        const activeBeat = state.orderedBeats.find((b) => b.beat_id === state.activeBeatId);
        if (activeBeat) {
          window.ShiaVisuals.render({
            stageMode: state.stageMode,
            beat: activeBeat,
            data: state.data,
            onSelectBeat: (id) => setActiveBeat(id, { scrollCard: true, smooth: true, flash: true })
          });
        }
      });
    });

    // Re-sync pill click
    document.getElementById("syncPill").addEventListener("click", () => {
      if (!state.stageOverride) return;
      state.stageOverride = false;
      state.stageMode = LENS_META[state.activeLens].stage;
      updateStageTabsUI();
      const activeBeat = state.orderedBeats.find((b) => b.beat_id === state.activeBeatId);
      if (activeBeat) {
        window.ShiaVisuals.render({
          stageMode: state.stageMode,
          beat: activeBeat,
          data: state.data,
          onSelectBeat: (id) => setActiveBeat(id, { scrollCard: true, smooth: true, flash: true })
        });
      }
    });

    // Fullscreen toggle for visual stage
    const stageCard = document.getElementById("stageCard");
    document.getElementById("fullscreenBtn").addEventListener("click", () => {
      stageCard.classList.toggle("is-fullscreen");
    });

    // Modals & local Excel upload
    document.getElementById("openGlossaryBtn").addEventListener("click", () => openGlossaryModal(""));
    document.getElementById("openMujaddidsBtn").addEventListener("click", () => openModal("mujaddidsModal"));
    document.getElementById("xlsxFileInput").addEventListener("change", handleLocalXlsxUpload);
    document.getElementById("glossarySearchInput").addEventListener("input", (e) => {
      renderGlossaryList(e.target.value);
    });

    document.querySelectorAll(".close-modal-btn").forEach((btn) => {
      btn.addEventListener("click", closeAllModals);
    });
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd) closeAllModals();
      });
    });

    document.getElementById("backToTopBtn").addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.target && ["INPUT", "TEXTAREA"].includes(e.target.tagName)) {
        if (e.key === "Escape") closeAllModals();
        return;
      }
      if (e.key === "Escape") {
        closeAllModals();
        stageCard.classList.remove("is-fullscreen");
      } else if (e.key === "1") {
        pivotToLens("chronology", state.activeBeatId);
      } else if (e.key === "2") {
        pivotToLens("epistemology", state.activeBeatId);
      } else if (e.key === "3") {
        pivotToLens("sociology", state.activeBeatId);
      } else if (e.key === "4") {
        pivotToLens("geography", state.activeBeatId);
      } else if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        stepBeat(1);
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        stepBeat(-1);
      }
    });

    const initial=new URLSearchParams(location.hash.slice(1));
    renderAllModals();
    psRestoring=initial.has("term")||initial.has("modal");try{renderLensView({ anchorBeatId: hash.beat, smooth: false, flash: false });}finally{psRestoring=false;}
    function restoreLink(){const h=readHashParams(),p=new URLSearchParams(location.hash.slice(1)); psRestoring=true;try{closeAllModals();state.activeLens=h.lens||'sociology';state.stageMode=LENS_META[state.activeLens].stage;state.stageOverride=false;renderLensView({anchorBeatId:h.beat,smooth:false,flash:false});if(p.has('term'))openGlossaryModal(p.get('term'));if(p.get('modal')==='mujaddids')openModal('mujaddidsModal')}finally{psRestoring=false}}
    window.addEventListener('popstate',restoreLink);
    window.addEventListener('hashchange',restoreLink);
    const copyUrl=(url,b)=>{const done=()=>{b.textContent='Copied!';setTimeout(()=>{if(b.isConnected)b.textContent='Copy link'},1200)};if(navigator.clipboard)navigator.clipboard.writeText(url).then(done,()=>prompt('Copy link:',url));else prompt('Copy link:',url)};
    document.addEventListener('click',e=>{const b=e.target.closest('[data-copy-beat],[data-copy-term]');if(!b)return;if(b.dataset.copyTerm){const p=new URLSearchParams({lens:state.activeLens,beat:state.activeBeatId,term:b.dataset.copyTerm});history.pushState(null,'','#'+p);copyUrl(location.href,b)}else{setActiveBeat(b.dataset.copyBeat,{scrollCard:true,smooth:false});copyUrl(location.href,b)}});
    if(initial.has('term'))openGlossaryModal(initial.get('term'));if(initial.get('modal')==='mujaddids')openModal('mujaddidsModal');
  }

  document.addEventListener("DOMContentLoaded", init);
})();
