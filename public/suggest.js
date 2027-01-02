// A few short answers to offer under a notification. Plain rules, worked out right here: what somebody wrote goes nowhere for this.
const RULES = [
  [/\b(happy birthday|congrat\w*|well done|good job|nice work)\b/, ['Thank you!', '❤️', '🎉']],
  [/\b(thanks|thank you|thx|cheers|ty)\b/, ['No worries', 'Any time', '👍']],
  [/\b(sorry|my bad|apologies)\b/, ['No worries', 'All good', '👍']],
  [/\b(good ?night|nighty|bye|see (you|ya)|cya|later all)\b/, ['See you!', 'Good night', '👋']],
  [/\b(good morning|morning all|morning)\b[^?]*$/, ['Morning!', '☕', '👋']],
  [/\b(how are (you|u|things)|how('?s| is) it going|what'?s up|wh?at ?up|sup|how you (doing|going))\b/, ['Good, you?', 'Not bad!', 'Busy, talk soon']],
  [/\b(where are (you|u)|where (you|u) at|(you|u) (close|nearly)|on (your|ur) way|eta)\b/, ['On my way', 'Be there soon', 'Running late']],
  [/\b(when|what time|how long)\b.*\?/, ['Soon', 'Not sure yet', 'I\'ll let you know']],
  [/\b(jump on|get on|hop on|join|keen|wanna|want to|fancy|up for|down for)\b.*\?/, ['Keen!', 'Give me 5', 'Not tonight']],
  [/\b(who|what|why|which|where|how)\b.*\?/, ['Not sure', 'Let me check', 'I\'ll tell you later']],
  [/\?\s*$/, ['Yes', 'No', 'Maybe']],
  [/\b(lol|lmao|lmfao|rofl|haha\w*|hehe\w*)\b|😂|🤣/, ['😂', 'Haha', '💀']],
  [/^\W*(hi|hey|hello|yo|hiya|gidday|g'?day)\b/, ['Hey!', 'What\'s up?', '👋']],
];
export function suggest(text, picture) {
  const t = String(text || '').toLowerCase().replace(/’/g, '\'').replace(/https?:\/\/\S+/g, ' ').slice(0, 1000);
  for (const [like, say] of RULES) if (like.test(t)) return say;
  return picture && !t.trim() ? ['❤️', '😂', 'Nice!'] : ['👍', 'OK', '😂'];
}
