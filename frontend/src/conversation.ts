import type { EvidenceCitation, GraphNode, ProjectAnswer, ProjectEvidence } from './api'

// The primary entity may be cited without appearing in any related evidence group.
export function citedEntity(node: GraphNode): EvidenceCitation | undefined {
  const source = node.properties?.source_excerpt
  if (!source || typeof source !== 'object' || !('status' in source) || source.status !== 'available' ||
      !('path' in source) || typeof source.path !== 'string' || !source.path ||
      !('text' in source) || typeof source.text !== 'string' || !source.text ||
      !('line_start' in source) || typeof source.line_start !== 'number' ||
      !Number.isSafeInteger(source.line_start) || source.line_start < 1) return
  const lastBreak = source.text.lastIndexOf('\n')
  const excerpt = 'truncated' in source && source.truncated && lastBreak >= 0
    ? source.text.slice(0,lastBreak) : source.text
  if (!excerpt) return
  return {id:node.id, name:node.name, type:node.type, path:source.path, excerpt,
    line_start:source.line_start, line_end:source.line_start + excerpt.split('\n').length - 1,
    graph_path:[{id:node.id,name:node.name}]}
}

export type Reply = { evidence: ProjectEvidence; answer: ProjectAnswer };
export type Feedback = { rating: 'helpful' | 'correct'; note: string; category?: string; snapshot?: string };
export type Turn = { id: number; question: string; resolvedQuestion?: string; reply?: Reply; error?: string; stopped?: boolean; feedback?: Feedback; stale?: boolean };

function restoreTurn(turn: Turn): Turn {
  if (!turn.reply) return { ...turn, feedback: undefined, stopped: !turn.error };
  const feedback = turn.feedback;
  if (feedback && ['helpful', 'correct'].includes(feedback.rating) && typeof feedback.note === 'string'
      && feedback.note.length <= 500) return turn;
  return { ...turn, feedback: undefined };
}

