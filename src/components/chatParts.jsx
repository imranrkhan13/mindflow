import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Code2,
  Copy,
  FileCode2,
  GitBranch,
  GraduationCap,
  Layers,
  ListChecks,
  Loader2,
  ShieldCheck,
  Sparkles,
  Volume2,
  Waypoints,
} from 'lucide-react';
import { requestNarrationLong, narrationText } from '../lib/narration.js';

/* ── Build plan ─────────────────────────────────────────────────────────── */
export function PlanSteps({ plan, sources, onSource }) {
  const [open, setOpen] = useState(true);
  const steps = plan?.steps || [];
  if (!steps.length) return null;
  const proofCount = steps.filter((step) =>
    (sources || []).some((source) => source.path === step.path),
  ).length;
  return (
    <section className="mf-plan">
      <div className="mf-plan-top">
        <div className="mf-plan-title">
          <span className="mf-plan-icon">
            <GitBranch size={14} />
          </span>
          <div>
            <span className="mf-eyebrow">IMPLEMENTATION PLAN</span>
            <h4>
              {plan.feature || 'Build plan'}
              <em>{steps.length} steps</em>
            </h4>
          </div>
        </div>
        <button className="mf-plan-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>

      <div className="mf-plan-facts">
        <span>
          <ShieldCheck size={11} /> {proofCount || steps.length} source windows
        </span>
        <span>
          <ListChecks size={11} /> {plan.foundation ?? steps.length} start {plan.foundation === 1 ? 'point' : 'points'}
        </span>
        <span>ordered by real imports</span>
      </div>

      {open && (
        <ol className="mf-plan-steps">
          {steps.map((step, i) => {
            const snippet =
              (sources || []).find(
                (source) => source.path === step.path && source.start === step.anchor?.[0],
              ) || (sources || []).find((source) => source.path === step.path);
            const declarations = step.declarations || [];
            const wiring = (step.wiring || []).slice(0, 3);
            const usedBy = (step.used_by || []).slice(0, 3);
            return (
              <li key={`${step.path}-${step.anchor?.[0] || i}`} className="mf-plan-step">
                <div className="mf-step-rail" aria-hidden="true">
                  <span className="n">{i + 1}</span>
                  {i < steps.length - 1 && <span className="line" />}
                </div>
                <div className="mf-step-card">
                  <div className="mf-step-head">
                    <strong>{step.title || step.path.split('/').pop()}</strong>
                    <button
                      className="mf-step-path"
                      onClick={() => onSource(step.path, step.anchor?.[0] || 1, step.anchor?.[1] || 1)}
                      title={`Open ${step.path}`}
                    >
                      <FileCode2 size={11} />
                      <code>{step.path}</code>
                      <em>
                        L{step.anchor?.[0]}-{step.anchor?.[1]}
                      </em>
                    </button>
                    {snippet?.id && <span className="cite">{snippet.id}</span>}
                  </div>

                  {declarations.length > 0 && (
                    <div className="mf-step-decl">
                      {declarations.slice(0, 5).map((declaration) => (
                        <code key={declaration}>{declaration}</code>
                      ))}
                    </div>
                  )}

                  <p className="mf-step-why">
                    {step.reason ||
                      (declarations.length
                        ? `Defines ${declarations.slice(0, 2).join(' and ')} in this source window.`
                        : 'Exact source window retrieved for this step.')}
                  </p>

                  {(wiring.length > 0 || usedBy.length > 0 || step.route) && (
                    <p className="mf-step-wire">
                      {wiring.length > 0 && <>wires {wiring.map((path) => <code key={path}>{path.split('/').pop()}</code>)}</>}
                      {usedBy.length > 0 && <>{wiring.length ? ' · ' : ''}used by {usedBy.map((path) => <code key={path}>{path.split('/').pop()}</code>)}</>}
                      {step.route && <>{wiring.length || usedBy.length ? ' · ' : ''}route <code>{step.route}</code></>}
                    </p>
                  )}

                  {snippet?.text && (
                    <details className="mf-step-proof">
                      <summary>
                        <Code2 size={11} />
                        Proof
                        <span>
                          {snippet.id} · lines {snippet.start}-{snippet.end}
                        </span>
                      </summary>
                      <pre>{String(snippet.text).split('\n').slice(0, 16).join('\n')}</pre>
                      <button onClick={() => onSource(snippet.path, snippet.start, snippet.end)}>
                        Open the exact source <ArrowUpRight size={11} />
                      </button>
                    </details>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/* ── Answer with clickable citations ────────────────────────────────────── */
// Split markdown into line, fenced-code and table blocks. Exported so the
// parsing can be checked without mounting the whole workspace.
export function answerBlocks(text) {
  const lines = String(text || '').split('\n');
  const blocks = [];
  let fenced = false;
  let currentBlock = null;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) {
      if (fenced) {
        blocks.push(currentBlock);
        currentBlock = null;
      } else {
        currentBlock = { start: i, lang: line.replace(/^\s*```/, '').trim(), code: [] };
      }
      fenced = !fenced;
      return;
    }
    if (fenced) currentBlock.code.push(line);
    else blocks.push({ line, index: i });
  });
  if (currentBlock) blocks.push(currentBlock);

  // Group consecutive markdown table rows so the free model's tables render as
  // tables instead of a wall of pipes.
  const isTableRow = (line) => /^\s*\|.*\|\s*$/.test(line || '');
  const grouped = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (!block.code && isTableRow(block.line)) {
      const rows = [];
      let j = i;
      while (j < blocks.length && !blocks[j].code && isTableRow(blocks[j].line)) {
        rows.push(blocks[j].line);
        j += 1;
      }
      grouped.push({ table: rows, index: block.index });
      i = j - 1;
    } else {
      grouped.push(block);
    }
  }
  return grouped;
}

export function Answer({ text, sources = [], onSource, blueprint, streaming = false }) {
  const sourceById = useMemo(
    () => new Map(sources.map((source) => [`[${source.id}]`, source])),
    [sources],
  );

  function inline(value) {
    return value
      .split(/(\[S\d+\]|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g)
      .map((part, i) => {
        const source = sourceById.get(part);
        if (source) {
          return (
            <button
              key={i}
              className="mf-citation"
              onClick={() => onSource(source.path, source.start, source.end)}
              title={`${source.path}:${source.start}-${source.end}`}
            >
              {source.id}
              <ArrowUpRight size={10} />
            </button>
          );
        }
        if (part.startsWith('**') && part.endsWith('**')) {
          return <strong key={i}>{inline(part.slice(2, -2))}</strong>;
        }
        if (part.startsWith('`') && part.endsWith('`')) {
          return <code key={i} className="mf-inline-code">{part.slice(1, -1)}</code>;
        }
        if (part.startsWith('*') && part.endsWith('*')) {
          return <em key={i}>{inline(part.slice(1, -1))}</em>;
        }
        return <span key={i}>{part}</span>;
      });
  }

  const blocks = useMemo(() => answerBlocks(text), [text]);

  return (
    <div className="mf-answer" style={{ whiteSpace: 'normal' }}>
      {blocks.map((block, i) => {
        if (block.table) {
          const cells = block.table.map((row) =>
            row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim()),
          );
          const split = cells.findIndex((row) => row.every((cell) => /^:?-{2,}:?$/.test(cell)));
          const head = split > 0 ? cells[split - 1] : null;
          const body = cells.filter((_, index) => index !== split && index !== (split > 0 ? split - 1 : -1));
          return (
            <div key={`t${block.index}`} className="mf-answer-table-wrap">
              <table className="mf-answer-table">
                {head && (
                  <thead>
                    <tr>
                      {head.map((cell, c) => (
                        <th key={c}>{inline(cell)}</th>
                      ))}
                    </tr>
                  </thead>
                )}
                <tbody>
                  {body.map((row, r) => (
                    <tr key={r}>
                      {row.map((cell, c) => (
                        <td key={c}>{inline(cell)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.code) {
          return (
            <CodeBlock
              key={`c${i}`}
              block={block}
              blueprint={blueprint}
              onSource={onSource}
              inline={inline}
            />
          );
        }
        const line = block.line;
        if (!line.trim()) return <div key={block.index} style={{ height: 8 }} />;
        const heading = line.match(/^#{1,6}\s+(.+)/);
        if (heading) {
          return (
            <h4 key={block.index} className="mf-answer-heading">
              {inline(heading[1])}
            </h4>
          );
        }
        if (/^\s*[-*]\s+/.test(line)) {
          return (
            <div key={block.index} className="mf-answer-bullet">
              <span aria-hidden="true">•</span>
              <span>{inline(line.replace(/^\s*[-*]\s+/, ''))}</span>
            </div>
          );
        }
        if (/^\s*\d+[.)]\s+/.test(line)) {
          const [, number, rest] = line.match(/^\s*(\d+)[.)]\s+(.*)$/) || [];
          return (
            <div key={block.index} className="mf-answer-number">
              <span aria-hidden="true">{number}</span>
              <span>{inline(rest || line)}</span>
            </div>
          );
        }
        if (/^\s*---+\s*$/.test(line)) return <hr key={block.index} className="mf-answer-rule" />;
        return (
          <div key={block.index} className="mf-answer-line">
            {inline(line)}
            {streaming && i === blocks.length - 1 && <span className="mf-caret" />}
          </div>
        );
      })}
    </div>
  );
}

export function CodeBlock({ block, blueprint, onSource, inline }) {
  const [copied, setCopied] = useState(false);
  const code = block.code.join('\n');
  const step =
    (blueprint?.steps || []).find(
      (item) => (item.declarations || []).some((declaration) => code.includes(declaration)) && item.language === (block.lang || item.language),
    ) ||
    (blueprint?.steps || []).find((item) => (item.declarations || []).some((declaration) => code.includes(declaration)));

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="mf-codeblock">
      <div className="mf-codeblock-head">
        <span className="lang">{block.lang || 'code'}</span>
        {step && (
          <button className="anchor" onClick={() => onSource(step.path, step.anchor[0], step.anchor[1])}>
            <FileCode2 size={11} />
            {step.path} L{step.anchor[0]}-{step.anchor[1]}
          </button>
        )}
        <button className="copy" onClick={copy}>
          {copied ? <Check size={11} /> : <Copy size={11} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre>{code}</pre>
    </div>
  );
}

/* ── Starter prompts ────────────────────────────────────────────────────── */
const STARTER_ICONS = [Waypoints, Code2, Layers, GraduationCap, ListChecks, ShieldCheck];

export function StarterPrompts({ project, selected, onPick, onAsk }) {
  const prompts = useMemo(() => {
    const files = project?.files || [];
    const tests = files.filter(
      (file) => /(^|\/)(tests?|__tests__|spec)\//i.test(file.path) || /\.(test|spec)\.[a-z]+$/i.test(file.path),
    );
    const entry = files.find((file) => /(^|\/)(main|app|index|server|cli|program)\.[a-z]+$/i.test(file.path));
    const firstTest = tests[0];
    // Use the file's own name, not a generic pronoun, so the build route has a
    // real feature to search for.
    const parts = (selected || '').split('/');
    const file = parts.pop() || '';
    const base = file.replace(/\.[^.]+$/, '');
    const parent = parts.pop() || '';
    const generic = /^(index|app|main|utils?|types?|config|constants?|mod|lib|server|client|src|apps?|packages?)$/i;
    const subject = !generic.test(base) ? base : !generic.test(parent) ? `${parent} ${base}` : '';
    const buildText = subject
      ? `How do I implement the ${subject} module?`
      : 'How do I implement the main entry point?';
    return [
      {
        tag: 'simple overview',
        text: 'Explain what this repository does in simple words, then name its entry points.',
      },
      {
        tag: 'build plan',
        text: buildText,
      },
      {
        tag: 'walkthrough',
        text: entry
          ? `Walk me through ${entry.path}, starting at its top-level definitions.`
          : 'Walk me through the main entry point, starting at its top-level definitions.',
      },
      {
        tag: 'data flow',
        text: 'Trace the main data flow across files.',
      },
      firstTest && {
        tag: 'tests',
        text: `What does ${firstTest.path} check, and which source files does it import?`,
      },
    ]
      .filter(Boolean)
      .slice(0, 4);
  }, [project, selected]);

  return (
    <div className="mf-starters">
      <div className="mf-starters-head">
        <span className="mf-eyebrow">START A THREAD</span>
        <span>one click asks the snapshot</span>
      </div>
      <div className="mf-starter-grid">
        {prompts.map((prompt, i) => {
          const Icon = STARTER_ICONS[i % STARTER_ICONS.length];
          return (
            <div key={prompt.text} className="mf-starter-card">
              <button className="label" onClick={() => onAsk(prompt.text)} title="Ask this now">
                <span className="icon">
                  <Icon size={15} />
                </span>
                <span className="body">
                  <em>{prompt.tag}</em>
                  <strong>{prompt.text}</strong>
                </span>
                <ArrowUpRight size={14} className="go" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── Live retrieval stages ──────────────────────────────────────────────── */
export function RetrievalStages({ status, sources }) {
  const reached = !status
    ? 0
    : /Checking source IDs|Writing the answer/i.test(status)
      ? 3
      : /Sending the retrieved|asking the free model|Found \d+/i.test(status)
        ? 2
        : /Searching/i.test(status)
          ? 1
          : 0;
  const labels = [
    'Snapshot opened',
    sources?.length != null
      ? `${sources.length} matching excerpt${sources.length === 1 ? '' : 's'} found`
      : 'Searching every indexed file…',
    sources?.length === 0 ? 'No excerpt matched' : 'Free model is composing the answer',
    'Source IDs checked before display',
  ];
  return (
    <ol className="mf-stages" aria-live="polite">
      {labels.map((label, i) => (
        <li key={label} className={i < reached ? 'done' : i === reached ? 'active' : ''}>
          {i < reached ? (
            <Check size={11} />
          ) : i === reached ? (
            <Loader2 size={11} className="mf-spin" />
          ) : (
            <span className="dot" />
          )}
          {label}
        </li>
      ))}
    </ol>
  );
}

/* ── Speech ─────────────────────────────────────────────────────────────── */
export function Speech({ text }) {
  const [voice, setVoice] = useState('friendly');
  const [busy, setBusy] = useState(false);
  const [audio, setAudio] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const ref = useRef('');
  const controller = useRef(null);
  useEffect(
    () => () => {
      controller.current?.abort();
      if (ref.current) URL.revokeObjectURL(ref.current);
    },
    [],
  );
  async function speak() {
    setBusy(true);
    setError('');
    setProgress('Generating audio…');
    controller.current?.abort();
    controller.current = new AbortController();
    try {
      const script = narrationText(text);
      const blob = await requestNarrationLong(script, voice, controller.current.signal, (done, total) => {
        if (total > 1) setProgress(`Reading part ${done} of ${total}…`);
        else setProgress('Generating audio…');
      });
      if (ref.current) URL.revokeObjectURL(ref.current);
      ref.current = URL.createObjectURL(blob);
      setAudio(ref.current);
    } catch (error) {
      if (error.name !== 'AbortError') setError(error.message);
    } finally {
      setBusy(false);
      setProgress('');
    }
  }
  return (
    <div className="mf-speech">
      <div>
        <select
          aria-label="Narration voice"
          value={voice}
          onChange={(event) => {
            setVoice(event.target.value);
            setAudio('');
          }}
        >
          <option value="friendly">Heart · warm</option>
          <option value="narrator">Michael · narrator</option>
          <option value="calm">Emma · calm British</option>
        </select>
        <button disabled={busy} onClick={speak}>
          <Volume2 size={13} />
          {busy ? progress || 'Making audio…' : audio ? 'Listen again' : 'Listen'}
        </button>
        {audio && (
          <audio controls autoPlay src={audio} aria-label="Answer narration">
            <track kind="captions" />
          </audio>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <small>Kokoro voice · balanced levels · long answers are read in short sections. Listening pace affects playback only.</small>
    </div>
  );
}

/* ── Small shared bits ──────────────────────────────────────────────────── */
export function SourceChips({ sources = [], onSource }) {
  if (!sources.length) return null;
  return (
    <div className="mf-source-chips">
      {sources.slice(0, 8).map((source) => (
        <button
          key={`${source.id}-${source.path}-${source.start}`}
          onClick={() => onSource(source.path, source.start, source.end)}
          title={`${source.path}:${source.start}-${source.end}`}
        >
          <span>{source.id}</span>
          <code>{source.path.split('/').pop()}</code>
          <em>L{source.start}</em>
        </button>
      ))}
      {sources.length > 8 && <span className="more">+{sources.length - 8} more</span>}
    </div>
  );
}

export function FollowUps({ message, onAsk }) {
  const suggestions = useMemo(() => {
    const sources = message.sources || [];
    const first = sources[0];
    const paths = [...new Set(sources.map((source) => source.path))].slice(0, 3);
    return [
      first && `Show me the exact code at ${first.path}:${first.start}.`,
      paths[1] && `How does ${paths[1].split('/').pop()} connect to ${paths[0]?.split('/').pop()}?`,
      'What could break at runtime that this static map cannot show?',
      'Turn this answer into a 30-second narrated film.',
    ].filter(Boolean).slice(0, 3);
  }, [message]);
  if (!suggestions.length) return null;
  return (
    <div className="mf-followups">
      <span>
        <Sparkles size={11} /> Follow up
      </span>
      {suggestions.map((suggestion) => (
        <button key={suggestion} onClick={() => onAsk(suggestion)}>
          {suggestion}
        </button>
      ))}
    </div>
  );
}
