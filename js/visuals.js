/* ============================================================================
   js/visuals.js — Synchronized D3 / SVG Visualizations for All 4 Lenses
   ============================================================================ */

window.ShiaVisuals = (function () {
  const COLORS = {
    teal: "#1A5E63",
    tealSoft: "#D5E8E9",
    indigo: "#3F5182",
    indigoSoft: "#DCE1F0",
    ochre: "#BD8335",
    ochreSoft: "#F3E4CB",
    slate: "#6E7980",
    muted: "#9AA3A9",
    land: "#EDE8DC",
    landStroke: "#D4CCBC",
    sea: "#F8F6F0",
    ink: "#1F262A"
  };

  let worldTopoCache = null;
  let worldFetchStarted = false;
  let manualMapScope = null; // null = auto, 'regional' | 'global'

  // Tooltip helpers
  const tooltipEl = () => document.getElementById("vizTooltip");

  function showTooltip(event, html) {
    const tt = tooltipEl();
    if (!tt) return;
    tt.innerHTML = html;
    tt.classList.add("visible");
    tt.setAttribute("aria-hidden", "false");
    moveTooltip(event);
  }

  function moveTooltip(event) {
    const tt = tooltipEl();
    if (!tt || !tt.classList.contains("visible")) return;
    const pad = 14;
    let x = event.clientX + pad;
    let y = event.clientY + pad;
    const rect = tt.getBoundingClientRect();
    if (x + rect.width > window.innerWidth - 12) {
      x = event.clientX - rect.width - pad;
    }
    if (y + rect.height > window.innerHeight - 12) {
      y = event.clientY - rect.height - pad;
    }
    tt.style.left = x + "px";
    tt.style.top = y + "px";
  }

  function hideTooltip() {
    const tt = tooltipEl();
    if (!tt) return;
    tt.classList.remove("visible");
    tt.setAttribute("aria-hidden", "true");
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function ensureWorldMap(onLoaded) {
    if (worldTopoCache) {
      onLoaded(worldTopoCache);
      return;
    }
    if (worldFetchStarted) return;
    worldFetchStarted = true;
    fetch("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((topo) => {
        if (topo && window.topojson) {
          worldTopoCache = window.topojson.feature(topo, topo.objects.countries);
          onLoaded(worldTopoCache);
        }
      })
      .catch(() => {
        // Offline / blocked CDN fallback handled gracefully inside renderMap
      });
  }

  // ==========================================================================
  // PUBLIC RENDER DISPATCHER
  // ==========================================================================
  function render({ stageMode, beat, data, onSelectBeat }) {
    const primary = document.getElementById("stagePrimary");
    const secondary = document.getElementById("stageSecondary");
    if (!primary || !secondary || !beat || !data) return;

    hideTooltip();

    if (stageMode === "sociology") {
      renderSociology(primary, secondary, beat, data);
    } else if (stageMode === "epistemic") {
      renderEpistemic(primary, secondary, beat, data, onSelectBeat);
    } else if (stageMode === "map") {
      renderMap(primary, secondary, beat, data, onSelectBeat);
    } else {
      renderTimeline(primary, secondary, beat, data, onSelectBeat);
    }
  }

  // ==========================================================================
  // 1. SOCIOLOGY STAGE: SANKEY MATERIAL FLOWS + STATE-CLERGY SPECTRUM
  // ==========================================================================
  function renderSociology(primary, secondary, beat, data) {
    const chapter = data.Lenses_Chapters.find(
      (c) => c.chapter_id === beat.sociology_chapter_id
    );
    const flows = data.Sociology_Flows.filter(
      (f) => f.sociology_chapter_id === beat.sociology_chapter_id
    );
    const eraLabel = chapter ? chapter.date_span : beat.display_date;
    const chTitle = chapter ? chapter.chapter_title : "Material Foundations";

    primary.innerHTML = `
      <div class="viz-header">
        <span class="viz-title">Material Foundations: ${esc(chTitle)}</span>
        <span class="viz-subtitle">${esc(eraLabel)} · Hover flows for details</span>
      </div>
      <div class="viz-svg-wrap" id="sankeyWrap"></div>
    `;

    drawSankey(document.getElementById("sankeyWrap"), flows);

    // Secondary: State–Clergy Autonomy Spectrum (-100 to +100)
    const score = Number(beat.state_clergy_score) || 0;
    secondary.innerHTML = `
      <div class="viz-header">
        <span class="viz-title">State–Clergy Autonomy Spectrum</span>
        <span class="viz-subtitle">Score: ${score > 0 ? "+" + score : score}</span>
      </div>
      <div class="viz-svg-wrap" id="spectrumWrap"></div>
      <div class="ep-summary-line"><strong>Funding Base:</strong> ${esc(beat.funding_sources || "Community networks")}</div>
    `;

    drawSpectrum(document.getElementById("spectrumWrap"), beat);
  }

  function drawSankey(container, flows) {
    if (!container || !window.d3) return;
    const W = 680;
    const H = 290;
    const svg = d3
      .select(container)
      .append("svg")
      .attr("viewBox", `0 0 ${W} ${H}`)
      .attr("preserveAspectRatio", "xMidYMid meet");

    if (!flows || !flows.length) {
      svg
        .append("text")
        .attr("x", W / 2)
        .attr("y", H / 2)
        .attr("text-anchor", "middle")
        .attr("fill", COLORS.slate)
        .attr("font-size", 13)
        .text("No institutional flow rows defined for this chapter.");
      return;
    }

    // Partition nodes into 3 columns: sources (never targets), centers (both), targets (never sources)
    const sourceSet = new Set(flows.map((f) => f.source_node));
    const targetSet = new Set(flows.map((f) => f.target_node));
    const leftNodes = [...sourceSet].filter((n) => !targetSet.has(n));
    const midNodes = [...sourceSet].filter((n) => targetSet.has(n));
    const rightNodes = [...targetSet].filter((n) => !sourceSet.has(n));

    const hasMid = midNodes.length > 0;
    const colX = hasMid ? { left: 165, mid: 345, right: 525 } : { left: 210, right: 470 };

    const nodePositions = {};

    function placeColumn(names, x, align) {
      const padY = 26;
      const avail = H - padY * 2;
      const step = names.length > 1 ? avail / (names.length - 1) : 0;
      names.forEach((name, idx) => {
        const y = names.length === 1 ? H / 2 : padY + idx * step;
        nodePositions[name] = { x, y, align, name };
      });
    }

    placeColumn(leftNodes, colX.left, "left");
    if (hasMid) placeColumn(midNodes, colX.mid, "mid");
    placeColumn(rightNodes, colX.right, "right");

    const palette = [COLORS.ochre, COLORS.indigo, COLORS.teal, "#567B7E", "#8A6D46"];

    // Draw curved flow links
    flows.forEach((f, idx) => {
      const s = nodePositions[f.source_node];
      const t = nodePositions[f.target_node];
      if (!s || !t) return;

      const isSevered = f.flow_status === "severed" || f.flow_status === "disrupted";
      const sx = s.align === "mid" ? s.x + 62 : s.x + 6;
      const tx = t.align === "mid" ? t.x - 62 : t.x - 6;
      const mx = (sx + tx) / 2;
      const strokeW = isSevered ? 3 : Math.max(4, Math.min(20, (Number(f.weight) || 20) * 0.34));
      const color = isSevered ? COLORS.muted : palette[idx % palette.length];

      const pathD = `M ${sx} ${s.y} C ${mx} ${s.y}, ${mx} ${t.y}, ${tx} ${t.y}`;

      svg
        .append("path")
        .attr("d", pathD)
        .attr("fill", "none")
        .attr("stroke", color)
        .attr("stroke-width", strokeW)
        .attr("stroke-opacity", isSevered ? 0.65 : 0.72)
        .attr("stroke-dasharray", isSevered ? "6,5" : null)
        .attr("stroke-linecap", "round")
        .style("cursor", "pointer")
        .on("mouseenter", function (event) {
          d3.select(this).attr("stroke-opacity", 0.96);
          showTooltip(
            event,
            `<strong>${esc(f.source_node)} → ${esc(f.target_node)}</strong>${esc(
              f.notes || ""
            )}${isSevered ? "<br><em>Status: " + esc(f.flow_status) + "</em>" : ""}`
          );
        })
        .on("mousemove", moveTooltip)
        .on("mouseleave", function () {
          d3.select(this).attr("stroke-opacity", isSevered ? 0.65 : 0.72);
          hideTooltip();
        });

      if (isSevered) {
        const cx = (sx + tx) / 2;
        const cy = (s.y + t.y) / 2;
        svg
          .append("text")
          .attr("x", cx)
          .attr("y", cy - 7)
          .attr("text-anchor", "middle")
          .attr("fill", COLORS.slate)
          .attr("font-size", 9.5)
          .attr("font-weight", 700)
          .text("✕ Severed / Disrupted");
      }
    });

    // Draw nodes
    Object.values(nodePositions).forEach((n, idx) => {
      if (n.align === "mid") {
        const boxW = 126;
        const boxH = 56;
        svg
          .append("rect")
          .attr("x", n.x - boxW / 2)
          .attr("y", n.y - boxH / 2)
          .attr("width", boxW)
          .attr("height", boxH)
          .attr("rx", 9)
          .attr("fill", "#FAF7F0")
          .attr("stroke", COLORS.teal)
          .attr("stroke-width", 2.2);

        wrapSvgText(svg, n.name, n.x, n.y, 18, "middle", 11, 700, COLORS.ink);
      } else {
        const barX = n.align === "left" ? n.x - 4 : n.x - 4;
        const color = n.align === "left" ? palette[idx % palette.length] : COLORS.teal;
        svg
          .append("rect")
          .attr("x", barX)
          .attr("y", n.y - 13)
          .attr("width", 8)
          .attr("height", 26)
          .attr("rx", 3)
          .attr("fill", color);

        const textX = n.align === "left" ? n.x - 11 : n.x + 11;
        const anchor = n.align === "left" ? "end" : "start";
        wrapSvgText(svg, n.name, textX, n.y, 21, anchor, 10.5, 600, COLORS.ink);
      }
    });
  }

  function wrapSvgText(svg, text, x, cy, maxChars, anchor, fontSize, weight, fill) {
    const words = String(text).split(/\s+/);
    const lines = [];
    let current = "";
    words.forEach((w) => {
      if ((current + " " + w).trim().length <= maxChars) {
        current = (current + " " + w).trim();
      } else {
        if (current) lines.push(current);
        current = w;
      }
    });
    if (current) lines.push(current);
    const limited = lines.slice(0, 3);
    const lineH = fontSize + 2.5;
    const startY = cy - ((limited.length - 1) * lineH) / 2 + 3.5;

    const el = svg
      .append("text")
      .attr("x", x)
      .attr("text-anchor", anchor)
      .attr("font-size", fontSize)
      .attr("font-weight", weight)
      .attr("fill", fill);

    limited.forEach((ln, i) => {
      el.append("tspan")
        .attr("x", x)
        .attr("y", startY + i * lineH)
        .text(ln);
    });
  }

  function drawSpectrum(container, beat) {
    if (!container || !window.d3) return;
    const W = 680;
    const H = 84;
    const padL = 42;
    const padR = 42;
    const yAxis = 44;

    const svg = d3
      .select(container)
      .append("svg")
      .attr("viewBox", `0 0 ${W} ${H}`)
      .attr("preserveAspectRatio", "xMidYMid meet");

    const x = d3.scaleLinear().domain([-100, 100]).range([padL, W - padR]);

    // Pole labels
    const poles = [
      { score: -100, label: "State-Subordinate", anchor: "start", color: COLORS.slate },
      { score: 0, label: "Autonomous / Quietist", anchor: "middle", color: COLORS.teal },
      { score: 100, label: "Hierocratic State", anchor: "end", color: COLORS.indigo }
    ];
    poles.forEach((p) => {
      svg
        .append("text")
        .attr("x", x(p.score))
        .attr("y", 15)
        .attr("text-anchor", p.anchor)
        .attr("font-size", 10.5)
        .attr("font-weight", 700)
        .attr("fill", p.color)
        .text(p.label);
    });

    // Gradient track
    const defs = svg.append("defs");
    const grad = defs.append("linearGradient").attr("id", "specGrad").attr("x1", "0%").attr("x2", "100%");
    grad.append("stop").attr("offset", "0%").attr("stop-color", "#A5ADB3");
    grad.append("stop").attr("offset", "50%").attr("stop-color", COLORS.teal);
    grad.append("stop").attr("offset", "100%").attr("stop-color", COLORS.indigo);

    svg
      .append("rect")
      .attr("x", padL)
      .attr("y", yAxis - 3)
      .attr("width", W - padL - padR)
      .attr("height", 6)
      .attr("rx", 3)
      .attr("fill", "url(#specGrad)")
      .attr("opacity", 0.85);

    // Reference benchmarks
    const refs = [
      { score: -70, label: "Safavids" },
      { score: 10, label: "Neo-Usuli / Najaf" },
      { score: 100, label: "1979" }
    ];
    refs.forEach((r) => {
      svg
        .append("circle")
        .attr("cx", x(r.score))
        .attr("cy", yAxis)
        .attr("r", 4.5)
        .attr("fill", "#FFFFFF")
        .attr("stroke", COLORS.slate)
        .attr("stroke-width", 1.8);

      svg
        .append("text")
        .attr("x", x(r.score))
        .attr("y", yAxis + 21)
        .attr("text-anchor", r.score === 100 ? "end" : "middle")
        .attr("font-size", 9.5)
        .attr("fill", COLORS.slate)
        .text(r.label);
    });

    // Active beat marker
    const cur = Math.max(-100, Math.min(100, Number(beat.state_clergy_score) || 0));
    svg
      .append("circle")
      .attr("cx", x(cur))
      .attr("cy", yAxis)
      .attr("r", 12)
      .attr("fill", COLORS.teal)
      .attr("opacity", 0.22);

    svg
      .append("circle")
      .attr("cx", x(cur))
      .attr("cy", yAxis)
      .attr("r", 6.5)
      .attr("fill", COLORS.teal)
      .attr("stroke", "#FFFFFF")
      .attr("stroke-width", 2.2);

    svg
      .append("text")
      .attr("x", Math.min(W - padR - 45, Math.max(padL + 45, x(cur))))
      .attr("y", yAxis - 13)
      .attr("text-anchor", "middle")
      .attr("font-size", 10)
      .attr("font-weight", 700)
      .attr("fill", COLORS.teal)
      .text(beat.display_date);
  }

  // ==========================================================================
  // 2. EPISTEMOLOGY STAGE: NAQL / AQL / KASHF STREAMGRAPH + BREAKDOWN BARS
  // ==========================================================================
  function renderEpistemic(primary, secondary, beat, data, onSelectBeat) {
    primary.innerHTML = `
      <div class="viz-header">
        <span class="viz-title">Sources of Shi‘i Authority Across Centuries</span>
        <span class="viz-subtitle">
          <span style="color:${COLORS.indigo};font-weight:700">■ Naql</span> &nbsp;
          <span style="color:${COLORS.teal};font-weight:700">■ ‘Aql</span> &nbsp;
          <span style="color:${COLORS.ochre};font-weight:700">■ Kashf</span>
        </span>
      </div>
      <div class="viz-svg-wrap" id="streamWrap"></div>
    `;

    drawStreamgraph(document.getElementById("streamWrap"), data.Story_Beats, beat, onSelectBeat);

    const n = Number(beat.naql_weight) || 0;
    const a = Number(beat.aql_weight) || 0;
    const k = Number(beat.kashf_weight) || 0;

    secondary.innerHTML = `
      <div class="viz-header">
        <span class="viz-title">Active Beat Epistemic Balance — ${esc(beat.display_date)}</span>
        <span class="viz-subtitle">Click any point above to jump</span>
      </div>
      <div class="epistemic-bars">
        <div class="ep-bar-card">
          <div class="ep-bar-head"><span>Naql (Tradition)</span><span style="color:${COLORS.indigo}">${n}%</span></div>
          <div class="ep-bar-track"><div class="ep-bar-fill" style="width:${n}%;background:${COLORS.indigo}"></div></div>
        </div>
        <div class="ep-bar-card">
          <div class="ep-bar-head"><span>‘Aql (Reason)</span><span style="color:${COLORS.teal}">${a}%</span></div>
          <div class="ep-bar-track"><div class="ep-bar-fill" style="width:${a}%;background:${COLORS.teal}"></div></div>
        </div>
        <div class="ep-bar-card">
          <div class="ep-bar-head"><span>Kashf (Intuition)</span><span style="color:${COLORS.ochre}">${k}%</span></div>
          <div class="ep-bar-track"><div class="ep-bar-fill" style="width:${k}%;background:${COLORS.ochre}"></div></div>
        </div>
      </div>
      <div class="ep-summary-line"><strong>Epistemology Lens:</strong> ${esc(beat.epistemology_callout)}</div>
    `;
  }

  function drawStreamgraph(container, allBeats, activeBeat, onSelectBeat) {
    if (!container || !window.d3) return;
    const W = 680;
    const H = 285;
    const m = { top: 20, right: 20, bottom: 36, left: 36 };

    // Order chronologically by chronology_chapter_id + chronology_order so curve flows smoothly in time
    const ordered = [...allBeats].sort((a, b) => {
      if (a.chronology_chapter_id !== b.chronology_chapter_id) {
        return a.chronology_chapter_id.localeCompare(b.chronology_chapter_id);
      }
      return Number(a.chronology_order) - Number(b.chronology_order);
    });

    const svg = d3
      .select(container)
      .append("svg")
      .attr("viewBox", `0 0 ${W} ${H}`)
      .attr("preserveAspectRatio", "xMidYMid meet");

    const x = d3
      .scaleLinear()
      .domain([0, Math.max(1, ordered.length - 1)])
      .range([m.left, W - m.right]);

    const y = d3.scaleLinear().domain([0, 100]).range([H - m.bottom, m.top]);

    const keys = ["kashf_weight", "aql_weight", "naql_weight"];
    const colorMap = {
      naql_weight: COLORS.indigo,
      aql_weight: COLORS.teal,
      kashf_weight: COLORS.ochre
    };
    const labelMap = {
      naql_weight: "Naql (Tradition)",
      aql_weight: "‘Aql (Reason)",
      kashf_weight: "Kashf (Intuition)"
    };

    const stack = d3.stack().keys(keys);
    const series = stack(ordered);

    const area = d3
      .area()
      .x((d, i) => x(i))
      .y0((d) => y(d[0]))
      .y1((d) => y(d[1]))
      .curve(d3.curveCatmullRom.alpha(0.5));

    // Stacked areas
    svg
      .selectAll(".ep-layer")
      .data(series)
      .join("path")
      .attr("class", "ep-layer")
      .attr("d", area)
      .attr("fill", (d) => colorMap[d.key])
      .attr("fill-opacity", 0.86)
      .attr("stroke", "#FFFFFF")
      .attr("stroke-width", 0.9);

    // Y ticks
    [0, 50, 100].forEach((val) => {
      svg
        .append("text")
        .attr("x", m.left - 8)
        .attr("y", y(val) + 3.5)
        .attr("text-anchor", "end")
        .attr("font-size", 9.5)
        .attr("fill", COLORS.slate)
        .text(val + "%");
    });

    // X era labels (sampled cleanly)
    const tickIndices = [0, 4, 8, 12, 16, 20, ordered.length - 1];
    tickIndices.forEach((idx) => {
      const b = ordered[idx];
      if (!b) return;
      svg
        .append("text")
        .attr("x", x(idx))
        .attr("y", H - 12)
        .attr("text-anchor", idx === 0 ? "start" : idx === ordered.length - 1 ? "end" : "middle")
        .attr("font-size", 9.5)
        .attr("fill", COLORS.slate)
        .text(b.year_start);
    });

    // Active beat vertical indicator
    const activeIdx = ordered.findIndex((b) => b.beat_id === activeBeat.beat_id);
    if (activeIdx >= 0) {
      const ax = x(activeIdx);
      svg
        .append("line")
        .attr("x1", ax)
        .attr("x2", ax)
        .attr("y1", m.top - 6)
        .attr("y2", H - m.bottom + 4)
        .attr("stroke", COLORS.ink)
        .attr("stroke-width", 2)
        .attr("stroke-dasharray", "4,3");

      svg
        .append("circle")
        .attr("cx", ax)
        .attr("cy", m.top - 6)
        .attr("r", 4.5)
        .attr("fill", COLORS.ink);
    }

    // Invisible interactive hit columns for hover + click
    const colW = (W - m.left - m.right) / ordered.length;
    svg
      .selectAll(".ep-hit")
      .data(ordered)
      .join("rect")
      .attr("x", (d, i) => x(i) - colW / 2)
      .attr("y", m.top)
      .attr("width", colW)
      .attr("height", H - m.top - m.bottom)
      .attr("fill", "transparent")
      .style("cursor", "pointer")
      .on("mouseenter", (event, d) => {
        showTooltip(
          event,
          `<strong>${esc(d.title)} (${esc(d.display_date)})</strong>` +
            `Naql: ${d.naql_weight}% · ‘Aql: ${d.aql_weight}% · Kashf: ${d.kashf_weight}%`
        );
      })
      .on("mousemove", moveTooltip)
      .on("mouseleave", hideTooltip)
      .on("click", (event, d) => {
        if (onSelectBeat) onSelectBeat(d.beat_id);
      });

    // Clean inline legend text on right edge if space permits
    series.forEach((s) => {
      const last = s[s.length - 1];
      if (!last) return;
      const midY = y((last[0] + last[1]) / 2);
      if (last[1] - last[0] >= 14) {
        svg
          .append("text")
          .attr("x", W - m.right - 8)
          .attr("y", midY + 4)
          .attr("text-anchor", "end")
          .attr("font-size", 10)
          .attr("font-weight", 700)
          .attr("fill", "#FFFFFF")
          .style("pointer-events", "none")
          .text(labelMap[s.key].split(" ")[0]);
      }
    });
  }

  // ==========================================================================
  // 3. GEOGRAPHY STAGE: INTERACTIVE HISTORICAL MAP + HUB DOSSIER
  // ==========================================================================
  function renderMap(primary, secondary, beat, data, onSelectBeat) {
    const secIds = String(beat.secondary_hub_ids || "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    const activeHubIds = [beat.primary_hub_id, ...secIds];
    const needsGlobal = activeHubIds.includes("london") || activeHubIds.includes("new_york");
    const effectiveScope = manualMapScope || (needsGlobal ? "global" : "regional");

    primary.innerHTML = `
      <div class="viz-header">
        <span class="viz-title">Historical Centers &amp; Transnational Corridors</span>
        <div class="map-scope-btns">
          <button class="mini-btn ${effectiveScope === "regional" ? "active" : ""}" id="mapScopeRegional">Middle East &amp; South Asia</button>
          <button class="mini-btn ${effectiveScope === "global" ? "active" : ""}" id="mapScopeGlobal">Global Diaspora</button>
        </div>
      </div>
      <div class="viz-svg-wrap" id="mapWrap"></div>
    `;

    document.getElementById("mapScopeRegional").addEventListener("click", () => {
      manualMapScope = "regional";
      renderMap(primary, secondary, beat, data, onSelectBeat);
    });
    document.getElementById("mapScopeGlobal").addEventListener("click", () => {
      manualMapScope = "global";
      renderMap(primary, secondary, beat, data, onSelectBeat);
    });

    const wrap = document.getElementById("mapWrap");
    drawGeoMap(wrap, data, beat, effectiveScope, onSelectBeat);

    // Load real country borders asynchronously if not yet cached
    if (!worldTopoCache) {
      ensureWorldMap(() => {
        const currentWrap = document.getElementById("mapWrap");
        if (currentWrap) {
          currentWrap.innerHTML = "";
          drawGeoMap(currentWrap, data, beat, effectiveScope, onSelectBeat);
        }
      });
    }

    // Secondary: Active Hub Dossier
    const primaryHub =
      data.Geography_Hubs.find((h) => h.hub_id === beat.primary_hub_id) || data.Geography_Hubs[0];
    secondary.innerHTML = `
      <div class="viz-header">
        <span class="viz-title">Primary Center of Gravity</span>
        <span class="viz-subtitle">${esc(primaryHub.region_group)} · ${esc(primaryHub.modern_country)}</span>
      </div>
      <div class="hub-dossier">
        <h3 class="hub-name-line">${esc(primaryHub.hub_name)}</h3>
        <span class="hub-era-badge">${esc(primaryHub.peak_era)}</span>
        <p class="hub-role-text">${esc(primaryHub.historical_role)}</p>
        <div class="hub-figures-line"><strong>Key Figures &amp; Institutions:</strong> ${esc(primaryHub.key_institutions_figures)}</div>
      </div>
    `;
  }

  function drawGeoMap(container, data, beat, scope, onSelectBeat) {
    if (!container || !window.d3) return;
    const W = 680;
    const H = 310;

    const svg = d3
      .select(container)
      .append("svg")
      .attr("viewBox", `0 0 ${W} ${H}`)
      .attr("preserveAspectRatio", "xMidYMid meet");

    svg.append("rect").attr("width", W).attr("height", H).attr("fill", COLORS.sea).attr("rx", 6);

    const projection =
      scope === "global"
        ? d3.geoNaturalEarth1().center([18, 32]).scale(225).translate([W / 2 + 15, H / 2 + 15])
        : d3.geoMercator().center([57.5, 27.2]).scale(540).translate([W / 2, H / 2]);

    const path = d3.geoPath().projection(projection);

    // Subtle graticule
    const graticule = d3.geoGraticule10();
    svg
      .append("path")
      .datum(graticule)
      .attr("d", path)
      .attr("fill", "none")
      .attr("stroke", "#E5DFD2")
      .attr("stroke-width", 0.6);

    // Real country boundaries when TopoJSON is loaded
    if (worldTopoCache) {
      svg
        .selectAll(".country-path")
        .data(worldTopoCache.features)
        .join("path")
        .attr("class", "country-path")
        .attr("d", path)
        .attr("fill", COLORS.land)
        .attr("stroke", COLORS.landStroke)
        .attr("stroke-width", 0.7);
    }

    // Arrowhead marker
    const defs = svg.append("defs");
    defs
      .append("marker")
      .attr("id", "arcArrow")
      .attr("viewBox", "0 -5 10 10")
      .attr("refX", 12)
      .attr("refY", 0)
      .attr("markerWidth", 5.5)
      .attr("markerHeight", 5.5)
      .attr("orient", "auto")
      .append("path")
      .attr("d", "M0,-4.5L9,0L0,4.5")
      .attr("fill", COLORS.teal);

    const hubMap = new Map(data.Geography_Hubs.map((h) => [h.hub_id, h]));
    const secSet = new Set(
      String(beat.secondary_hub_ids || "")
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean)
    );

    // Draw migration & financial arcs
    data.Migration_Arcs.forEach((arc) => {
      const fromH = hubMap.get(arc.from_hub_id);
      const toH = hubMap.get(arc.to_hub_id);
      if (!fromH || !toH) return;
      const p1 = projection([Number(fromH.longitude), Number(fromH.latitude)]);
      const p2 = projection([Number(toH.longitude), Number(toH.latitude)]);
      if (!p1 || !p2) return;

      const isBeatArc = arc.linked_beat_id === beat.beat_id;
      const isHistoricalPast = Number(arc.year_approx) <= Number(beat.year_end || 2026);
      if (!isBeatArc && !isHistoricalPast) return;

      const dx = p2[0] - p1[0];
      const dy = p2[1] - p1[1];
      const dist = Math.hypot(dx, dy);
      if (dist < 4) return;
      const cx = (p1[0] + p2[0]) / 2 - dy * 0.18;
      const cy = (p1[1] + p2[1]) / 2 + dx * 0.18;

      const arcColor =
        arc.arc_type === "khums_corridor" || arc.arc_type === "financial_flow"
          ? COLORS.ochre
          : COLORS.teal;

      svg
        .append("path")
        .attr("d", `M ${p1[0]} ${p1[1]} Q ${cx} ${cy} ${p2[0]} ${p2[1]}`)
        .attr("fill", "none")
        .attr("stroke", arcColor)
        .attr("stroke-width", isBeatArc ? 2.4 : 1.15)
        .attr("stroke-opacity", isBeatArc ? 0.92 : 0.32)
        .attr("stroke-dasharray", isBeatArc ? null : "4,3")
        .attr("marker-end", isBeatArc ? "url(#arcArrow)" : null)
        .style("cursor", "pointer")
        .on("mouseenter", (event) => {
          showTooltip(
            event,
            `<strong>${esc(fromH.hub_name)} → ${esc(toH.hub_name)} (${esc(arc.era_label)})</strong>${esc(
              arc.description
            )}`
          );
        })
        .on("mousemove", moveTooltip)
        .on("mouseleave", hideTooltip);
    });

    // Draw Hubs
    data.Geography_Hubs.forEach((h) => {
      const coords = projection([Number(h.longitude), Number(h.latitude)]);
      if (!coords) return;
      const [px, py] = coords;
      if (px < -10 || px > W + 10 || py < -10 || py > H + 10) return;

      const isPrimary = h.hub_id === beat.primary_hub_id;
      const isSecondary = secSet.has(h.hub_id);

      const g = svg.append("g").style("cursor", "pointer");

      if (isPrimary) {
        g.append("circle")
          .attr("cx", px)
          .attr("cy", py)
          .attr("r", 13)
          .attr("fill", COLORS.teal)
          .attr("opacity", 0.22);
      }

      g.append("circle")
        .attr("cx", px)
        .attr("cy", py)
        .attr("r", isPrimary ? 6 : isSecondary ? 4.8 : 3.2)
        .attr("fill", isPrimary ? COLORS.teal : isSecondary ? COLORS.ochre : "#FFFFFF")
        .attr("stroke", isPrimary ? "#FFFFFF" : isSecondary ? "#FFFFFF" : COLORS.slate)
        .attr("stroke-width", isPrimary ? 2 : 1.4);

      // Avoid cramped labels for closely packed Iraqi hubs unless primary/secondary
      const showLabel =
        isPrimary ||
        isSecondary ||
        scope === "global" ||
        !["kufa", "hilla", "rayy"].includes(h.hub_id);

      if (showLabel) {
        const dy = h.hub_id === "karbala" ? -10 : h.hub_id === "najaf" ? 14 : h.hub_id === "hyderabad" ? -9 : -8;
        const dx = h.hub_id === "baghdad" ? -6 : 6;
        const anchor = h.hub_id === "baghdad" ? "end" : "start";

        g.append("text")
          .attr("x", px + dx)
          .attr("y", py + dy)
          .attr("text-anchor", anchor)
          .attr("font-size", isPrimary ? 11 : 9.2)
          .attr("font-weight", isPrimary ? 700 : 600)
          .attr("fill", isPrimary ? COLORS.teal : COLORS.ink)
          .attr("paint-order", "stroke")
          .attr("stroke", COLORS.sea)
          .attr("stroke-width", 3)
          .text(h.hub_name.split(" (")[0]);
      }

      g.on("mouseenter", (event) => {
        showTooltip(
          event,
          `<strong>${esc(h.hub_name)} (${esc(h.peak_era)})</strong>${esc(h.historical_role)}`
        );
      })
        .on("mousemove", moveTooltip)
        .on("mouseleave", hideTooltip)
        .on("click", () => {
          const matchBeat = data.Story_Beats.find((b) => b.primary_hub_id === h.hub_id);
          if (matchBeat && onSelectBeat) onSelectBeat(matchBeat.beat_id);
        });
    });
  }

  // ==========================================================================
  // 4. CHRONOLOGY STAGE: MULTI-TRACK PARALLEL TIMELINE + MUJADDIDS STRIP
  // ==========================================================================
  function renderTimeline(primary, secondary, beat, data, onSelectBeat) {
    primary.innerHTML = `
      <div class="viz-header">
        <span class="viz-title">Parallel Regional Timelines (632–Present)</span>
        <span class="viz-subtitle">Click any beat node to navigate</span>
      </div>
      <div class="viz-svg-wrap" id="timelineWrap"></div>
    `;

    drawTimeline(document.getElementById("timelineWrap"), data, beat, onSelectBeat);

    // Secondary: Mujaddids Strip highlighting nearest renewer(s)
    const beatMid = (Number(beat.year_start) + Number(beat.year_end || beat.year_start)) / 2;
    const stripHtml = data.Mujaddids_Timeline.map((m) => {
      const yearMatch = String(m.death_or_flourish_date).match(/\d{3,4}/);
      const mYear = yearMatch ? Number(yearMatch[0]) : 0;
      const isNear = Math.abs(mYear - beatMid) <= 95;
      return `
        <div class="mujaddid-card ${isNear ? "is-near" : ""}" data-muj-near="${isNear ? "1" : "0"}">
          <div class="mujaddid-rank">#${esc(m.rank_order)} · ${esc(m.century_turn)}</div>
          <div class="mujaddid-name">${esc(m.name)}</div>
          <div class="mujaddid-date">${esc(m.death_or_flourish_date)} · ${esc(m.epistemic_orientation)}</div>
        </div>
      `;
    }).join("");

    secondary.innerHTML = `
      <div class="viz-header">
        <span class="viz-title">Shi‘i Mujaddids (Century-Turn Renewers)</span>
        <span class="viz-subtitle">Highlighted near ${esc(beat.display_date)}</span>
      </div>
      <div class="mujaddid-strip" id="mujaddidStrip">${stripHtml}</div>
    `;

    // Smoothly scroll highlighted mujaddid into horizontal view
    const nearEl = secondary.querySelector('.mujaddid-card[data-muj-near="1"]');
    if (nearEl) {
      nearEl.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  }

  function drawTimeline(container, data, activeBeat, onSelectBeat) {
    if (!container || !window.d3) return;
    const W = 680;
    const H = 285;
    const m = { top: 24, right: 24, bottom: 34, left: 108 };

    const svg = d3
      .select(container)
      .append("svg")
      .attr("viewBox", `0 0 ${W} ${H}`)
      .attr("preserveAspectRatio", "xMidYMid meet");

    // Piecewise scale so formative, classical, Safavid, Qajar, and modern centuries each have clean visual room
    const x = d3
      .scaleLinear()
      .domain([630, 950, 1350, 1500, 1722, 1900, 2026])
      .range([
        m.left,
        m.left + (W - m.left - m.right) * 0.22,
        m.left + (W - m.left - m.right) * 0.4,
        m.left + (W - m.left - m.right) * 0.5,
        m.left + (W - m.left - m.right) * 0.68,
        m.left + (W - m.left - m.right) * 0.85,
        W - m.right
      ]);

    const tracks = [
      { id: "heartland", label: "Hijaz, Iraq & Iran", y: 78, color: COLORS.teal },
      { id: "transregional", label: "Levant & South Asia", y: 152, color: COLORS.ochre },
      { id: "global", label: "Global & Modern", y: 222, color: COLORS.indigo }
    ];

    function getTrack(b) {
      if (["new_york", "london", "kuwait"].includes(b.primary_hub_id) || b.chronology_chapter_id === "chr_08") {
        return tracks[2];
      }
      if (["awadh", "hyderabad", "jabal_amil"].includes(b.primary_hub_id)) {
        return tracks[1];
      }
      return tracks[0];
    }

    // Vertical grid years
    [632, 874, 1058, 1325, 1501, 1722, 1891, 1979, 2026].forEach((yr) => {
      const gx = x(yr);
      svg
        .append("line")
        .attr("x1", gx)
        .attr("x2", gx)
        .attr("y1", m.top)
        .attr("y2", H - m.bottom)
        .attr("stroke", "#E5DFD2")
        .attr("stroke-dasharray", "3,3");

      svg
        .append("text")
        .attr("x", gx)
        .attr("y", H - 12)
        .attr("text-anchor", "middle")
        .attr("font-size", 9.5)
        .attr("fill", COLORS.slate)
        .text(yr === 2026 ? "Now" : yr);
    });

    // Track horizontal lanes & labels
    tracks.forEach((tr) => {
      svg
        .append("line")
        .attr("x1", m.left)
        .attr("x2", W - m.right)
        .attr("y1", tr.y)
        .attr("y2", tr.y)
        .attr("stroke", tr.color)
        .attr("stroke-opacity", 0.25)
        .attr("stroke-width", 4)
        .attr("stroke-linecap", "round");

      svg
        .append("text")
        .attr("x", m.left - 10)
        .attr("y", tr.y + 4)
        .attr("text-anchor", "end")
        .attr("font-size", 10)
        .attr("font-weight", 700)
        .attr("fill", tr.color)
        .text(tr.label);
    });

    // Active beat vertical guideline
    const activeMid = Math.min(2026, Math.max(630, Number(activeBeat.year_start) || 632));
    svg
      .append("line")
      .attr("x1", x(activeMid))
      .attr("x2", x(activeMid))
      .attr("y1", m.top - 4)
      .attr("y2", H - m.bottom + 4)
      .attr("stroke", COLORS.teal)
      .attr("stroke-width", 1.8)
      .attr("stroke-dasharray", "4,3");

    // Plot beat spans & nodes
    data.Story_Beats.forEach((b, idx) => {
      const tr = getTrack(b);
      const x1 = x(Math.max(630, Number(b.year_start) || 632));
      const x2 = x(Math.min(2026, Number(b.year_end) || Number(b.year_start) || 632));
      const isAct = b.beat_id === activeBeat.beat_id;
      // Gentle vertical stagger on dense heartland track
      const jitter = tr.id === "heartland" ? ((idx % 3) - 1) * 14 : 0;
      const cy = tr.y + jitter;

      if (x2 - x1 > 6) {
        svg
          .append("line")
          .attr("x1", x1)
          .attr("x2", x2)
          .attr("y1", cy)
          .attr("y2", cy)
          .attr("stroke", tr.color)
          .attr("stroke-width", isAct ? 4.5 : 2)
          .attr("stroke-opacity", isAct ? 0.95 : 0.35)
          .attr("stroke-linecap", "round");
      }

      if (isAct) {
        svg
          .append("circle")
          .attr("cx", x1)
          .attr("cy", cy)
          .attr("r", 12)
          .attr("fill", tr.color)
          .attr("opacity", 0.22);
      }

      svg
        .append("circle")
        .attr("cx", x1)
        .attr("cy", cy)
        .attr("r", isAct ? 6.5 : 4.2)
        .attr("fill", isAct ? tr.color : "#FFFFFF")
        .attr("stroke", tr.color)
        .attr("stroke-width", isAct ? 2.2 : 1.7)
        .style("cursor", "pointer")
        .on("mouseenter", (event) => {
          showTooltip(
            event,
            `<strong>${esc(b.title)} (${esc(b.display_date)})</strong>${esc(b.chronology_callout)}`
          );
        })
        .on("mousemove", moveTooltip)
        .on("mouseleave", hideTooltip)
        .on("click", () => {
          if (onSelectBeat) onSelectBeat(b.beat_id);
        });
    });
  }

  return { render };
})();
