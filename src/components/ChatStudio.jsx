import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUp,
  BookOpen,
  Check,
  ChevronRight,
  ChevronDown,
  Copy,
  Film,
  GitBranch,
  GraduationCap,
  Layers,
  Loader2,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  StopCircle,
} from 'lucide-react';
import {
  Answer,
  FollowUps,
  PlanSteps,
  RetrievalStages,
  SourceChips,
  Speech,
  StarterPrompts,
} from './chatParts.jsx';
import { formatCount, languageMeta, sourceMeasure } from '../lib/repoModel.js';

function formatMs(ms) {
  if (ms == null) return '';
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

const TOOL_COPY = {
  explain: {
    title: 'Understand the code',
    blurb: 'Plain English first, then the technical detail, with every claim tied to a real line.',
    modes: [
      ['explain', 'Explain'],
      ['analogy', 'Analogy'],
      ['questions', 'Questions'],
      ['mistakes', 'Mistakes'],
    ],
    icon: BookOpen,
  },
  architecture: {
    title: 'Architecture walkthrough',
    blurb: 'Trace the visible structure: imports, boundaries and storage only where source proves them.',
    modes: [['architecture', 'Trace architecture']],
    icon: Layers,
  },
  interview: {
    title: 'Prepare to explain it',
    blurb: 'A 60-second pitch plus tiered questions, grounded in the files you actually have.',
    modes: [['interview', 'Generate interview prep']],
    icon: GraduationCap,
  },
};

function ProviderChip({ probe }) {
  return (
    <span
      className={`mf-provider ${probe?.state || 'checking'}`}
      title={
        probe?.state === 'ready'
          ? `${probe.model} · free model check took ${Math.round(probe.ms)} ms`
          : probe?.reason || 'Checking the free model route'
      }
    >
      {probe?.state === 'checking' ? (
        <>
          <Loader2 size={9} className="mf-spin" /> CHECKING ROUTE
        </>
      ) : probe?.state === 'ready' ? (
        <>
          <span className="mf-provider-dot" /> FREE ROUTE
        </>
      ) : (
        'SOURCE SEARCH ONLY'
      )}
    </span>
  );
}

function RepoPulse({ model }) {
  const top = model.languages.slice(0, 5);
  const total = Math.max(1, top.reduce((sum, language) => sum + language.files, 0));
  const measure = sourceMeasure(model.stats);
  return (
    <div className="mf-repo-pulse">
      <div className="mf-repo-pulse-head">
        <span className="mf-eyebrow">SNAPSHOT PULSE</span>
        <code>{model.sha.slice(0, 8)}</code>
      </div>
      <div className="mf-repo-pulse-stats">
        <div>
          <strong>{formatCount(model.stats.files)}</strong>
          <span>files</span>
        </div>
        <div>
          <strong>{measure.formatted}</strong>
          <span>{measure.label}</span>
        </div>
        <div>
          <strong>{model.stats.languages}</strong>
          <span>languages</span>
        </div>
        <div>
          <strong>{model.stats.tests}</strong>
          <span>tests</span>
        </div>
      </div>
      <div className="mf-repo-pulse-bar" aria-hidden="true">
        {top.map((language) => (
          <span
            key={language.name}
            style={{ width: `${(language.files / total) * 100}%`, background: language.color }}
            title={`${language.name}: ${language.files} files`}
          />
        ))}
      </div>
      <div className="mf-repo-pulse-langs">
        {top.map((language) => (
          <span key={language.name}>
            <i style={{ background: language.color }} />
            {language.name}
          </span>
        ))}
      </div>
    </div>
  );
}

function MessageShell({ message, index, project, tab, busy, status, onSource, onViewMap, isViewingMap, onAsk, onOpenVideo }) {
  const isUser = message.role === 'user';
  const [copied, setCopied] = useState(false);
  const text = message.text || '';

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  if (isUser) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        className="mf-turn mf-turn-user"
      >
        <div className="mf-turn-avatar">YOU</div>
        <div className="mf-turn-body">
          <div className="mf-turn-meta">
            <span>QUESTION</span>
            <em>{message.tab && message.tab !== 'ask' ? message.tab : 'ask'}</em>
          </div>
          <p>{message.text}</p>
        </div>
      </motion.div>
    );
  }

  const sources = message.sources || [];
  const complete = !message.provisional && !message.failed;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className={`mf-turn mf-turn-assistant ${message.failed ? 'failed' : ''}`}
    >
      <div className="mf-turn-avatar assistant">
        <Sparkles size={13} />
      </div>
      <div className="mf-turn-body">
        <div className="mf-turn-meta">
          <span>{message.failed ? 'SOURCE SEARCH / LIMIT' : 'MINDFLOW'}</span>
          {message.provisional ? (
            <em className="live">
              <Loader2 size={10} className="mf-spin" />
              {message.text ? 'writing from evidence' : 'searching source'}
            </em>
          ) : message.stopped ? (
            <em>stopped</em>
          ) : message.failed ? (
            <em>not shown as an answer</em>
          ) : (
            <em>{message.kind === 'build' ? 'verified blueprint' : 'grounded answer'}</em>
          )}
        </div>

        {!message.text && !message.failed && (
          <RetrievalStages status={status} sources={message.sources} />
        )}

        {message.plan?.steps?.length ? (
          <PlanSteps plan={message.plan} sources={sources} onSource={onSource} />
        ) : null}

        {message.text ? (
          <Answer
            text={message.text}
            sources={sources}
            onSource={onSource}
            blueprint={message.plan?.steps ? message.plan : null}
            streaming={message.provisional}
          />
        ) : message.failed ? (
          <p className="mf-turn-error">{message.text || 'No answer was produced.'}</p>
        ) : null}

        {sources.length > 0 && <SourceChips sources={sources} onSource={onSource} />}

        {complete && (
          <div className="mf-turn-actions">
            <button onClick={copy} title="Copy answer">
              {copied ? <Check size={12} /> : <Copy size={12} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            {message.graph && (
              <button onClick={() => onViewMap(message)} className={isViewingMap ? 'active' : ''}>
                <GitBranch size={12} />
                {isViewingMap ? 'Viewing map' : 'View map'}
              </button>
            )}
            {tab === 'ask' && text && (
              <button onClick={() => onOpenVideo?.()} title="Turn this into a source film">
                <Film size={12} /> Film it
              </button>
            )}
            <span className="mf-turn-spacer" />
            <span className="mf-turn-facts">
              <ShieldCheck size={11} />
              {message.searched ? `${message.searched} files searched` : 'source IDs checked'}
              {message.ttftMs != null && ` · ${formatMs(message.ttftMs)} to first words`}
              {message.totalMs != null && message.totalMs > (message.ttftMs || 0) && ` · ${formatMs(message.totalMs)} total`}
            </span>
          </div>
        )}

        {complete && tab === 'ask' && text && (
          <Speech text={text} />
        )}

        {complete && tab === 'ask' && text && (
          <FollowUps message={message} onAsk={onAsk} />
        )}
      </div>
    </motion.div>
  );
}

