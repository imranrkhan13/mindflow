import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Film, MousePointer2, Search, Sparkles, X, ZoomIn } from 'lucide-react';
import { buildAtlasLayout, fileKind, fileMeasure, kindLabel, languageMeta, sourceMeasure } from '../lib/repoModel.js';

/**
 * The Atlas is the answer to "what do I look at right after import?".
 *
 * It is a canvas constellation of the directory structure the snapshot proves:
 * one star per area, one dot per file, sized by real line counts. It does not
 * draw import arrows unless the backend actually returned import edges, and it
 * says so in the legend. Clicking a star zooms into the area; clicking a file
 * opens the exact source in the existing source sheet.
 */
export default function RepoAtlas({ project, model, onOpenFile, onAsk, onOpenVideo }) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const state = useRef({
    width: 1100,
    height: 760,
    layout: null,
    view: { x: 0, y: 0, scale: 1 },
    target: { x: 0, y: 0, scale: 1 },
    drag: null,
    hover: null,
    mouse: { x: 0, y: 0 },
    focus: null,
    raf: 0,
    time: 0,
  });
  const [hover, setHover] = useState(null);
  const [focused, setFocused] = useState(null);
  const [tourOpen, setTourOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const handlers = useRef({ onOpenFile, onAsk, onOpenVideo });
  handlers.current = { onOpenFile, onAsk, onOpenVideo };

  const tour = useMemo(() => model.tour.slice(0, 5), [model]);
  const topLanguages = useMemo(() => model.languages.slice(0, 6), [model]);
  const measure = sourceMeasure(model.stats);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext('2d');
    const stateRef = state.current;

    function resize() {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.max(320, rect.width);
      const height = Math.max(320, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      stateRef.width = width;
      stateRef.height = height;
      const pad = Math.min(width, height) * 0.08;
      stateRef.layout = buildAtlasLayout(model, width - pad * 2, height - pad * 2);
      stateRef.layout.clusters.forEach((cluster) => {
        cluster.x += pad;
        cluster.y += pad;
        cluster.filePoints.forEach((point) => {
          point.x += pad;
          point.y += pad;
        });
      });
      stateRef.layout.center.x += pad;
      stateRef.layout.center.y += pad;
      stateRef.target = { x: 0, y: 0, scale: 1 };
      stateRef.view = { x: 0, y: 0, scale: 1 };
      setReady(true);
    }

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);

    function worldToScreen(x, y) {
      const view = stateRef.view;
      return {
        x: (x - stateRef.width / 2) * view.scale + stateRef.width / 2 + view.x,
        y: (y - stateRef.height / 2) * view.scale + stateRef.height / 2 + view.y,
      };
    }

    function screenToWorld(x, y) {
      const view = stateRef.view;
      return {
        x: ((x - stateRef.width / 2 - view.x) / view.scale) + stateRef.width / 2,
        y: ((y - stateRef.height / 2 - view.y) / view.scale) + stateRef.height / 2,
      };
    }

    function hitTest(mx, my) {
      const layout = stateRef.layout;
      if (!layout) return null;
      let best = null;
      let bestDistance = Infinity;
      for (const cluster of layout.clusters) {
        const p = worldToScreen(cluster.x, cluster.y);
        const distance = Math.hypot(p.x - mx, p.y - my);
        const radius = (cluster.size + 18) * stateRef.view.scale;
        if (distance < radius && distance < bestDistance) {
          bestDistance = distance;
          best = { type: 'cluster', cluster };
        }
        for (const file of cluster.filePoints) {
          const fp = worldToScreen(file.x, file.y);
          const fileDistance = Math.hypot(fp.x - mx, fp.y - my);
          if (fileDistance < 9 && fileDistance < bestDistance) {
            bestDistance = fileDistance;
            best = { type: 'file', file, cluster };
          }
        }
      }
      return best;
    }

    function frame(now) {
      const time = now / 1000;
      stateRef.time = time;
      const view = stateRef.view;
      const target = stateRef.target;
      view.x += (target.x - view.x) * 0.12;
      view.y += (target.y - view.y) * 0.12;
      view.scale += (target.scale - view.scale) * 0.12;
      draw(ctx, stateRef, model, time, hoverRef.current);
      stateRef.raf = requestAnimationFrame(frame);
    }

    const hoverRef = { current: null };
    stateRef.hoverRef = hoverRef;

    function onMove(event) {
      const rect = canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      stateRef.mouse = { x: mx, y: my };
      if (stateRef.drag) {
        const dx = mx - stateRef.drag.x;
        const dy = my - stateRef.drag.y;
        stateRef.target.x += dx;
        stateRef.target.y += dy;
        stateRef.view.x += dx;
        stateRef.view.y += dy;
        stateRef.drag = { x: mx, y: my };
        return;
      }
      const hit = hitTest(mx, my);
      if (hit?.type === 'file') hoverRef.current = { type: 'file', file: hit.file, cluster: hit.cluster, x: mx, y: my };
      else if (hit?.type === 'cluster') hoverRef.current = { type: 'cluster', cluster: hit.cluster, x: mx, y: my };
      else hoverRef.current = null;
      setHover(hoverRef.current);
      canvas.style.cursor = hit ? 'pointer' : 'grab';
    }

    function onDown(event) {
      const rect = canvas.getBoundingClientRect();
      stateRef.drag = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      canvas.style.cursor = 'grabbing';
      canvas.setPointerCapture(event.pointerId);
    }

    function onUp(event) {
      if (!stateRef.drag) return;
      const rect = canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const moved = Math.hypot(mx - stateRef.drag.x, my - stateRef.drag.y);
      stateRef.drag = null;
      canvas.style.cursor = 'grab';
      const hit = hitTest(mx, my);
      if (!hit) {
        setFocused(null);
        return;
      }
      if (hit.type === 'file') {
        handlers.current.onOpenFile?.(hit.file.path);
        return;
      }
      if (hit.type === 'cluster') {
        const cluster = hit.cluster;
        setFocused(cluster);
        stateRef.target = {
          x: (stateRef.width / 2 - cluster.x),
          y: (stateRef.height / 2 - cluster.y),
          scale: Math.min(2.4, Math.max(1.25, 480 / Math.max(80, cluster.size * 5))),
        };
      }
    }

    function onWheel(event) {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const before = screenToWorld(mx, my);
      const nextScale = Math.max(0.55, Math.min(3.4, stateRef.target.scale * (event.deltaY > 0 ? 0.9 : 1.1)));
      stateRef.target.scale = nextScale;
      // Keep the point under the cursor fixed.
      stateRef.target.x = mx - stateRef.width / 2 - (before.x - stateRef.width / 2) * nextScale;
      stateRef.target.y = my - stateRef.height / 2 - (before.y - stateRef.height / 2) * nextScale;
    }

    function onLeave() {
      hoverRef.current = null;
      setHover(null);
    }

    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    stateRef.raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(stateRef.raf);
      observer.disconnect();
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [model]);

  return (
    <div className="mf-atlas" ref={wrapRef}>
      <canvas ref={canvasRef} className="mf-atlas-canvas" aria-label="Repository atlas" />
      <div className="mf-atlas-scrim" />

      <div className="mf-atlas-head">
        <div>
          <span className="mf-eyebrow">REPOSITORY ATLAS</span>
          <h2>{model.repoName}</h2>
          <p>
            {model.stats.files} files · {measure.formatted} {measure.label} · {model.stats.languages} languages
          </p>
        </div>
        <div className="mf-atlas-actions">
          <button onClick={() => onOpenVideo?.()} className="primary">
            <Film size={14} /> Make a film
          </button>
          <button
            className={tourOpen ? 'active' : ''}
            onClick={() => {
              setTourOpen((value) => !value);
              setDetailsOpen(false);
            }}
            aria-expanded={tourOpen}
          >
            <Sparkles size={14} /> Start here
            <ChevronDown size={13} className={tourOpen ? 'flip' : ''} />
          </button>
          <button
            className={detailsOpen ? 'active' : ''}
            onClick={() => {
              setDetailsOpen((value) => !value);
              setTourOpen(false);
            }}
            aria-expanded={detailsOpen}
          >
            <ZoomIn size={14} /> Details
            <ChevronDown size={13} className={detailsOpen ? 'flip' : ''} />
          </button>
        </div>
      </div>

      {tourOpen && (
        <div className="mf-atlas-tour">
          <div className="mf-atlas-card-head">
            <Sparkles size={13} />
            <span>START HERE</span>
            <em>{tour.length} stops</em>
            <button className="mf-atlas-close" onClick={() => setTourOpen(false)} aria-label="Close tour">
              <X size={13} />
            </button>
          </div>
          <ol>
            {tour.map((file, i) => {
              const meta = languageMeta(file.path);
              return (
                <li key={file.path}>
                  <button onClick={() => onOpenFile?.(file.path)} title={file.path}>
                    <span className="n">{String(i + 1).padStart(2, '0')}</span>
                    <span className="body">
                      <strong>{file.path.split('/').pop()}</strong>
                      <small>{file.path}</small>
                      <em>
                        {kindLabel(fileKind(file.path))} · {fileMeasure(file)}
                      </em>
                    </span>
                    <span className="dot" style={{ background: meta.color }} />
                  </button>
                </li>
              );
            })}
          </ol>
          <button className="mf-atlas-tour-cta" onClick={() => onOpenVideo?.()}>
            <Film size={13} /> Turn this tour into a film
          </button>
        </div>
      )}

      {detailsOpen && (
        <div className="mf-atlas-details">
          <div className="mf-atlas-card-head">
            <ZoomIn size={13} />
            <span>SNAPSHOT</span>
            <button className="mf-atlas-close" onClick={() => setDetailsOpen(false)} aria-label="Close details">
              <X size={13} />
            </button>
          </div>
          <dl>
            <div>
              <dt>Files</dt>
              <dd>{model.stats.files}</dd>
            </div>
            <div>
              <dt>Source</dt>
              <dd>{measure.formatted}</dd>
            </div>
            <div>
              <dt>Areas</dt>
              <dd>{model.stats.clusters}</dd>
            </div>
            <div>
              <dt>Imports</dt>
              <dd>{model.hasImportEdges ? model.stats.imports : '—'}</dd>
            </div>
            <div>
              <dt>Tests</dt>
              <dd>{model.stats.tests}</dd>
            </div>
            <div>
              <dt>Docs</dt>
              <dd>{model.stats.docs}</dd>
            </div>
          </dl>
          <div className="mf-atlas-details-langs">
            {topLanguages.map((language) => (
              <span key={language.name}>
                <i style={{ background: language.color }} />
                {language.name}
                <em>{language.files}</em>
              </span>
            ))}
          </div>
          <p className="mf-atlas-details-note">
            {model.hasImportEdges
              ? `${model.stats.imports} static imports from the snapshot. Dots are files, stars are areas.`
              : 'Dots are files, stars are areas. The map comes from the directory tree.'}
          </p>
        </div>
      )}

      <div className="mf-atlas-hint">
        <MousePointer2 size={12} />
        drag to pan · scroll to zoom · click a star to open an area · click a dot to read the file
      </div>

      {focused && (
        <div className="mf-atlas-focus">
          <div className="mf-atlas-card-head">
            <Search size={13} />
            <span>{focused.label}</span>
            <button onClick={() => setFocused(null)}>close</button>
          </div>
          <p>
            {focused.files.length} files · {fileMeasure({ bytes: focused.bytes, lines: focused.lines })} · mostly {focused.language}
          </p>
          <div className="mf-atlas-focus-files">
            {focused.topFiles.map((file) => (
              <button key={file.path} onClick={() => onOpenFile?.(file.path)}>
                <span style={{ background: languageMeta(file.path).color }} />
                <code>{file.path}</code>
                <em>{fileMeasure(file)}</em>
              </button>
            ))}
          </div>
        </div>
      )}

      {hover && (
        <div
          className="mf-atlas-tip"
          style={{
            left: Math.min(state.current.width - 250, (hover.x || 0) + 16),
            top: Math.min(state.current.height - 120, (hover.y || 0) + 16),
          }}
        >
          {hover.type === 'file' ? (
            <>
              <strong>{hover.file.path.split('/').pop()}</strong>
              <span>{hover.file.path}</span>
              <em>
                {fileMeasure(hover.file)} · {languageMeta(hover.file.path).name} ·{' '}
                {kindLabel(fileKind(hover.file.path))}
              </em>
            </>
          ) : (
            <>
              <strong>{hover.cluster.label}</strong>
              <span>
                {hover.cluster.files.length} files · {fileMeasure(hover.cluster)}
              </span>
              <em>{hover.cluster.topFiles.slice(0, 3).map((file) => file.path.split('/').pop()).join(' · ')}</em>
            </>
          )}
        </div>
      )}

      {!ready && <div className="mf-atlas-loading">Mapping the repository…</div>}
    </div>
  );
}

