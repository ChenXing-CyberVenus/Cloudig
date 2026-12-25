/** Exact message IDs win. Shared or ambiguous display carriers are not identities. */
export class MuseReplyTargets {
  readonly #ids = new Set<string>();
  readonly #aliases = new Map<string, string | null>();
  add(id: string, assistant: boolean, view?: string, host?: string): void {
    this.#ids.add(id);
    const native = assistant && /^assistant-msg-([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/iu.exec(id)?.[1];
    for (const alias of [native, view, host?.startsWith("presentation-carrier:") ? host : undefined]) {
      if (!alias || id === alias) continue;
      const prior = this.#aliases.get(alias);
      this.#aliases.set(alias, prior === undefined || prior === id ? id : null);
    }
  }
  resolve(id: string): string {
    return this.#ids.has(id) ? id : this.#aliases.get(id) ?? id;
  }
}