export default function ChatStudio({
  project,
  model,
  tab,
  messages,
  busy,
  status,
  query,
  setQuery,
  ask,
  onStop,
  onSource,
  probe,
  selected,
  setSelected,
  pinned,
  task,
  toolFiles,
  onCoverage,
  graphId,
  onViewMap,
  onOpenVideo,
  onOpenAtlas,
}) {
  const end = useRef(null);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const [scrollPinned, setScrollPinned] = useState(true);
  const [showJump, setShowJump] = useState(false);
  const tool = TOOL_COPY[tab];

  useEffect(() => {
    if (!scrollPinned) return;
    const el = scrollRef.current;
    if (!el) return;
    // Scroll the thread itself, never the document: on phones the chat sits
    // below the atlas, and scrollIntoView would drag the whole page down.
    el.scrollTo({ top: el.scrollHeight, behavior: messages.length > 1 ? 'smooth' : 'auto' });
  }, [messages, status, busy, scrollPinned]);

  useEffect(() => {
    // Focusing the composer on a phone scrolls the document past the atlas.
    if (window.matchMedia('(min-width: 921px)').matches) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [tab]);

  const isEmpty = messages.length === 0;
  const last = messages[messages.length - 1];
  const hasPartial = busy && last?.role === 'assistant' && last?.provisional && last?.text;

  function onScroll(event) {
    const el = event.currentTarget;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const pinned = distance < 90;
    setScrollPinned(pinned);
    setShowJump(!pinned);
  }

  return (
    <div className="mf-chat-studio">
      <header className="mf-chat-top">
        <div>
          <span className="mf-eyebrow">
            {tab === 'ask' ? 'ASK THE REPOSITORY' : tool ? tool.title.toUpperCase() : 'WORKSPACE'}
          </span>
          <div className="mf-chat-top-line">
            <h3>{tab === 'ask' ? 'Code Q&A' : tool?.title}</h3>
            <ProviderChip probe={probe} />
          </div>
        </div>
        <div className="mf-chat-top-actions">
          <button onClick={onOpenAtlas} title="Open the repository atlas">
            <Layers size={13} /> Atlas
          </button>
          <button onClick={() => onOpenVideo?.()} title="Open the cinematic video studio">
            <Film size={13} /> Film
          </button>
        </div>
      </header>

      {tool && tab !== 'ask' && (
        <div className="mf-tool-strip">
          <div className="mf-tool-copy">
            <span className="mf-tool-icon">
              <tool.icon size={15} />
            </span>
            <p>{tool.blurb}</p>
          </div>
          <label className="mf-tool-field">
            <span>Start from a file</span>
            <select
              aria-label="Source file for tools"
              value={selected}
              onChange={(event) => setSelected(event.target.value)}
            >
              {toolFiles.map((file) => (
                <option key={file.path} value={file.path}>
                  {file.path}
                </option>
              ))}
            </select>
          </label>
          <div className="mf-tool-actions">
            {tool.modes.map(([id, label]) => (
              <button key={id} disabled={busy} onClick={() => task(id)}>
                {busy ? <Loader2 size={12} className="mf-spin" /> : <ChevronRight size={12} />}
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mf-chat-scroll" ref={scrollRef} onScroll={onScroll}>
        {isEmpty ? (
          <div className="mf-chat-welcome">
            <details className="mf-snapshot-fold">
              <summary>
                <span className="mf-eyebrow">SNAPSHOT</span>
                <span className="mf-snapshot-line">
                  {model.stats.files} files · {sourceMeasure(model.stats).formatted} · {model.stats.languages} languages · {model.sha.slice(0, 8)}
                </span>
                <ChevronDown size={13} className="chev" />
              </summary>
              <RepoPulse model={model} />
            </details>
            {tab === 'ask' ? (
              <>
                <h2>
                  Ask the code.
                  <br />
                  <span>Follow the evidence.</span>
                </h2>
                <p>
                  Answers start in plain English, then show the technical detail — with the cited file kept beside every claim.
                </p>
                <StarterPrompts
                  project={project}
                  selected={selected}
                  onPick={(prompt) => setQuery(prompt)}
                  onAsk={ask}
                />
              </>
            ) : (
              <>
                <h2>
                  {tool?.title}.
                  <br />
                  <span>Grounded in source.</span>
                </h2>
                <p>{tool?.blurb} Choose a starting file above and run one of the tools. The answer lands here with clickable citations.</p>
                <div className="mf-tool-preview">
                  {tool?.modes.map(([id, label]) => (
                    <button key={id} onClick={() => task(id)} disabled={busy}>
                      <BookOpen size={14} /> {label}
                    </button>
                  ))}
                </div>
              </>
            )}
            <div className="mf-chat-disclaimer">
              <ShieldCheck size={12} />
              We search the saved snapshot, then send only the closest excerpts to the free model.
              <button onClick={onCoverage}>See what was included.</button>
            </div>
          </div>
        ) : (
          <div className="mf-thread">
            <AnimatePresence initial={false}>
              {messages.map((message, index) => (
                <MessageShell
                  key={`${message.role}-${message.id}-${index}`}
                  message={message}
                  index={index}
                  project={project}
                  tab={tab}
                  busy={busy}
                  status={status}
                  onSource={onSource}
                  onViewMap={onViewMap}
                  isViewingMap={graphId === message.id}
                  onAsk={ask}
                  onOpenVideo={onOpenVideo}
                />
              ))}
            </AnimatePresence>
            {busy && !hasPartial && (
              <div className="mf-thinking">
                <span className="mf-thinking-orb" />
                <div>
                  <strong>Working through the source</strong>
                  <span>{status || 'Searching the snapshot…'}</span>
                </div>
              </div>
            )}
            <div ref={end} />
          </div>
        )}
      </div>

      {showJump && (
        <button className="mf-jump" onClick={() => { setScrollPinned(true); scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' }); }}>
          <ArrowUp size={13} /> Latest
        </button>
      )}

      <form
        className="mf-composer mf-composer-new"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) ask();
        }}
      >
        <div className="mf-composer-top">
          <span className="mf-composer-mode">
            <MessageSquare size={11} />
            {tab === 'ask' ? 'ASK' : tab.toUpperCase()}
          </span>
          {busy && (
            <span className="mf-composer-status">
              <Loader2 size={10} className="mf-spin" /> {status || 'working'}
            </span>
          )}
          {!busy && pinned && (
            <button
              type="button"
              className="mf-composer-ctx"
              onClick={() => setQuery(`Explain what ${pinned} is responsible for, and how the files it imports support that.`)}
              title={`Use ${pinned} as context`}
            >
              <span style={{ background: languageMeta(pinned).color }} />
              {pinned.split('/').pop()}
            </button>
          )}
          <span className="mf-composer-count">{query.length}/1200</span>
        </div>
        <div className="mf-composer-row">
          <textarea
            ref={inputRef}
            aria-label="Ask the repository"
            placeholder={tab === 'ask' ? 'Ask about a route, a function or a design decision…' : 'Add context for this tool…'}
            value={query}
            maxLength={1200}
            rows={1}
            onChange={(event) => {
              setQuery(event.target.value);
              const el = event.target;
              el.style.height = 'auto';
              el.style.height = `${Math.min(160, el.scrollHeight)}px`;
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !busy) {
                event.preventDefault();
                ask();
              }
            }}
          />
          <button
            aria-label={busy ? 'Stop answer' : 'Send question'}
            type={busy ? 'button' : 'submit'}
            className={busy ? 'stop' : ''}
            disabled={!busy && !query.trim()}
            onClick={busy ? onStop : undefined}
          >
            {busy ? <StopCircle size={17} /> : <ArrowUp size={17} />}
          </button>
        </div>
        <div className="mf-composer-foot">
          <span>
            <kbd>Enter</kbd> send · <kbd>Shift</kbd>+<kbd>Enter</kbd> newline
          </span>
          <span>Answers can be wrong. Open the cited code.</span>
        </div>
      </form>
    </div>
  );
}