export function contextualQuestion(question: string, history: Turn[]) {
  const boundary = history.findLastIndex(turn => turn.stale);
  if (boundary >= 0) history = history.slice(boundary + 1);
  const previous = history.findLast(turn => turn.reply || (!turn.stopped && !turn.error));
  const prior = previous?.reply?.evidence;
  if (prior?.status === 'ambiguous' && previous) {
    const choice = /^(?:the )?(first|second|third|fourth|fifth|[1-9])(?: one)?[.!?]?$/i.exec(question.trim());
    if (!choice) return question;
    const token = choice[1].toLowerCase();
    const index = /^\d$/.test(token) ? Number(token) - 1 : ['first','second','third','fourth','fifth'].indexOf(token);
    const node = prior.candidates[index];
    const ref = node?.properties.reference;
    if (!node || typeof ref !== 'string' || !/^[\w./-]+(?:::[\w.]+)?$/.test(ref)) return question;
    const original = previous.resolvedQuestion ?? previous.question;
    const subject = node.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const revised = original.replace(new RegExp('(?<![\\w@])' + subject + '(?!\\w)', 'i'), () => '@' + ref);
    return revised.length <= 2000 && revised !== original ? revised : question;
  }
  if (!previous || prior?.status !== 'resolved') return question;
  const relative = /^(?:who calls|what does|which functions does) the (former|latter)(?: call)?[?.!]?$/i.exec(question.trim());
  if (relative && prior.scope !== 'project') {
    const subjects = new Map<string, string>();
    for (let i = history.length - 1; i >= 0 && subjects.size < 2; i--) {
      const turn = history[i];
      if (turn.stopped || turn.error) continue;
      const evidence = turn.reply?.evidence;
      if (evidence?.status !== 'resolved' || evidence.scope === 'project') break;
      const reference = evidence.entity.properties.reference;
      if (typeof reference !== 'string' || !/^[\w./-]+::[\w.]+$/.test(reference)) break;
      subjects.set(evidence.entity.id, reference);
    }
    if (subjects.size !== 2) return question;
    const [recent, earlier] = subjects.values();
    const selected = relative[1].toLowerCase() === 'former' ? earlier : recent;
    const expanded = question.replace(/the (former|latter)/i, () => '@' + selected);
    return expanded.length <= 2000 ? expanded : question;
  }
  const comparison = /^(?:please )?compare (both|the two|those two|all three|the three|those three|all 3)[.!?]*$/i.exec(question.trim());
  if (comparison) {
    const requested = /both|two/i.test(comparison[1]) ? 2 : 3;
    const topics = new Map<string, string>();
    for (let i = history.length - 1; i >= 0 && topics.size < requested; i--) {
      const turn = history[i];
      if (turn.stopped || turn.error) continue;
      const item = turn.reply?.evidence;
      if (item?.status !== 'resolved' || item.scope !== 'project' ||
          item.inventory !== 'technologies' || item.inventory_total !== 1) break;
      const name = item.highlights?.[0]?.name;
      if (!name || !/^[\w.+#-]{1,80}$/.test(name)) break;
      topics.set(name.toLowerCase(), name);
    }
    return topics.size === requested ? 'Compare project evidence for ' + [...topics.values()].reverse().join(', ') : question;
  }
  const follow = question.replace(/^(?:and|also|ok|okay|so|then)[, ]+/i, '').trim();
  if (prior.scope === 'project') {
    if (['Project workflow', 'Project architecture'].includes(prior.highlight_title ?? '')) {
      if (/^(?:(?:can|could|would) you )?(?:draw|diagram|visuali[sz]e|sketch) (?:it|that|this)(?: for me)?[.!?]*$/i.test(follow)) {
        return prior.highlight_title === 'Project architecture'
          ? 'Draw the architecture diagram for this project' : 'Draw the workflow diagram for this project'
      }
      if (/^(?:what about|how about|and)?\s*(?:the )?(?:workflow|flowchart|flow diagram)[.!?]*$/i.test(follow)) {
        return 'Show me the project workflow'
      }
    }
    if (['File walkthrough', 'Module inputs'].includes(prior.highlight_title ?? '') &&
        /^how does (?:this|that) (?:module|file) (?:process|handle) (?:input|requests?|data)[.!?]*$/i.test(follow)) {
      const paths = new Set(prior.implementations.map(item => item.path))
      const path = [...paths][0]
      if (paths.size === 1 && path && /^[\w./-]+\.(?:py|jsx?|tsx?)$/.test(path) && !path.startsWith('/') &&
          !path.split('/').includes('..') && path.length < 1900) {
        return follow.replace(/(?:this|that) (?:module|file)/i, () => path)
      }
      return question
    }
    const pairRef = /^(how (?:is|does)|what about|how about|explain) the (former|latter)(?: (?:work|used|implemented)(?: in this project)?)?[.!?]*$/i.exec(follow);
    if (pairRef) {
      let source = previous;
      for (let i = history.lastIndexOf(previous) - 1; i >= 0; i--) {
        const current = source?.reply?.evidence;
        if (current?.status !== 'resolved' || current.scope !== 'project' ||
            current.inventory !== 'technologies' || current.inventory_total !== 1 ||
            !source?.resolvedQuestion || !/\bthe (former|latter)\b/i.test(source.question)) break;
        source = history[i];
      }
      const evidence = source?.reply?.evidence;
      if (evidence?.status !== 'resolved' || evidence.scope !== 'project' ||
          evidence.inventory !== 'technologies' || evidence.highlight_title !== 'Technology comparison'
          || evidence.inventory_total !== 2 || evidence.highlights?.length !== 2) return question;
      const answer = source?.reply?.answer;
      const pair = evidence.highlights;
      if (answer?.status !== 'generated' || answer.claims.length !== 2 ||
          !pair.every((item, i) => item.id && answer.claims[i].citations[0] === item.id)) return question;
      const name = pair[pairRef[2].toLowerCase() === 'former' ? 0 : 1].name;
      if (!/^[\w.+#-]{1,80}$/.test(name)) return question;
      if (/about$/i.test(pairRef[1])) return 'How is ' + name + ' used in this project?';
      return follow.replace(/the (former|latter)/i, () => name);
    }
    const nextTech = follow.match(/^(?:(?:tell|show)(?: me)? |do )?(?:(?:the )?same (?:for|about)|what about|how about)(?: the)? ([\w+#-]+(?:\.[\w-]+)*|fast api)[.!?]*$/i);
    if (nextTech && prior.inventory === 'technologies' && prior.inventory_total === 1) {
      const previousQuestion = previous?.resolvedQuestion ?? previous?.question ?? '';
      const subject = nextTech[1];
      if (/^how (?:does|do)\b/i.test(previousQuestion)) {
        const why = /\bwhy\b/i.test(previousQuestion) ? ', and why did we choose ' + subject : '';
        return 'How does ' + subject + ' work in this project' + why + '?';
      }
      if (/^why\b/i.test(previousQuestion)) return 'Why did we choose ' + subject + '?';
      return 'How is ' + subject + ' used in this project?';
    }
    const revisit = /^(?:please )?(?:go (?:through|throught|thru)|review|check|inspect|look at) (?:the )?architecture(?: and (?:find|check|try) again)?[.!?]*$/i;
    if (prior.inventory && revisit.test(follow)) {
      return 'List all the ' + prior.inventory + ' in the project based on architecture and source code';
    }
    if (/^(?:what about|how about|and)?\s*(?:the )?(?:stack|tech stack|technologies|modules|components|services|architecture)[.!?]*$/i.test(follow)) {
      if (/architecture/i.test(follow)) return 'Explain the architecture of this project';
      if (/stack/i.test(follow)) return 'List the technologies in this project';
      return 'List the ' + follow.split(/[.!?]/)[0].split(' ').at(-1) + ' in this project';
    }
  }
  // Keep only the last resolved subject. Never include model output or code excerpts.
  const focus = prior.scope === 'project'
    ? (prior.inventory === 'technologies' && prior.inventory_total === 1 ? prior.highlights?.[0]?.name : undefined)
    : prior.entity.properties.reference || prior.entity.name;
  if (typeof focus !== 'string' || !focus.trim() || /[\r\n]/.test(focus)) return question;
  if (/^[\w./-]+::[\w.]+$/.test(focus) && focus.length < 1900 &&
      /^why (?:might|did|does|could) (?:this|that) request fail[.!?]*$/i.test(follow)) {
    return 'Why might @' + focus + ' fail?'
  }
  if (/^[\w./-]+::[\w.]+$/.test(focus) &&
      /^(?:why (?:might|did|does|could)|how does|what should (?:i|we) review if (?:i|we) change|trace|debug) (?:it|this|that)(?: (?:method|function))?(?= (?:fail|crash|process|handle)|[.!?]*$)/i.test(follow)) {
    const scoped = follow.replace(/\b(?:it|this|that)(?: (?:method|function))?\b/i, () => '@' + focus);
    if (scoped.length <= 2000) return scoped;
  }
  if (prior.highlight_title === 'Upload route and static calls' && /\b(?:impact|break|change|affected|tests?)\b/i.test(follow)) {
    const scoped = follow.replace(/\b(?:the |this |that )?(?:zip )?upload handler\b/i, () => focus);
    if (scoped !== follow && scoped.length <= 2000) return scoped;
  }
  const pronoun = /\b(it|this (?:method|function|class|service|file|route)|that (?:method|function|class|service|file|route))\b/i;
  if (/^(?:tell me more|explain (?:that|more)|go deeper|more details|why does that matter)[.!?]*$/i.test(follow)) {
    return 'Explain ' + focus + ' in more detail with an example';
  }
  const expanded = follow.replace(pronoun, () => focus);
  if (expanded !== follow && expanded.length <= 2000) return expanded;
  if (/^(?:explain|describe|tell me|show me)(?: it| that| more)? (?:in (?:detail|simple terms|plain english)|about it|like i.m five)[.!?]*$/i.test(follow)) {
    return 'Explain ' + focus + ' in plain language with an example';
  }
  return question;
}

export type Chat = {
  title?: string; turns: Turn[]; draft?: string; scroll?: number; expanded?: number[];
  citation?: { turn: number; source: string };
};

export function restoreChats(raw: string): Chat[] {
  try {
    const saved = JSON.parse(raw);
    if (!Array.isArray(saved)) return [];
    const chats: Chat[] = saved[0]?.question ? [{ turns: saved }] : saved;
    return chats.filter((chat, index) => Array.isArray(chat?.turns) && (index === 0 || chat.turns.length ||
      (typeof chat.draft === 'string' && chat.draft.trim())) &&
      chat.turns.every(turn => typeof turn?.question === 'string' && Number.isInteger(turn.id)))
      .map(chat => ({
        title: typeof chat.title === 'string' ? chat.title : undefined,
        draft: typeof chat.draft === 'string' ? chat.draft.slice(0, 2000) : undefined,
        scroll: Number.isFinite(chat.scroll) && chat.scroll! >= 0 ? chat.scroll : undefined,
        expanded: Array.isArray(chat.expanded)
          ? [...new Set(chat.expanded.filter(value => Number.isSafeInteger(value) && value >= 0))] : undefined,
        citation: chat.citation && typeof chat.citation.source === 'string' &&
          chat.turns.some(turn => !turn.stale && turn.id === chat.citation?.turn)
          ? { turn: chat.citation.turn, source: chat.citation.source } : undefined,
        turns: chat.turns.map(restoreTurn),
      }));
  } catch {
    return [];
  }
}
