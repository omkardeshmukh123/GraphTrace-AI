import type { ProjectAnswer, ProjectEvidence } from './api'

export type Reply = { evidence: ProjectEvidence; answer: ProjectAnswer };
export type Turn = { id: number; question: string; resolvedQuestion?: string; reply?: Reply; error?: string; stopped?: boolean };

export function contextualQuestion(question: string, history: Turn[]) {
  const previous = history.findLast(turn => turn.reply || (!turn.stopped && !turn.error));
  const prior = previous?.reply?.evidence;
  if (prior?.status !== 'resolved') return question;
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
        turns: chat.turns.map(turn => turn.reply || turn.error ? turn : { ...turn, stopped: true }),
      }));
  } catch {
    return [];
  }
}
