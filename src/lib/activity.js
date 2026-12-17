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

/** Pull short, literal lines out of an answer so the film never paraphrases. */
export function keyPoints(answer = '', limit = 3) {
  const source = String(answer || '');
  if (!source.trim()) return [];
  const withoutCode = source.replace(/```[\s\S]*?```/g, '\n');
  const lines = withoutCode
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const bullets = lines.filter((line) => /^(?:[-*•]|\d+[.)])\s+/.test(line));
  const prose = lines.filter(
    (line) =>
      !/^(?:[-*•]|\d+[.)])\s+/.test(line) &&
      !/^[#|]/.test(line) &&
      !/^\|?\s*-{2,}/.test(line),
  );
  const headings = lines.filter((line) => /^#{1,4}\s+/.test(line));
  const ordered = [...bullets, ...prose, ...headings];
  const points = [];
  const seen = new Set();

  for (const raw of ordered) {
    const line = stripMarkdown(raw.replace(/^(?:[-*•]|\d+[.)])\s+/, ''));
    if (line.length < 20) continue;
    const sentences = line.split(/(?<=[.!?])\s+/);
    for (const sentence of sentences) {
      const trimmed = sentence.trim();
      if (trimmed.length < 20) continue;
      const key = trimmed.toLowerCase().slice(0, 48);
      if (seen.has(key)) continue;
      seen.add(key);
      points.push(trimClause(trimmed, 150));
      if (points.length >= limit) return points;
    }
  }
  return points;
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
