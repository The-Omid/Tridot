const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are", "be", "this",
  "that", "it", "as", "with", "by", "from", "at", "we", "you", "i", "do", "does", "not",
  "can", "should", "will", "would", "if", "then", "else", "how", "what", "why", "where",
]);

/** camelCase, snake_case and kebab-case all split; stopwords and 1-char tokens drop. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[^A-Za-z0-9_$]+/)) {
    if (!raw) continue;
    const parts = raw
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .split(/[\s_$]+/)
      .filter(Boolean);
    for (const part of parts) {
      const token = part.toLowerCase();
      if (token.length < 2 || STOPWORDS.has(token)) continue;
      out.push(stem(token));
    }
  }
  return out;
}

export function stem(word: string): string {
  if (word.length > 5 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith("es")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  if (word.length > 5 && word.endsWith("ed")) return word.slice(0, -2);
  return word;
}
