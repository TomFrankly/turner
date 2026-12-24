declare module 'hyphen/*' {
  export function hyphenateSync(
    text: string,
    options?: { hyphenChar?: string; minWordLength?: number; exceptions?: string[] },
  ): string;
  const api: { hyphenateSync: typeof hyphenateSync };
  export default api;
}
