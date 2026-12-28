import type { ProjectAnswer, ProjectEvidence } from './api'

export type Reply = { evidence: ProjectEvidence; answer: ProjectAnswer };
export type Feedback = { rating: 'helpful' | 'correct'; note: string };
export type Turn = { id: number; question: string; resolvedQuestion?: string; reply?: Reply; error?: string; stopped?: boolean; feedback?: Feedback };

function restoreTurn(turn: Turn): Turn {
  if (!turn.reply) return { ...turn, feedback: undefined, stopped: !turn.error };
  const feedback = turn.feedback;
  if (feedback && ['helpful', 'correct'].includes(feedback.rating) && typeof feedback.note === 'string'
      && feedback.note.length <= 500) return turn;
  return { ...turn, feedback: undefined };
}

export function contextualQuestion(question: string, history: Turn[]) {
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
  if (prior?.status !== 'resolved') return question;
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
  if (/^(?:please )?compare (?:all three|the three|those three|all 3)[.!?]*$/i.test(question.trim())) {
    const topics = new Map<string, string>();
    for (let i = history.length - 1; i >= 0 && topics.size < 3; i--) {
      const turn = history[i];
      if (turn.stopped || turn.error) continue;
      const item = turn.reply?.evidence;
      if (item?.status !== 'resolved' || item.scope !== 'project' ||
          item.inventory !== 'technologies' || item.inventory_total !== 1) break;
      const name = item.highlights?.[0]?.name;
      if (!name || !/^[\w.+#-]{1,80}$/.test(name)) break;
      topics.set(name.toLowerCase(), name);
    }
    return topics.size === 3 ? 'Compare project evidence for ' + [...topics.values()].reverse().join(', ') : question;
  }
  const follow = question.replace(/^(?:and|also|ok|okay|so|then)[, ]+/i, '').trim();
  if (prior.scope === 'project') {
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

export type Chat = { title?: string; turns: Turn[] };

export function restoreChats(raw: string): Chat[] {
  try {
    const saved = JSON.parse(raw);
    if (!Array.isArray(saved)) return [];
    const chats: Chat[] = saved[0]?.question ? [{ turns: saved }] : saved;
    return chats.filter((chat, index) => Array.isArray(chat?.turns) && (index === 0 || chat.turns.length) &&
      chat.turns.every(turn => typeof turn?.question === 'string' && Number.isInteger(turn.id)))
      .map(chat => ({
        title: typeof chat.title === 'string' ? chat.title : undefined,
        turns: chat.turns.map(restoreTurn),
      }));
  } catch {
    return [];
  }
}
