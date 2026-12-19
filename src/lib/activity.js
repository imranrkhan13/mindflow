/**
 * Recent-activity resolver for the source film.
 *
 * The film should explain the last thing the user actually did in the
 * workspace: asked a question, reviewed a pull request, or opened a file.
 * When there is no activity yet, it falls back to a repository overview.
 */

const TAB_WORDS = {
  ask: 'question',
  explain: 'explanation',
  architecture: 'architecture question',
  interview: 'interview answer',
};

export function stripMarkdown(text = '') {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\[S(\d+)\]/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/[*_#>]/g, ' ')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

export function trimClause(text = '', limit = 150) {
  const clean = stripMarkdown(text);
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit).replace(/\s+\S*$/, '')}…`;
}

export function citationsIn(text = '') {
  const ids = [];
  const seen = new Set();
  for (const match of String(text || '').matchAll(/\[S(\d+)(?::\d+(?:-\d+)?)?\]/g)) {
    const id = `S${match[1]}`;
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

// Split markdown into sentences in the order the answer actually wrote them.
// Headings and table rules are structure, not claims; paragraphs, bullets and
// block quotes are kept. Preserving document order keeps a plain-language
// explanation first instead of jumping ahead to a technical bullet list.
function sentencesIn(answer = '') {
  const source = String(answer || '').replace(/```[\s\S]*?```/g, '\n');
  const chunks = [];
  let buffer = '';
  const flush = () => {
    const text = buffer.trim();
    buffer = '';
    if (!text) return;
    for (const sentence of text.split(/(?<=[.!?])\s+/)) {
      const clean = sentence.trim();
      if (clean) chunks.push(clean);
    }
  };
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    if (/^#{1,6}\s+/.test(line)) {
      flush();
      continue;
    }
    if (/^\|/.test(line)) {
      flush();
      continue;
    }
    if (/^:?-{2,}/.test(line)) continue;
    if (/^(?:[-*•]|\d+[.)])\s+/.test(line)) {
      flush();
      const body = line.replace(/^(?:[-*•]|\d+[.)])\s+/, '');
      for (const sentence of body.split(/(?<=[.!?])\s+/)) {
        const clean = sentence.trim();
        if (clean) chunks.push(clean);
      }
      continue;
    }
    buffer += (buffer ? ' ' : '') + line.replace(/^>\s*/, '');
  }
  flush();
  return chunks;
}

/** Pull short literal claims out of an answer, keeping the [S#] citations
 *  each one pointed at so the film can draw claim-to-source links.
 *  Citations are preferred, but the first plain-language sentence is kept
 *  first when it carries the explanation, even if the model forgot a marker. */
export function answerClaims(answer = '', limit = 3, maxChars = 150) {
  const points = [];
  const seen = new Set();
  for (const sentence of sentencesIn(answer)) {
    const clean = stripMarkdown(sentence);
    if (clean.length < 24) continue;
    const key = clean.toLowerCase().slice(0, 48);
    if (seen.has(key)) continue;
    seen.add(key);
    const citations = citationsIn(sentence);
    const spoken = trimClause(clean, Math.max(maxChars, 220)).replace(/…$/, '');
    points.push({ text: trimClause(clean, maxChars), spoken, citations });
  }
  const cited = points.filter((point) => point.citations.length);
  const uncited = points.filter((point) => !point.citations.length);
  if (!points.length) return [];
  if (!cited.length) return uncited.slice(0, limit);
  // Keep the first sentence of the answer when it introduces the idea in plain
  // words, then fill with cited sentences in document order.
  const first = points[0];
  const chosen = [];
  if (first && !first.citations.length) chosen.push(first);
  for (const point of cited) {
    if (chosen.length >= limit) break;
    if (!chosen.includes(point)) chosen.push(point);
  }
  for (const point of uncited) {
    if (chosen.length >= limit) break;
    if (!chosen.includes(point)) chosen.push(point);
  }
  return chosen.sort((a, b) => points.indexOf(a) - points.indexOf(b)).slice(0, limit);
}

/** Pull short, literal lines out of an answer so the film never paraphrases. */
export function keyPoints(answer = '', limit = 3) {
  return answerClaims(answer, limit).map((point) => point.text);
}

export function prLabelFromUrl(url = '') {
  const match = String(url).match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i);
  if (!match) return '';
  return `${match[2]} #${match[3]}`;
}

function tabWord(tab) {
  return TAB_WORDS[tab] || 'question';
}

export function activityLabel(activity) {
  if (!activity) return 'Repository overview';
  if (activity.kind === 'chat') {
    if (activity.plan?.steps?.length) return 'Your recent build plan';
    return `Your recent ${tabWord(activity.tab)}`;
  }
  if (activity.kind === 'review') return 'Your recent PR review';
  if (activity.kind === 'file') return `Your recent file · ${activity.path?.split('/').pop() || ''}`;
  return 'Repository overview';
}

export function resolveRecentActivity({ messages = [], review = null, file = null } = {}) {
  // Latest completed chat answer, with the question that produced it.
  let chat = null;
  const assistant = [...messages]
    .reverse()
    .find(
      (message) =>
        message &&
        message.role === 'assistant' &&
        !message.provisional &&
        !message.failed &&
        ((message.text && message.text.trim()) ||
          message.plan?.steps?.length ||
          (message.sources && message.sources.length)),
    );
  if (assistant) {
    const sameTab = (message) => (message.tab || 'ask') === (assistant.tab || 'ask');
    const user =
      [...messages]
        .reverse()
        .find(
          (message) =>
            message &&
            message.role === 'user' &&
            !message.failed &&
            sameTab(message) &&
            (message.id === undefined || assistant.id === undefined || message.id < assistant.id),
        ) ||
      [...messages]
        .reverse()
        .find(
          (message) =>
            message &&
            message.role === 'user' &&
            !message.failed &&
            (message.id === undefined || assistant.id === undefined || message.id < assistant.id),
        );
    chat = {
      kind: 'chat',
      at: assistant.id || user?.id || 0,
      tab: assistant.tab || user?.tab || 'ask',
      question: stripMarkdown(user?.text || 'Recent question'),
      answer: assistant.text || '',
      sources: assistant.sources || [],
      plan: assistant.plan || null,
      graph: assistant.graph || null,
      sections: assistant.sections || null,
    };
  } else {
    const user = [...messages].reverse().find((message) => message?.role === 'user' && !message.failed);
    if (user) {
      chat = {
        kind: 'chat',
        at: user.id || 0,
        tab: user.tab || 'ask',
        question: stripMarkdown(user.text || 'Recent question'),
        answer: '',
        sources: [],
        plan: null,
      };
    }
  }

  const candidates = [
    chat,
    review?.answer?.trim()
      ? {
          kind: 'review',
          at: review.at || 0,
          url: review.url || '',
          answer: review.answer,
          sources: review.sources || [],
          files: review.files || [],
          summary: review.summary || null,
          checks: review.checks || [],
          diffs: review.diffs || [],
        }
      : null,
    file?.path
      ? {
          kind: 'file',
          at: file.at || 0,
          path: file.path,
        }
      : null,
  ].filter(Boolean);

  if (!candidates.length) return { kind: 'overview', at: 0 };
  candidates.sort((a, b) => (b.at || 0) - (a.at || 0));
  return candidates[0];
}
