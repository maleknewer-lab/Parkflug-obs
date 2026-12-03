// Rules that turn a German message from lib/ or a server action into English for the staff/customer UI.
// The German text stays the source (e-mails, PDFs and exports use it unchanged); English is applied at
// display time only. Unknown text is shown as it is (German), never dropped.

/** Replacement for a pattern: a string with $1 … $9, or a function that may translate parts again (`tr`). */
export type Replacement = string | ((m: RegExpExecArray, tr: (s: string) => string) => string);

export type TextRules = {
  /** Whole message → English. */
  exact: Record<string, string>;
  /** Anchored patterns (^…$) for messages with values in them. */
  patterns: ReadonlyArray<readonly [RegExp, Replacement]>;
};
