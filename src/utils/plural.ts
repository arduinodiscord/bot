/** "1 message", "3 messages": a count with the right noun form, for user-facing text. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