/* ── Canvas painter ────────────────────────────────────────────────────── */
function draw(ctx, state, model, time, hover) {
  const { width, height, layout, view } = state;
  if (!layout) return;
  ctx.clearRect(0, 0, width, height);

  // Paper ground with a fine dot grid.
  const gradient = ctx.createRadialGradient(width * 0.5, height * 0.42, 0, width * 0.5, height * 0.42, Math.max(width, height) * 0.8);
  gradient.addColorStop(0, '#fffdf9');
  gradient.addColorStop(0.62, '#faf6ef');
  gradient.addColorStop(1, '#f2eadd');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = 'rgba(139,80,52,0.10)';
  const dotStep = 26;
  for (let x = (time * 2) % dotStep; x < width; x += dotStep) {
    for (let y = (time * 2) % dotStep; y < height; y += dotStep) {
      ctx.fillRect(x, y, 1, 1);
    }
  }

  ctx.save();
  ctx.translate(width / 2 + view.x, height / 2 + view.y);
  ctx.scale(view.scale, view.scale);
  ctx.translate(-width / 2, -height / 2);

  const center = layout.center;

  // Faint orbital rings around the root.
  for (let ring = 1; ring <= 4; ring++) {
    ctx.strokeStyle = `rgba(139,80,52,${0.10 - ring * 0.015})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(center.x, center.y, Math.min(width, height) * 0.11 * ring, Math.min(width, height) * 0.075 * ring, -0.2, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Directory-tree arcs (not import claims).
  for (const cluster of layout.clusters) {
    const hovered = hover?.cluster?.id === cluster.id;
    const dx = cluster.x - center.x;
    const dy = cluster.y - center.y;
    const distance = Math.hypot(dx, dy);
    const midX = center.x + dx * 0.5 - dy * 0.12;
    const midY = center.y + dy * 0.5 + dx * 0.12;
    ctx.strokeStyle = hovered ? `${cluster.color}aa` : `${cluster.color}${distance > 1 ? '33' : '22'}`;
    ctx.lineWidth = hovered ? 1.8 : 0.9;
    ctx.beginPath();
    ctx.moveTo(center.x, center.y);
    ctx.quadraticCurveTo(midX, midY, cluster.x, cluster.y);
    ctx.stroke();

    // Pulses show structure is alive without claiming runtime flow.
    const phase = ((time * 0.18 + cluster.ring * 0.36) % 1);
    const px = (1 - phase) * (1 - phase) * center.x + 2 * (1 - phase) * phase * midX + phase * phase * cluster.x;
    const py = (1 - phase) * (1 - phase) * center.y + 2 * (1 - phase) * phase * midY + phase * phase * cluster.y;
    ctx.fillStyle = `${cluster.color}${hovered ? 'cc' : '77'}`;
    ctx.beginPath();
    ctx.arc(px, py, hovered ? 2.4 : 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Real static imports between areas, when the snapshot carries them. These
  // are dashed so they read as a different kind of relationship from the solid
  // directory tree, and they never claim runtime flow.
  if (model.hasImportEdges && model.clusterLinks?.length) {
    const byId = new Map(layout.clusters.map((cluster) => [cluster.id, cluster]));
    ctx.save();
    ctx.setLineDash([5, 6]);
    ctx.lineDashOffset = -time * 18;
    for (const link of model.clusterLinks.slice(0, 18)) {
      const from = byId.get(link.from);
      const to = byId.get(link.to);
      if (!from || !to) continue;
      const strength = Math.min(1, 0.22 + link.count / 12);
      ctx.strokeStyle = `rgba(139,80,52,${0.10 + strength * 0.24})`;
      ctx.lineWidth = 0.8 + Math.min(1.6, link.count * 0.16);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const midX = (from.x + to.x) / 2 - dy * 0.16;
      const midY = (from.y + to.y) / 2 + dx * 0.16;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.quadraticCurveTo(midX, midY, to.x, to.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Root node.
  const pulse = 1 + Math.sin(time * 1.8) * 0.05;
  ctx.fillStyle = 'rgba(181,103,63,0.10)';
  ctx.beginPath();
  ctx.arc(center.x, center.y, 44 * pulse, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#b5673f';
  ctx.beginPath();
  ctx.arc(center.x, center.y, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(181,103,63,0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(center.x, center.y, 17, 0, Math.PI * 2);
  ctx.stroke();

  // Clusters and files. Label boxes are tracked so area names never stack on
  // top of each other; a label that would collide moves instead.
  const labelBoxes = [];
  const overlaps = (a, b) =>
    !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
  const sorted = [...layout.clusters].sort((a, b) => a.y - b.y);
  // A phone-width canvas cannot carry 15 area names. Keep the largest areas
  // labelled; the hover card and Details panel still name every area.
  const labelCap = width < 520 ? 7 : width < 760 ? 10 : layout.clusters.length;
  const labelled = new Set(
    [...layout.clusters]
      .sort((a, b) => b.files.length - a.files.length)
      .slice(0, labelCap)
      .map((cluster) => cluster.id),
  );
  for (const cluster of sorted) {
    const hovered = hover?.cluster?.id === cluster.id;
    const breathing = 1 + Math.sin(time * 0.9 + cluster.angle * 2) * 0.03;
    const radius = cluster.size * breathing;
    const glow = ctx.createRadialGradient(cluster.x, cluster.y, 0, cluster.x, cluster.y, radius * 2.4);
    glow.addColorStop(0, `${cluster.color}${hovered ? '44' : '26'}`);
    glow.addColorStop(1, `${cluster.color}00`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cluster.x, cluster.y, radius * 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = `${cluster.color}${hovered ? '2e' : '18'}`;
    ctx.beginPath();
    ctx.arc(cluster.x, cluster.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `${cluster.color}${hovered ? 'dd' : '88'}`;
    ctx.lineWidth = hovered ? 2 : 1.1;
    ctx.stroke();

    for (const file of cluster.filePoints) {
      const isHover = hover?.file?.path === file.path;
      ctx.fillStyle = isHover ? '#3d2b1f' : `${languageMeta(file.path).color}${isHover ? 'ff' : 'bb'}`;
      ctx.beginPath();
      ctx.arc(file.x, file.y, isHover ? file.r + 1.6 : file.r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.textAlign = 'center';
    ctx.fillStyle = hovered ? '#3d2b1f' : '#6e5543';
    const labelSize = Math.max(9, Math.min(13, 10 + cluster.files.length * 0.08));
    ctx.font = `600 ${labelSize}px "JetBrains Mono", monospace`;
    if (!labelled.has(cluster.id) && !hovered) continue;
    const label = cluster.shortLabel.length > 22 ? `${cluster.shortLabel.slice(0, 21)}…` : cluster.shortLabel;
    const labelW = ctx.measureText(label).width + 8;
    const labelX = Math.max(labelW / 2 + 6, Math.min(width - labelW / 2 - 6, cluster.x));

    // Prefer below the node; if that collides (or falls off the canvas), try
    // above; then nudge down until there is room. Per-area file counts live in
    // the hover card and Details panel, so the canvas stays quiet.
    const below = cluster.y + radius + 16;
    const above = cluster.y - radius - 24;
    const fits = (y) => y > 12 && y < layout.height - 8;
    const boxAt = (y) => ({ x: labelX - labelW / 2, y: y - 10, w: labelW, h: 14 });
    let labelY = [below, above].find((y) => fits(y) && !labelBoxes.some((b) => overlaps(boxAt(y), b)))
      ?? (fits(below) ? below : above);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (!labelBoxes.some((b) => overlaps(boxAt(labelY), b))) break;
      labelY += 15;
    }
    labelBoxes.push(boxAt(labelY));

    ctx.fillStyle = hovered ? '#3d2b1f' : '#6e5543';
    ctx.font = `600 ${labelSize}px "JetBrains Mono", monospace`;
    ctx.fillText(label, labelX, labelY);
  }

  ctx.restore();
}
